package health

import (
	"encoding/json"
	"net/http"
)

func respond(w http.ResponseWriter, status int, value string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"status": value})
}

func Live(w http.ResponseWriter, _ *http.Request) {
	respond(w, http.StatusOK, "ok")
}

func Ready(ready func() bool) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		if !ready() {
			respond(w, http.StatusServiceUnavailable, "dependencies_unavailable")
			return
		}
		respond(w, http.StatusOK, "ready")
	}
}
