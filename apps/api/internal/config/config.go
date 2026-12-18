package config

import (
	"errors"
	"net/netip"
	"net/url"
	"os"
	"strings"
)

type Config struct {
	Address          string
	NodeBinary       string
	WorkerEntry      string
	DatabaseURL      string
	Origin           string
	WebDirectory     string
	Development      bool
	InternalDatabase bool
	ProductionHost   string
	TrustedProxy     netip.Addr
}

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func Load() (Config, error) {
	cfg := Config{
		Address:     env("VISUAL_WORKSPACE_API_ADDR", "127.0.0.1:8080"),
		NodeBinary:  env("VISUAL_WORKSPACE_NODE", "node"),
		WorkerEntry: env("VISUAL_WORKSPACE_ENGINE_ENTRY", "../engine-worker/src/main.ts"),

		Origin:           os.Getenv("VISUAL_WORKSPACE_ORIGIN"),
		WebDirectory:     os.Getenv("VISUAL_WORKSPACE_WEB_DIR"),
		Development:      os.Getenv("VISUAL_WORKSPACE_DEV") == "1",
		InternalDatabase: os.Getenv("VISUAL_WORKSPACE_INTERNAL_DATABASE") == "1",
	}
	var err error
	cfg.DatabaseURL, err = loadDatabaseURL()
	if err != nil {
		return cfg, err
	}
	if cfg.DatabaseURL == "" {
		if cfg.Origin != "" && !cfg.Development {
			return cfg, errors.New("configure PostgreSQL for the production browser origin")
		}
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
	if proxy := os.Getenv("VISUAL_WORKSPACE_TRUSTED_PROXY"); proxy != "" {
		cfg.TrustedProxy, err = netip.ParseAddr(proxy)
		if err != nil || cfg.TrustedProxy.Zone() != "" || cfg.TrustedProxy.IsUnspecified() {
			return cfg, errors.New("VISUAL_WORKSPACE_TRUSTED_PROXY must be the reverse proxy's IP address")
		}
		cfg.TrustedProxy = cfg.TrustedProxy.Unmap()
	}
	if !cfg.Development {
		cfg.ProductionHost = origin.Host
	}
	return cfg, nil
}
