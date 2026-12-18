package config

import (
	"crypto/tls"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

func loadDatabaseURL() (string, error) {
	value := os.Getenv("VISUAL_WORKSPACE_DATABASE_URL")
	secretFile := os.Getenv("VISUAL_WORKSPACE_DATABASE_URL_FILE")
	if secretFile == "" {
		return value, nil
	}
	if value != "" {
		return "", errors.New("configure only one PostgreSQL connection source")
	}
	file, err := os.Open(secretFile)
	if err != nil {
		return "", errors.New("could not open the PostgreSQL connection secret")
	}
	defer file.Close()
	const maxSecretBytes = 8192
	data, err := io.ReadAll(io.LimitReader(file, maxSecretBytes+1))
	if err != nil || len(data) > maxSecretBytes || strings.TrimSpace(string(data)) == "" {
		return "", errors.New("invalid PostgreSQL connection secret")
	}
	return strings.TrimSpace(string(data)), nil
}

func (c Config) DatabaseConfig() (*pgxpool.Config, error) {
	pool, err := pgxpool.ParseConfig(c.DatabaseURL)
	if err != nil {
		return nil, errors.New("invalid PostgreSQL configuration")
	}
	if c.Development {
		return pool, nil
	}
	cfg := pool.ConnConfig
	if c.InternalDatabase && cfg.Host == "postgres" && cfg.Port == 5432 && cfg.TLSConfig == nil && len(cfg.Fallbacks) == 0 {
		return pool, nil
	}
	if !secureDatabaseTransport(cfg.Host, cfg.TLSConfig) {
		return nil, errors.New("production PostgreSQL requires sslmode=verify-full with a trusted CA, or a Unix socket")
	}
	for _, fallback := range cfg.Fallbacks {
		if !secureDatabaseTransport(fallback.Host, fallback.TLSConfig) {
			return nil, errors.New("production PostgreSQL fallbacks must use verified TLS or a Unix socket")
		}
	}
	return pool, nil
}

func secureDatabaseTransport(host string, cfg *tls.Config) bool {
	if filepath.IsAbs(host) {
		return true
	}
	if cfg == nil || cfg.InsecureSkipVerify || cfg.ServerName == "" {
		return false
	}
	if cfg.MinVersion < tls.VersionTLS12 {
		cfg.MinVersion = tls.VersionTLS12
	}
	return true
}
