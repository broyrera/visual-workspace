package main

import (
	"context"
	"errors"
	"log"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	schema "github.com/broyrera/visual-workspace/apps/api/database"
	"github.com/broyrera/visual-workspace/apps/api/internal/agent"
	"github.com/broyrera/visual-workspace/apps/api/internal/auth"
	"github.com/broyrera/visual-workspace/apps/api/internal/collaboration"
	"github.com/broyrera/visual-workspace/apps/api/internal/config"
	"github.com/broyrera/visual-workspace/apps/api/internal/database"
	"github.com/broyrera/visual-workspace/apps/api/internal/document"
	"github.com/broyrera/visual-workspace/apps/api/internal/engine"
	httpapi "github.com/broyrera/visual-workspace/apps/api/internal/http"
	"github.com/broyrera/visual-workspace/apps/api/internal/remotemcp"
	"github.com/broyrera/visual-workspace/apps/api/internal/workspace"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
)

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	client := engine.Start(ctx, engine.Config{
		Command: cfg.NodeBinary,
		Args:    []string{"--max-old-space-size=384", "--experimental-strip-types", cfg.WorkerEntry},
	})
	defer client.Close()
	options := httpapi.Options{
		Origin: cfg.Origin, SecureCookies: !cfg.Development || strings.HasPrefix(cfg.Origin, "https://"),
		ProductionHost: cfg.ProductionHost, TrustedProxy: cfg.TrustedProxy,
	}
	ready := client.Ready
	if cfg.WebDirectory != "" {
		options.Web = httpapi.Static(cfg.WebDirectory)
	}
	if cfg.DatabaseURL != "" {
		poolConfig, err := cfg.DatabaseConfig()
		if err != nil {
			return err
		}
		pool, err := pgxpool.NewWithConfig(ctx, poolConfig)
		if err != nil {
			return errors.New("could not initialize the PostgreSQL pool")
		}
		defer pool.Close()
		migrationCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
		db := stdlib.OpenDBFromPool(pool)
		err = schema.Migrate(migrationCtx, db)
		_ = db.Close()
		cancel()
		if err != nil {
			log.Printf("database migration failed (%T)", err)
			return errors.New("could not apply hosted workspace migrations")
		}
		options.Auth, err = auth.New(pool)
		if err != nil {
			return err
		}
		options.Collaboration = collaboration.New(ctx, pool, cfg.Origin)
		options.Auth.SessionRevoked = options.Collaboration.SessionRevoked
		options.Workspaces = workspace.Service{Pool: pool, AccessChanged: options.Collaboration.WorkspaceChanged}
		options.Documents = document.Service{Pool: pool, Engine: client, Committed: options.Collaboration.Publish}
		options.Agents = &agent.Service{Pool: pool}
		options.RemoteMCP = remotemcp.Handler(*options.Agents, options.Workspaces, options.Documents, cfg.Origin)
		ready = func() bool {
			check, cancel := context.WithTimeout(ctx, time.Second)
			defer cancel()
			return client.Ready() && database.Ready(check, pool)
		}
	}
	server := &http.Server{
		Addr: cfg.Address, Handler: httpapi.Router(ready, options),
		ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 20 * time.Second,
		WriteTimeout: 40 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 32 * 1024,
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
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	if err := run(); err != nil {
		slog.Error("server exited", "error", err)
		os.Exit(1)
	}
}
