package httpapi

import (
	"net/http"

	"github.com/broyrera/visual-workspace/apps/api/internal/health"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

func Router(ready func() bool, options Options) http.Handler {
	router := chi.NewRouter()
	router.Use(middleware.Recoverer)
	router.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("X-Frame-Options", "DENY")
			next.ServeHTTP(w, r)
		})
	})
	router.Get("/healthz", health.Live)
	router.Get("/readyz", health.Ready(ready))
	if options.RemoteMCP != nil {
		router.Handle("/mcp", options.RemoteMCP)
	}
	router.Route("/api/v1", func(r chi.Router) {
		r.NotFound(func(w http.ResponseWriter, _ *http.Request) {
			sendError(w, 404, "not_found", "The requested endpoint is unavailable.", nil)
		})
		r.MethodNotAllowed(func(w http.ResponseWriter, _ *http.Request) {
			sendError(w, 405, "method_not_allowed", "This endpoint does not accept that method.", nil)
		})
		if options.Auth != nil {
			(api{options}).mount(r)
		}
	})
	if options.Web != nil {
		router.Handle("/*", options.Web)
	}
	return router
}

func Static(directory string) http.Handler {
	assets := http.FileServer(http.Dir(directory))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		switch {
		case r.URL.Path == "/", r.URL.Path == "/hosted", r.URL.Path == "/account", r.URL.Path == "/invite",
			len(r.URL.Path) > len("/documents/") && r.URL.Path[:len("/documents/")] == "/documents/":
			w.Header().Set("Cache-Control", "no-cache")
			http.ServeFile(w, r, directory+"/index.html")
		default:
			assets.ServeHTTP(w, r)
		}
	})
}
