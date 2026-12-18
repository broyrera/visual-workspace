package httpapi

import (
	"io/fs"
	"net/http"
	"os"
	"strings"

	"github.com/broyrera/visual-workspace/apps/api/internal/health"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

func Router(ready func() bool, options Options) http.Handler {
	router := chi.NewRouter()
	router.Use(middleware.Recoverer)
	router.Use(protectHTTP(options))
	router.Use(limitRequests(24))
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
	files := os.DirFS(directory)
	assets := http.FileServer(http.FS(files))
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
		case strings.HasPrefix(r.URL.Path, "/assets/"):
			name := strings.TrimPrefix(r.URL.Path, "/")
			if fs.ValidPath(name) {
				if info, err := fs.Stat(files, name); err == nil && info.Mode().IsRegular() {
					assets.ServeHTTP(w, r)
					return
				}
			}
			http.NotFound(w, r)
		default:
			http.NotFound(w, r)
		}
	})
}
