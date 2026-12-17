package config

import (
	"errors"
	"net/url"
	"os"
	"strings"
)

type Config struct {
	Address      string
	NodeBinary   string
	WorkerEntry  string
	DatabaseURL  string
	Origin       string
	WebDirectory string
	Development  bool
}

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func Load() (Config, error) {
	cfg := Config{
		Address:      env("VISUAL_WORKSPACE_API_ADDR", "127.0.0.1:8080"),
		NodeBinary:   env("VISUAL_WORKSPACE_NODE", "node"),
		WorkerEntry:  env("VISUAL_WORKSPACE_ENGINE_ENTRY", "../engine-worker/src/main.ts"),
		DatabaseURL:  os.Getenv("VISUAL_WORKSPACE_DATABASE_URL"),
		Origin:       os.Getenv("VISUAL_WORKSPACE_ORIGIN"),
		WebDirectory: os.Getenv("VISUAL_WORKSPACE_WEB_DIR"),
		Development:  os.Getenv("VISUAL_WORKSPACE_DEV") == "1",
	}
	if cfg.DatabaseURL == "" {
		return cfg, nil
	}
	if cfg.Development && cfg.Origin == "" {
		cfg.Origin = "http://127.0.0.1:5173"
	}
	origin, err := url.Parse(cfg.Origin)
	if err != nil || origin.Host == "" || origin.User != nil || origin.Path != "" ||
		origin.RawQuery != "" || origin.Fragment != "" || origin.ForceQuery || strings.HasSuffix(cfg.Origin, "#") {
		return cfg, errors.New("set VISUAL_WORKSPACE_ORIGIN to the browser origin without a trailing slash")
	}
	loopback := origin.Hostname() == "127.0.0.1" || origin.Hostname() == "localhost" || origin.Hostname() == "::1"
	if origin.Scheme != "https" && !(cfg.Development && origin.Scheme == "http" && loopback) {
		return cfg, errors.New("the browser origin requires HTTPS outside loopback development")
	}
	return cfg, nil
}
