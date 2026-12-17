package httpapi

import (
	"net/http"
	"net/netip"
	"net/url"
	"strings"
)

func protectHTTP(o Options) func(http.Handler) http.Handler {
	policy := "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
		"font-src 'self' data:; img-src 'self' data: blob:; worker-src 'self' blob:; " +
		"base-uri 'none'; frame-ancestors 'none'; form-action 'self'; " +
		"connect-src 'self' ws://127.0.0.1:* ws://localhost:* ws://[::1]:*"
	// Same-origin WebSocket matching has differed between browser engines.
	if origin, err := url.Parse(o.Origin); err == nil && origin.Host != "" && (origin.Scheme == "http" || origin.Scheme == "https") {
		policy += " " + strings.Replace(origin.Scheme, "http", "ws", 1) + "://" + origin.Host
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if o.ProductionHost != "" && !strings.EqualFold(r.Host, o.ProductionHost) {
				http.Error(w, "Unexpected host", http.StatusMisdirectedRequest)
				return
			}
			if o.ProductionHost != "" {
				w.Header().Set("Strict-Transport-Security", "max-age=31536000")
			}
			w.Header().Set("Content-Security-Policy", policy)
			w.Header().Set("Referrer-Policy", "no-referrer")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("X-Frame-Options", "DENY")
			next.ServeHTTP(w, r)
		})
	}
}

func limitRequests(maxConcurrent int) func(http.Handler) http.Handler {
	active := make(chan struct{}, maxConcurrent)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/api/v1/collaboration" ||
				(r.URL.Path != "/mcp" && !strings.HasPrefix(r.URL.Path, "/api/v1/")) {
				next.ServeHTTP(w, r)
				return
			}
			select {
			case active <- struct{}{}:
				defer func() { <-active }()
				next.ServeHTTP(w, r)
			default:
				w.Header().Set("Retry-After", "1")
				w.Header().Set("Cache-Control", "no-store")
				sendError(w, http.StatusServiceUnavailable, "server_busy", "The workspace is busy. Try again shortly.", nil)
			}
		})
	}
}

func clientAddress(r *http.Request, trustedProxy netip.Addr) string {
	peer, err := netip.ParseAddrPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	address := peer.Addr().Unmap()
	if address == trustedProxy {
		if values := r.Header.Values("X-Real-IP"); len(values) == 1 {
			if client, err := netip.ParseAddr(values[0]); err == nil && client.Zone() == "" {
				return client.Unmap().String()
			}
		}
	}
	return address.String()
}
