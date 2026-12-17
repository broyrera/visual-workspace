package httpapi

import (
	"net/http"

	"github.com/broyrera/visual-workspace/apps/api/internal/health"
	"github.com/go-chi/chi/v5"
)

func Router(ready func() bool) http.Handler {
	router := chi.NewRouter()
	router.Get("/healthz", health.Live)
	router.Get("/readyz", health.Ready(ready))
	return router
}
