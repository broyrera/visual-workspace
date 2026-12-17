package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/broyrera/visual-workspace/apps/api/internal/config"
	"github.com/broyrera/visual-workspace/apps/api/internal/engine"
	httpapi "github.com/broyrera/visual-workspace/apps/api/internal/http"
)

func run() error {
	cfg := config.Load()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	client := engine.Start(ctx, engine.Config{
		Command: cfg.NodeBinary,
		Args:    []string{"--experimental-strip-types", cfg.WorkerEntry},
	})
	defer client.Close()
	server := &http.Server{
		Addr: cfg.Address, Handler: httpapi.Router(client.Ready),
		ReadHeaderTimeout: 3 * time.Second,
	}
	stopped := make(chan error, 1)
	go func() { stopped <- server.ListenAndServe() }()
	log.Printf("Visual Workspace API listening on %s", cfg.Address)
	select {
	case err := <-stopped:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		return server.Shutdown(shutdown)
	}
	return nil
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
