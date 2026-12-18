package workspace

import (
	"context"
	"strings"
	"unicode/utf8"

	"github.com/broyrera/visual-workspace/apps/api/internal/database"
	"github.com/broyrera/visual-workspace/apps/api/internal/database/queries"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Service struct {
	Pool          *pgxpool.Pool
	AccessChanged func(pgtype.UUID)
}

func (s Service) notifyAccess(id pgtype.UUID) {
	if s.AccessChanged != nil {
		s.AccessChanged(id)
	}
}

type Workspace struct {
	ID          pgtype.UUID `json:"id"`
	Name        string      `json:"name"`
	Description string      `json:"description"`
	Personal    bool        `json:"personal"`
	Role        string      `json:"role"`
	Shared      bool        `json:"shared"`
}

func WriteAllowed(role string) bool { return role == "owner" || role == "editor" }

func Check(ctx context.Context, q *queries.Queries, id, actor pgtype.UUID) (Workspace, error) {
	w, err := q.GetWorkspace(ctx, queries.GetWorkspaceParams{ID: id, UserID: actor})
	return Workspace(w), database.NotFound(err)
}

// Membership changes must take the administrative workspace lock before changing any roles.
func LockWrite(ctx context.Context, q *queries.Queries, id, actor pgtype.UUID) (Workspace, error) {
	if _, err := q.LockWorkspaceForWrite(ctx, id); err != nil {
		return Workspace{}, database.NotFound(err)
	}
	w, err := Check(ctx, q, id, actor)
	if err == nil && !WriteAllowed(w.Role) {
		return Workspace{}, database.ErrForbidden
	}
	return w, err
}

func Create(ctx context.Context, q *queries.Queries, actor pgtype.UUID, name, description string, personal bool) (Workspace, error) {
	name, description = strings.TrimSpace(name), strings.TrimSpace(description)
	if !valid(name, description) {
		return Workspace{}, database.ErrInvalid
	}
	id, err := q.CreateWorkspace(ctx, queries.CreateWorkspaceParams{Name: name, Description: description, CreatedBy: actor, Personal: personal})
	if err != nil {
		return Workspace{}, err
	}
	err = q.AddWorkspaceOwner(ctx, queries.AddWorkspaceOwnerParams{WorkspaceID: id, UserID: actor})
	return Workspace{ID: id, Name: name, Description: description, Personal: personal, Role: "owner"}, err
}

func (s Service) Create(ctx context.Context, actor pgtype.UUID, name, description string) (result Workspace, err error) {
	err = database.Transaction(ctx, s.Pool, func(q *queries.Queries) error {
		result, err = Create(ctx, q, actor, name, description, false)
		return err
	})
	return
}

func (s Service) List(ctx context.Context, actor pgtype.UUID) ([]Workspace, error) {
	rows, err := queries.New(s.Pool).ListWorkspaces(ctx, actor)
	if err != nil {
		return nil, err
	}
	result := make([]Workspace, 0, len(rows))
	for _, row := range rows {
		result = append(result, Workspace(row))
	}
	return result, nil
}

func (s Service) Read(ctx context.Context, id, actor pgtype.UUID) (Workspace, error) {
	return Check(ctx, queries.New(s.Pool), id, actor)
}

func valid(name, description string) bool {
	return name != "" && !strings.ContainsRune(name+description, 0) &&
		utf8.RuneCountInString(name) <= 120 && utf8.RuneCountInString(description) <= 2000
}

func (s Service) Update(ctx context.Context, id, actor pgtype.UUID, name, description *string) (result Workspace, err error) {
	err = s.administer(ctx, id, actor, func(q *queries.Queries, w Workspace) error {
		if name != nil {
			w.Name = strings.TrimSpace(*name)
		}
		if description != nil {
			w.Description = strings.TrimSpace(*description)
		}
		if !valid(w.Name, w.Description) {
			return database.ErrInvalid
		}
		result = w
		return q.UpdateWorkspace(ctx, queries.UpdateWorkspaceParams{ID: id, Name: w.Name, Description: w.Description})
	})
	return
}

func (s Service) Delete(ctx context.Context, id, actor pgtype.UUID, confirmation string) error {
	err := s.administer(ctx, id, actor, func(q *queries.Queries, w Workspace) error {
		if w.Personal {
			return database.ErrForbidden
		}
		if confirmation != w.Name {
			return database.ErrInvalid
		}
		return q.DeleteWorkspace(ctx, id)
	})
	if err == nil {
		s.notifyAccess(id)
	}
	return err
}

func (s Service) administer(ctx context.Context, id, actor pgtype.UUID, fn func(*queries.Queries, Workspace) error) error {
	if _, err := s.Read(ctx, id, actor); err != nil {
		return err
	}
	return database.Transaction(ctx, s.Pool, func(q *queries.Queries) error {
		if _, err := q.LockWorkspaceForAdministration(ctx, id); err != nil {
			return database.NotFound(err)
		}
		w, err := Check(ctx, q, id, actor)
		if err != nil {
			return err
		}
		if w.Role != "owner" {
			return database.ErrForbidden
		}
		return fn(q, w)
	})
}
