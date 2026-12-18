package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"log"
	"mime"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/broyrera/visual-workspace/apps/api/internal/agent"
	"github.com/broyrera/visual-workspace/apps/api/internal/auth"
	"github.com/broyrera/visual-workspace/apps/api/internal/collaboration"
	"github.com/broyrera/visual-workspace/apps/api/internal/database"
	"github.com/broyrera/visual-workspace/apps/api/internal/document"
	"github.com/broyrera/visual-workspace/apps/api/internal/engine"
	"github.com/broyrera/visual-workspace/apps/api/internal/user"
	"github.com/broyrera/visual-workspace/apps/api/internal/workspace"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

const documentBodyLimit = 11 * 1024 * 1024
const smallBodyLimit = 16 * 1024

type Options struct {
	Auth           *auth.Service
	Workspaces     workspace.Service
	Documents      document.Service
	Origin         string
	SecureCookies  bool
	ProductionHost string
	TrustedProxy   netip.Addr
	Web            http.Handler
	Collaboration  *collaboration.Hub
	Agents         *agent.Service
	RemoteMCP      http.Handler
}

type api struct{ Options }

type endpoint func(http.ResponseWriter, *http.Request, user.User) (any, error)

func (a api) mount(r chi.Router) {
	r.Use(a.protect)
	if a.Collaboration != nil {
		r.Get("/collaboration", a.connectCollaboration)
	}
	r.Post("/invitations/accept", a.require(200, a.acceptInvite))
	if a.Agents != nil {
		r.Get("/agent-credentials", a.require(200, func(_ http.ResponseWriter, r *http.Request, actor user.User) (any, error) {
			return a.Agents.List(r.Context(), actor.ID, pgtype.UUID{})
		}))
		r.Delete("/agent-credentials/{credentialId}", a.resource("credentialId", 200, func(_ http.ResponseWriter, r *http.Request, actor, id pgtype.UUID) (any, error) {
			return map[string]bool{"revoked": true}, a.Agents.Revoke(r.Context(), actor, id)
		}))
	}
	rate := &authLimits{windows: make(map[string]authWindow), hashing: make(chan struct{}, 4), trustedProxy: a.TrustedProxy}
	r.With(rate.limit).Post("/auth/register", a.credentials(true))
	r.With(rate.limit).Post("/auth/login", a.credentials(false))
	r.Post("/auth/logout", func(w http.ResponseWriter, r *http.Request) {
		if err := a.Auth.Revoke(r.Context(), a.token(r)); err != nil {
			fail(w, err)
			return
		}
		a.cookie(w, "", -1)
		respond(w, 200, map[string]bool{"loggedOut": true})
	})
	r.Get("/auth/me", a.require(200, func(_ http.ResponseWriter, _ *http.Request, u user.User) (any, error) { return u, nil }))
	r.Get("/workspaces", a.require(200, func(_ http.ResponseWriter, r *http.Request, u user.User) (any, error) {
		return a.Workspaces.List(r.Context(), u.ID)
	}))
	r.Post("/workspaces", a.require(201, func(w http.ResponseWriter, r *http.Request, u user.User) (any, error) {
		var in struct{ Name, Description string }
		if err := decode(w, r, &in, smallBodyLimit); err != nil {
			return nil, err
		}
		return a.Workspaces.Create(r.Context(), u.ID, in.Name, in.Description)
	}))
	r.Route("/workspaces/{workspaceId}", func(r chi.Router) {
		a.sharingRoutes(r)
		if a.Agents != nil {
			a.agentRoutes(r)
		}
		r.Get("/", a.resource("workspaceId", 200, func(_ http.ResponseWriter, r *http.Request, actor, id pgtype.UUID) (any, error) {
			return a.Workspaces.Read(r.Context(), id, actor)
		}))
		r.Patch("/", a.resource("workspaceId", 200, func(w http.ResponseWriter, r *http.Request, actor, id pgtype.UUID) (any, error) {
			var in struct{ Name, Description *string }
			if err := decode(w, r, &in, smallBodyLimit); err != nil {
				return nil, err
			}
			return a.Workspaces.Update(r.Context(), id, actor, in.Name, in.Description)
		}))
		r.Delete("/", a.resource("workspaceId", 200, func(w http.ResponseWriter, r *http.Request, actor, id pgtype.UUID) (any, error) {
			var in struct{ Confirmation string }
			if err := decode(w, r, &in, smallBodyLimit); err != nil {
				return nil, err
			}
			return map[string]bool{"deleted": true}, a.Workspaces.Delete(r.Context(), id, actor, in.Confirmation)
		}))
		r.Get("/documents", a.resource("workspaceId", 200, func(_ http.ResponseWriter, r *http.Request, actor, id pgtype.UUID) (any, error) {
			return a.Documents.List(r.Context(), id, actor, r.URL.Query().Get("q"))
		}))
		r.Post("/documents", a.resource("workspaceId", 201, func(w http.ResponseWriter, r *http.Request, actor, id pgtype.UUID) (any, error) {
			var in struct {
				Title    string
				Exchange json.RawMessage
			}
			if err := decode(w, r, &in, documentBodyLimit); err != nil {
				return nil, err
			}
			return a.Documents.Create(r.Context(), id, actor, in.Title, in.Exchange)
		}))
	})
	r.Route("/documents/{documentId}", func(r chi.Router) {
		r.Get("/", a.resource("documentId", 200, func(_ http.ResponseWriter, r *http.Request, actor, id pgtype.UUID) (any, error) {
			return a.Documents.Read(r.Context(), id, actor)
		}))
		r.Get("/export", a.resource("documentId", 200, func(_ http.ResponseWriter, r *http.Request, actor, id pgtype.UUID) (any, error) {
			return a.Documents.Export(r.Context(), id, actor, r.URL.Query().Get("format") == "context")
		}))
		r.Patch("/", a.mutate("rename", smallBodyLimit))
		r.Post("/mutations", a.mutate("mutations", documentBodyLimit))
		r.Post("/import", a.mutate("import", documentBodyLimit))
		r.Post("/archive", a.mutate("archive", smallBodyLimit))
		r.Post("/restore", a.mutate("restore", smallBodyLimit))
		r.Post("/duplicate", a.resource("documentId", 201, func(w http.ResponseWriter, r *http.Request, actor, id pgtype.UUID) (any, error) {
			var in struct{ Title string }
			if err := decode(w, r, &in, smallBodyLimit); err != nil {
				return nil, err
			}
			return a.Documents.Duplicate(r.Context(), id, actor, in.Title)
		}))
	})
}

func (a api) mutate(kind string, limit int64) http.HandlerFunc {
	return a.resource("documentId", 200, func(w http.ResponseWriter, r *http.Request, actor, id pgtype.UUID) (any, error) {
		var in document.Mutation
		if err := decode(w, r, &in, limit); err != nil {
			return nil, err
		}
		return a.Documents.Mutate(r.Context(), id, actor, kind, in)
	})
}

func (a api) resource(param string, status int, fn func(http.ResponseWriter, *http.Request, pgtype.UUID, pgtype.UUID) (any, error)) http.HandlerFunc {
	return a.require(status, func(w http.ResponseWriter, r *http.Request, u user.User) (any, error) {
		id, err := database.UUID(chi.URLParam(r, param))
		if err != nil {
			return nil, err
		}
		return fn(w, r, u.ID, id)
	})
}

func (a api) require(status int, fn endpoint) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, err := a.Auth.Authenticate(r.Context(), a.token(r))
		if err != nil {
			fail(w, err)
			return
		}
		result, err := fn(w, r, u)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, status, result)
	}
}

func (a api) credentials(register bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var input struct{ Email, DisplayName, Password string }
		if err := decode(w, r, &input, smallBodyLimit); err != nil {
			fail(w, err)
			return
		}
		var u user.User
		var token string
		var err error
		status := http.StatusOK
		if register {
			status = http.StatusCreated
			u, token, err = a.Auth.Register(r.Context(), input.Email, input.DisplayName, input.Password)
		} else {
			u, token, err = a.Auth.Login(r.Context(), input.Email, input.Password)
		}
		if err != nil {
			fail(w, err)
			return
		}
		if err := a.Auth.Revoke(r.Context(), a.token(r)); err != nil {
			fail(w, err)
			return
		}
		a.cookie(w, token, int(auth.SessionLifetime.Seconds()))
		respond(w, status, u)
	}
}

func (a api) token(r *http.Request) string {
	cookie, err := r.Cookie(a.cookieName())
	if err != nil {
		return ""
	}
	return cookie.Value
}

func (a api) cookieName() string {
	if a.SecureCookies {
		return "__Host-vw-session"
	}
	return "vw-dev-session"
}

func (a api) cookie(w http.ResponseWriter, value string, age int) {
	http.SetCookie(w, &http.Cookie{Name: a.cookieName(), Value: value, Path: "/", MaxAge: age, HttpOnly: true,
		Secure: a.SecureCookies, SameSite: http.SameSiteStrictMode})
}

func sameLoopbackOrigin(configured, actual string) bool {
	if actual == configured {
		return true
	}
	base, err1 := url.Parse(configured)
	got, err2 := url.Parse(actual)
	if err1 != nil || err2 != nil || base.Scheme != "http" || got.Scheme != "http" {
		return false
	}
	isLoopback := func(host string) bool {
		return strings.EqualFold(host, "localhost") || host == "127.0.0.1" || host == "::1" || host == "[::1]"
	}
	return isLoopback(base.Hostname()) && isLoopback(got.Hostname()) && base.Port() == got.Port() &&
		got.User == nil && got.Path == "" && got.RawQuery == "" && got.Fragment == ""
}

func (a api) protect(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		origins := r.Header.Values("Origin")
		if r.Method != http.MethodGet && r.Method != http.MethodHead &&
			(len(origins) != 1 || !sameLoopbackOrigin(a.Origin, origins[0]) || r.Header.Get("Sec-Fetch-Site") == "cross-site") {
			sendError(w, 403, "csrf_rejected", "The request origin is not allowed.", nil)
			return
		}
		next.ServeHTTP(w, r)
	})
}

type authWindow struct {
	until time.Time
	count int
}
type authLimits struct {
	mu           sync.Mutex
	windows      map[string]authWindow
	sweep        time.Time
	hashing      chan struct{}
	trustedProxy netip.Addr
}

func (limits *authLimits) allow(host string, now time.Time) bool {
	limits.mu.Lock()
	defer limits.mu.Unlock()
	if now.After(limits.sweep) {
		for key, entry := range limits.windows {
			if !now.Before(entry.until) {
				delete(limits.windows, key)
			}
		}
		limits.sweep = now.Add(time.Minute)
	}
	entry, exists := limits.windows[host]
	if !exists && len(limits.windows) >= 4096 {
		return false
	}
	if !now.Before(entry.until) {
		entry = authWindow{until: now.Add(time.Minute)}
	}
	if entry.count >= 12 {
		return false
	}
	entry.count++
	limits.windows[host] = entry
	return true
}

func (limits *authLimits) limit(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if limits.allow(clientAddress(r, limits.trustedProxy), time.Now()) {
			select {
			case limits.hashing <- struct{}{}:
				defer func() { <-limits.hashing }()
				next.ServeHTTP(w, r)
				return
			default:
			}
		}
		w.Header().Set("Retry-After", "60")
		sendError(w, 429, "rate_limited", "Too many authentication attempts. Try again shortly.", nil)
	})
}

func decode(w http.ResponseWriter, r *http.Request, value any, limit int64) error {
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		return database.ErrInvalid
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
	decoder.DisallowUnknownFields()
	var body json.RawMessage
	if err := decoder.Decode(&body); err != nil {
		return err
	}
	if len(body) == 0 || body[0] != '{' {
		return database.ErrInvalid
	}
	if err := decoder.Decode(new(json.RawMessage)); err != io.EOF {
		var oversized *http.MaxBytesError
		if errors.As(err, &oversized) {
			return err
		}
		return database.ErrInvalid
	}
	// Leave room for the worker envelope around document and patch payloads.
	if engine.JSONTooDeep(body, 90) {
		return database.ErrInvalid
	}
	strict := json.NewDecoder(bytes.NewReader(body))
	strict.DisallowUnknownFields()
	if strict.Decode(value) != nil {
		return database.ErrInvalid
	}
	return nil
}

func respond(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"data": data})
}

func sendError(w http.ResponseWriter, status int, code, message string, details any) {
	body := map[string]any{"code": code, "message": message}
	if details != nil {
		body["details"] = details
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"error": body})
}

func fail(w http.ResponseWriter, err error) {
	var maxBytes *http.MaxBytesError
	var conflict *document.RevisionConflict
	var domain *engine.DomainError
	switch {
	case errors.As(err, &maxBytes):
		sendError(w, 413, "too_large", "The request exceeds the size limit.", nil)
	case errors.As(err, &conflict):
		sendError(w, 409, "revision_conflict", "The document changed. Reopen the latest revision before making further edits.", map[string]string{"currentRevision": conflict.Current})
	case errors.As(err, &domain):
		// Issues are domain validation details. Internal or protocol failures remain generic.
		if domain.Code == "engine_failure" {
			sendError(w, 503, "engine_unavailable", "The document engine is temporarily unavailable.", nil)
		} else {
			sendError(w, 422, "invalid_document_change", "The document engine rejected the change.", domain.Issues)
		}
	case errors.Is(err, database.ErrInvalid):
		sendError(w, 400, "invalid_request", "Check the supplied fields and try again.", nil)
	case errors.Is(err, database.ErrUnauthenticated):
		sendError(w, 401, "authentication_required", "Sign in with valid credentials to continue.", nil)
	case errors.Is(err, database.ErrForbidden):
		sendError(w, 403, "forbidden", "Your workspace role does not allow this operation.", nil)
	case errors.Is(err, database.ErrNotFound):
		sendError(w, 404, "not_found", "The requested resource is unavailable.", nil)
	case errors.Is(err, database.ErrConflict):
		sendError(w, 409, "already_exists", "An account with that email already exists.", nil)
	case errors.Is(err, workspace.ErrInvitation):
		sendError(w, 410, "invitation_unavailable", err.Error(), nil)
	case errors.Is(err, workspace.ErrInvitationEmail):
		sendError(w, 403, "invitation_email_required", err.Error(), nil)
	case errors.Is(err, workspace.ErrOwnerProtected), errors.Is(err, workspace.ErrPersonalSharing):
		sendError(w, 403, "workspace_protected", err.Error(), nil)
	case errors.Is(err, document.ErrMutationID):
		sendError(w, 409, "mutation_id_reused", err.Error(), nil)
	case errors.Is(err, document.ErrArchived):
		sendError(w, 409, "document_archived", err.Error(), nil)
	case errors.Is(err, document.ErrConfirmation):
		sendError(w, 409, "confirmation_required", err.Error(), nil)
	case errors.Is(err, document.ErrEngine):
		sendError(w, 503, "engine_unavailable", "The document engine is temporarily unavailable.", nil)
	default:
		var syntax *json.SyntaxError
		if errors.As(err, &syntax) || errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
			fail(w, database.ErrInvalid)
			return
		}
		log.Printf("hosted API failure (%T)", err)
		sendError(w, 500, "internal_error", "The operation could not be completed.", nil)
	}
}
