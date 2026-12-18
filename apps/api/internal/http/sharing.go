package httpapi

import (
	"net/http"

	"github.com/broyrera/visual-workspace/apps/api/internal/database"
	"github.com/broyrera/visual-workspace/apps/api/internal/user"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func (a api) sharingRoutes(r chi.Router) {
	r.Get("/sharing", a.resource("workspaceId", 200, func(_ http.ResponseWriter, r *http.Request, actor, id pgtype.UUID) (any, error) {
		return a.Workspaces.Sharing(r.Context(), id, actor)
	}))
	r.Post("/invitations", a.resource("workspaceId", 201, func(w http.ResponseWriter, r *http.Request, actor, id pgtype.UUID) (any, error) {
		var input struct {
			Role, Email    string
			ExpiresInHours int
		}
		if err := decode(w, r, &input, smallBodyLimit); err != nil {
			return nil, err
		}
		invite, token, err := a.Workspaces.Invite(r.Context(), id, actor, input.Role, input.Email, input.ExpiresInHours)
		return map[string]any{"invitation": invite, "token": token}, err
	}))
	r.Delete("/invitations/{invitationId}", a.resource("workspaceId", 200, func(_ http.ResponseWriter, r *http.Request, actor, id pgtype.UUID) (any, error) {
		invite, err := database.UUID(chi.URLParam(r, "invitationId"))
		if err != nil {
			return nil, err
		}
		return map[string]bool{"revoked": true}, a.Workspaces.RevokeInvite(r.Context(), id, actor, invite)
	}))
	r.Patch("/members/{memberId}", a.resource("workspaceId", 200, func(w http.ResponseWriter, r *http.Request, actor, id pgtype.UUID) (any, error) {
		member, err := database.UUID(chi.URLParam(r, "memberId"))
		if err != nil {
			return nil, err
		}
		var input struct{ Role string }
		if err := decode(w, r, &input, smallBodyLimit); err != nil {
			return nil, err
		}
		return map[string]bool{"updated": true}, a.Workspaces.ChangeRole(r.Context(), id, actor, member, input.Role)
	}))
	r.Delete("/members/{memberId}", a.resource("workspaceId", 200, func(_ http.ResponseWriter, r *http.Request, actor, id pgtype.UUID) (any, error) {
		member, err := database.UUID(chi.URLParam(r, "memberId"))
		if err != nil {
			return nil, err
		}
		return map[string]bool{"removed": true}, a.Workspaces.Remove(r.Context(), id, actor, member)
	}))
}

func (a api) acceptInvite(w http.ResponseWriter, r *http.Request, actor user.User) (any, error) {
	var input struct{ Token string }
	if err := decode(w, r, &input, smallBodyLimit); err != nil {
		return nil, err
	}
	return a.Workspaces.Accept(r.Context(), actor, input.Token)
}

func (a api) connectCollaboration(w http.ResponseWriter, r *http.Request) {
	origins := r.Header.Values("Origin")
	if len(origins) != 1 || !a.Collaboration.AllowsOrigin(origins[0]) {
		sendError(w, 403, "origin_rejected", "The connection origin is not allowed.", nil)
		return
	}
	session, err := a.Auth.AuthenticateSession(r.Context(), a.token(r))
	if err != nil {
		fail(w, err)
		return
	}
	a.Collaboration.Serve(w, r, session)
}
