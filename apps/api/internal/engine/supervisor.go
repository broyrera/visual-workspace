package engine

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"time"
)

type child struct {
	command *exec.Cmd
	input   io.WriteCloser
	output  *os.File
	frames  chan []byte
	waited  chan struct{}
	stop    chan struct{}
}

func startChild(config Config) (*child, error) {
	cmd := exec.Command(config.Command, config.Args...)
	cmd.Dir = config.Dir
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "NODE_NO_WARNINGS=1"}
	cmd.Stderr = os.Stderr
	in, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	out, writer, err := os.Pipe()
	if err != nil {
		in.Close()
		return nil, err
	}
	cmd.Stdout = writer
	if err := cmd.Start(); err != nil {
		in.Close()
		out.Close()
		writer.Close()
		return nil, err
	}
	writer.Close()
	worker := &child{
		command: cmd, input: in, output: out,
		frames: make(chan []byte, 1), waited: make(chan struct{}), stop: make(chan struct{}),
	}
	go worker.readFrames()
	go func() {
		_ = cmd.Wait()
		close(worker.waited)
	}()
	return worker, nil
}

func readFrame(reader *bufio.Reader) ([]byte, error) {
	var frame []byte
	for {
		part, err := reader.ReadSlice('\n')
		if len(frame)+len(part) > maxFrameBytes+1 {
			return nil, errors.New("worker response exceeds the frame size limit")
		}
		switch err {
		case nil:
			return append(frame, part[:len(part)-1]...), nil
		case bufio.ErrBufferFull:
			frame = append(frame, part...)
		default:
			return nil, err
		}
	}
}

func (p *child) readFrames() {
	defer close(p.frames)
	reader := bufio.NewReaderSize(p.output, 32*1024)
	for {
		frame, err := readFrame(reader)
		if err != nil {
			return
		}
		select {
		case p.frames <- frame:
		case <-p.stop:
			return
		}
	}
}

func (p *child) exchange(ctx context.Context, request []byte, expect identity) (response, error) {
	if err := ctx.Err(); err != nil {
		return response{}, err
	}
	wrote := make(chan error, 1)
	go func() {
		n, err := p.input.Write(request)
		if err == nil && n != len(request) {
			err = io.ErrShortWrite
		}
		wrote <- err
	}()
	select {
	case <-ctx.Done():
		return response{}, ctx.Err()
	case <-p.waited:
		return response{}, errors.New("worker exited while writing request")
	case err := <-wrote:
		if err != nil {
			return response{}, err
		}
	}
	select {
	case <-ctx.Done():
		return response{}, ctx.Err()
	case <-p.waited:
		return response{}, errors.New("worker exited during request")
	case frame, ok := <-p.frames:
		if !ok {
			return response{}, errors.New("worker response stream closed or exceeded frame limit")
		}
		return decodeResponse(frame, expect)
	}
}

func (p *child) close() {
	close(p.stop)
	p.input.Close()
	p.output.Close()
	timer := time.NewTimer(250 * time.Millisecond)
	defer timer.Stop()
	select {
	case <-p.waited:
	case <-timer.C:
		_ = p.command.Process.Kill()
		<-p.waited
	}
}

func (c *Client) supervise() {
	defer close(c.done)
	defer c.started.Store(false)
	backoff := 100 * time.Millisecond
	for c.ctx.Err() == nil {
		worker, err := startChild(c.config)
		if err == nil {
			err = c.handshake(worker)
			if err == nil {
				backoff = 100 * time.Millisecond
				c.started.Store(true)
				err = c.serve(worker)
				c.started.Store(false)
			}
			worker.close()
		}
		if c.ctx.Err() != nil {
			return
		}
		log.Printf("document engine restarting: %v", err)
		timer := time.NewTimer(backoff)
		select {
		case <-timer.C:
		case <-c.ctx.Done():
			timer.Stop()
			return
		}
		backoff = min(backoff*2, 2*time.Second)
	}
}

func (c *Client) serve(worker *child) error {
	for {
		select {
		case <-c.ctx.Done():
			return c.ctx.Err()
		case <-worker.waited:
			return errors.New("worker exited")
		case <-worker.frames:
			return errors.New("worker sent an unsolicited frame or closed its output")
		case call := <-c.queue:
			if call.context.Err() != nil {
				continue
			}
			ctx, cancel := context.WithCancel(call.context)
			stop := context.AfterFunc(c.ctx, cancel)
			reply, err := worker.exchange(ctx, call.frame, call.expect)
			stop()
			cancel()
			if err != nil {
				c.started.Store(false)
				call.reply <- outcome{err: fmt.Errorf("%w: %w", ErrUnavailable, err)}
				return err
			}
			if reply.Error != nil {
				call.reply <- outcome{err: reply.Error}
			} else {
				call.reply <- outcome{result: reply.Result}
			}
		}
	}
}
