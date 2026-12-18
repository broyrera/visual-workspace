package remotemcp

import (
	"context"
	"errors"
	"mime"
	"net"
	"net/http"
	"net/url"
	"strings"

	"github.com/broyrera/visual-workspace/apps/api/internal/agent"
	"github.com/broyrera/visual-workspace/apps/api/internal/database"
	"github.com/broyrera/visual-workspace/apps/api/internal/document"
	"github.com/broyrera/visual-workspace/apps/api/internal/workspace"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type credentialKey struct{}

func Handler(agents agent.Service, workspaces workspace.Service, documents document.Service, origin string) http.Handler {
	server := mcp.NewServer(&mcp.Implementation{Name: "visual-workspace-hosted", Version: "0.7.6"}, &mcp.ServerOptions{
		Instructions: "Discover the credential's workspace and choose an explicit document. Read its current revision before previewing and applying a small patch. Use document-level optimistic concurrency. A revision conflict requires rereading the document and revising the patch.",
	})
	tools{workspaces: workspaces, documents: documents}.register(server)
	transport := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return server }, &mcp.StreamableHTTPOptions{
		Stateless: true, JSONResponse: true, MaxRequestBodyBytes: 11 * 1024 * 1024,
		PropagateRequestCancellation: true,
		// The outer handler enforces the configured Host even when TLS terminates at a loopback proxy.
		DisableLocalhostProtection: true,
	})
	publicURL, _ := url.Parse(origin)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		origins := r.Header.Values("Origin")
		if !allowedHost(publicURL, r.Host) || (len(origins) != 0 && (len(origins) != 1 || origins[0] != origin)) {
			http.Error(w, "MCP host or origin is not allowed", http.StatusForbidden)
			return
		}
		if r.Method == http.MethodPost {
			mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
			if err != nil || mediaType != "application/json" {
				http.Error(w, "MCP requests require application/json", http.StatusUnsupportedMediaType)
				return
			}
		}
		scheme, token, _ := strings.Cut(r.Header.Get("Authorization"), " ")
		if !strings.EqualFold(scheme, "Bearer") {
			token = ""
		}
		credential, err := agents.Authenticate(r.Context(), token)
		switch {
		case errors.Is(err, database.ErrUnauthenticated):
			w.Header().Set("WWW-Authenticate", `Bearer realm="visual-workspace"`)
			http.Error(w, "A valid agent credential is required", http.StatusUnauthorized)
		case errors.Is(err, database.ErrNotFound), errors.Is(err, database.ErrForbidden):
			http.Error(w, "The credential no longer has workspace access", http.StatusForbidden)
		case err != nil:
			http.Error(w, "Agent authentication is temporarily unavailable", http.StatusServiceUnavailable)
		default:
			transport.ServeHTTP(privateResponse{ResponseWriter: w}, r.WithContext(context.WithValue(r.Context(), credentialKey{}, credential)))
		}
	})
}

// Preserve the cache policy when the MCP SDK configures streaming headers.
type privateResponse struct{ http.ResponseWriter }

func (w privateResponse) WriteHeader(status int) {
	w.Header().Set("Cache-Control", "no-store, no-transform")
	w.ResponseWriter.WriteHeader(status)
}

func (w privateResponse) Write(body []byte) (int, error) {
	w.Header().Set("Cache-Control", "no-store, no-transform")
	return w.ResponseWriter.Write(body)
}

func (w privateResponse) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w privateResponse) FlushError() error {
	w.Header().Set("Cache-Control", "no-store, no-transform")
	return http.NewResponseController(w.ResponseWriter).Flush()
}

func (w privateResponse) Flush() { _ = w.FlushError() }

func allowedHost(configured *url.URL, host string) bool {
	if configured == nil || configured.Host == "" || host == "" {
		return false
	}
	if strings.EqualFold(configured.Host, host) {
		return true
	}
	if configured.Scheme != "http" || !loopback(configured.Hostname()) {
		return false
	}
	name, _, err := net.SplitHostPort(host)
	if err != nil {
		name = host
	}
	return loopback(name)
}

func loopback(host string) bool {
	return strings.EqualFold(host, "localhost") || host == "127.0.0.1" || host == "::1" || host == "[::1]"
}
