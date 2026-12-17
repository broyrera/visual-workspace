package config

import "os"

type Config struct {
	Address     string
	NodeBinary  string
	WorkerEntry string
}

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func Load() Config {
	return Config{
		Address:     env("VISUAL_WORKSPACE_API_ADDR", "127.0.0.1:8080"),
		NodeBinary:  env("VISUAL_WORKSPACE_NODE", "node"),
		WorkerEntry: env("VISUAL_WORKSPACE_ENGINE_ENTRY", "../engine-worker/src/main.ts"),
	}
}
