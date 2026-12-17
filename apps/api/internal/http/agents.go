package httpapi

import (
	"net/http"

	"github.com/broyrera/visual-workspace/apps/api/internal/database"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func (a api) agentRoutes(r chi.Router) {
	r.Get("/agent-credentials", a.resource("workspaceId", 200, func(_ http.ResponseWriter, r *http.Request, actor, id pgtype.UUID) (any, error) {
		return a.Agents.List(r.Context(), actor, id)
	}))
	r.Post("/agent-credentials", a.resource("workspaceId", 201, func(w http.ResponseWriter, r *http.Request, actor, id pgtype.UUID) (any, error) {
		var input struct {
			DisplayName, Scope, DocumentID, Permission string
			ExpiresInHours                             int
		}
		if err := decode(w, r, &input, smallBodyLimit); err != nil {
			return nil, err
		}
		var documentID pgtype.UUID
		switch input.Scope {
		case "", "document":
			doc, err := database.UUID(input.DocumentID)
			if err != nil {
				return nil, database.ErrInvalid
			}
			documentID = doc
		case "workspace":
			if input.DocumentID != "" {
				return nil, database.ErrInvalid
			}
		default:
			return nil, database.ErrInvalid
		}
		if input.Permission == "" {
			input.Permission = "read"
		}
		credential, token, err := a.Agents.Create(r.Context(), actor, id, documentID, input.DisplayName, input.Permission, input.ExpiresInHours)
		return map[string]any{"credential": credential, "token": token}, err
	}))
}
