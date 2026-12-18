package config

import (
	"crypto/tls"
	"os"
	"path/filepath"
	"testing"
)

func TestProductionRequiresVerifiedDatabaseTransport(t *testing.T) {
	for _, tc := range []struct {
		name string
		dsn  string
		ok   bool
	}{
		{"verified TLS", "postgres://db.example/workspace?sslmode=verify-full", true},
		{"Unix socket", "host=/run/postgresql dbname=workspace", true},
		{"default fallback", "postgres://db.example/workspace", false},
		{"plain TCP", "postgres://db.example/workspace?sslmode=disable", false},
		{"unverified TLS", "postgres://db.example/workspace?sslmode=require", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			pool, err := (Config{DatabaseURL: tc.dsn}).DatabaseConfig()
			if (err == nil) != tc.ok {
				t.Fatalf("valid production config = %t, error = %v", tc.ok, err)
			}
			if err == nil && pool.ConnConfig.TLSConfig != nil && pool.ConnConfig.TLSConfig.MinVersion < tls.VersionTLS12 {
				t.Fatal("expected TLS 1.2 minimum")
			}
		})
	}
}

func TestInternalDockerDatabaseExceptionIsNarrow(t *testing.T) {
	for _, tc := range []struct {
		dsn string
		ok  bool
	}{
		{"postgres://db.example/workspace?sslmode=disable", false},
		{"postgres://postgres:5433/workspace?sslmode=disable", false},
		{"postgres://postgres:5432/workspace?sslmode=disable", true},
	} {
		_, err := (Config{DatabaseURL: tc.dsn, InternalDatabase: true}).DatabaseConfig()
		if (err == nil) != tc.ok {
			t.Fatalf("internal database config %q valid = %t, error = %v", tc.dsn, tc.ok, err)
		}
	}
}

func TestLoadProductionSecret(t *testing.T) {
	t.Setenv("VISUAL_WORKSPACE_DEV", "")
	t.Setenv("VISUAL_WORKSPACE_ORIGIN", "https://workspace.example")
	t.Setenv("VISUAL_WORKSPACE_DATABASE_URL", "")
	t.Setenv("VISUAL_WORKSPACE_TRUSTED_PROXY", "")
	file := filepath.Join(t.TempDir(), "connection")
	dsn := "postgres://db.example/workspace?sslmode=verify-full"
	if err := os.WriteFile(file, []byte(dsn+"\n"), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("VISUAL_WORKSPACE_DATABASE_URL_FILE", file)
	cfg, err := Load()
	if err != nil || cfg.DatabaseURL != dsn || cfg.ProductionHost != "workspace.example" {
		t.Fatalf("expected production origin and file-backed PostgreSQL configuration: %v", err)
	}
	t.Setenv("VISUAL_WORKSPACE_DATABASE_URL", dsn)
	if _, err := Load(); err == nil {
		t.Fatal("accepted conflicting PostgreSQL connection sources")
	}
	t.Setenv("VISUAL_WORKSPACE_DATABASE_URL", "")
	t.Setenv("VISUAL_WORKSPACE_ORIGIN", "http://workspace.example")
	if _, err := Load(); err == nil {
		t.Fatal("accepted insecure production browser origin")
	}
}
