package engine

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"sync/atomic"
	"time"
)

var (
	ErrUnavailable = errors.New("document engine unavailable")
	ErrQueueFull   = errors.New("document engine queue is full")
)

type Config struct {
	Command        string
	Args           []string
	Dir            string
	QueueSize      int
	RequestTimeout time.Duration
	StartupTimeout time.Duration
}

type Client struct {
	config  Config
	ctx     context.Context
	cancel  context.CancelFunc
	queue   chan queuedCall
	done    chan struct{}
	started atomic.Bool
}

type queuedCall struct {
	context context.Context
	frame   []byte
	expect  identity
	reply   chan outcome
}

type outcome struct {
	result json.RawMessage
	err    error
}

func Start(parent context.Context, config Config) *Client {
	if config.QueueSize < 1 {
		config.QueueSize = 8
	}
	if config.RequestTimeout <= 0 {
		config.RequestTimeout = 10 * time.Second
	}
	if config.StartupTimeout <= 0 {
		config.StartupTimeout = 5 * time.Second
	}
	ctx, cancel := context.WithCancel(parent)
	client := &Client{config: config, ctx: ctx, cancel: cancel, queue: make(chan queuedCall, config.QueueSize), done: make(chan struct{})}
	go client.supervise()
	return client
}

func (c *Client) Ready() bool { return c.ctx.Err() == nil && c.started.Load() }

func (c *Client) Close() {
	c.cancel()
	<-c.done
}

func correlationID() (string, error) {
	var entropy [16]byte
	if _, err := rand.Read(entropy[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(entropy[:]), nil
}

// Call returns a candidate only after a complete, correlated reply. Callers own persistence.
func (c *Client) Call(parent context.Context, request Request) (json.RawMessage, error) {
	if request.Operation == "handshake" {
		return nil, errors.New("the supervisor performs the worker handshake")
	}
	ctx, cancel := context.WithTimeout(parent, c.config.RequestTimeout)
	defer cancel()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if c.ctx.Err() != nil {
		return nil, ErrUnavailable
	}
	id, err := correlationID()
	if err != nil {
		return nil, err
	}
	frame, expect, err := encodeRequest(request, id)
	if err != nil {
		return nil, err
	}
	call := queuedCall{context: ctx, frame: frame, expect: expect, reply: make(chan outcome, 1)}
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-c.ctx.Done():
		return nil, ErrUnavailable
	case c.queue <- call:
	default:
		return nil, ErrQueueFull
	}
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-c.ctx.Done():
		return nil, ErrUnavailable
	case reply := <-call.reply:
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if c.ctx.Err() != nil {
			return nil, ErrUnavailable
		}
		return reply.result, reply.err
	}
}

func (c *Client) handshake(worker *child) error {
	id, err := correlationID()
	if err != nil {
		return err
	}
	frame, expect, err := encodeRequest(Request{Operation: "handshake"}, id)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(c.ctx, c.config.StartupTimeout)
	defer cancel()
	reply, err := worker.exchange(ctx, frame, expect)
	if err != nil {
		return err
	}
	if reply.Error != nil || !compatible(reply.Result) {
		return errors.New("incompatible document engine handshake")
	}
	return nil
}
