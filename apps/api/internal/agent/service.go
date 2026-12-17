package agent

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/broyrera/visual-workspace/apps/api/internal/database"
	"github.com/broyrera/visual-workspace/apps/api/internal/database/queries"
	"github.com/broyrera/visual-workspace/apps/api/internal/workspace"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

const tokenPrefix = "vw_agent_"

type Service struct{ Pool *pgxpool.Pool }

type Credential struct {
	ID          pgtype.UUID        `json:"id"`
	OwnerUserID pgtype.UUID        `json:"-"`
	DisplayName string             `json:"displayName"`
	WorkspaceID pgtype.UUID        `json:"workspaceId"`
	DocumentID  pgtype.UUID        `json:"documentId"`
	Permission  string             `json:"permission"`
	ExpiresAt   pgtype.Timestamptz `json:"expiresAt"`
	RevokedAt   pgtype.Timestamptz `json:"revokedAt"`
	CreatedAt   pgtype.Timestamptz `json:"createdAt"`
	LastUsedAt  pgtype.Timestamptz `json:"lastUsedAt"`
}

func (s Service) Create(ctx context.Context, owner, workspaceID, documentID pgtype.UUID, name, permission string, hours int) (result Credential, token string, err error) {
	name = strings.TrimSpace(name)
	if hours == 0 {
		hours = 24
	}
	if name == "" || utf8.RuneCountInString(name) > 120 || strings.ContainsRune(name, 0) ||
		(permission != "read" && permission != "write") || hours < 1 || hours > 720 {
		return result, "", database.ErrInvalid
	}
	var secret [32]byte
	_, _ = rand.Read(secret[:])
	token = tokenPrefix + base64.RawURLEncoding.EncodeToString(secret[:])
	hash := sha256.Sum256([]byte(token))
	err = database.Transaction(ctx, s.Pool, func(q *queries.Queries) error {
		// Serialize issuance with membership changes even for read-only credentials.
		if _, err := q.LockWorkspaceForWrite(ctx, workspaceID); err != nil {
			return database.NotFound(err)
		}
		w, err := workspace.Check(ctx, q, workspaceID, owner)
		if err != nil {
			return err
		}
		if permission == "write" && !workspace.WriteAllowed(w.Role) {
			return database.ErrForbidden
		}
		if documentID.Valid {
			doc, err := q.ReadDocument(ctx, queries.ReadDocumentParams{ID: documentID, UserID: owner, WorkspaceFilter: workspaceID})
			if err != nil {
				return database.NotFound(err)
			}
			if doc.Document.WorkspaceID != workspaceID {
				return database.ErrNotFound
			}
		}
		row, err := q.CreateAgentCredential(ctx, queries.CreateAgentCredentialParams{
			OwnerUserID: owner, WorkspaceID: workspaceID, DocumentID: documentID, DisplayName: name,
			TokenHash: hash[:], Permission: permission,
			ExpiresAt: pgtype.Timestamptz{Time: time.Now().Add(time.Duration(hours) * time.Hour), Valid: true},
		})
		result = Credential(row)
		return err
	})
	if err != nil {
		return Credential{}, "", err
	}
	return result, token, nil
}

func (s Service) List(ctx context.Context, owner, workspaceID pgtype.UUID) ([]Credential, error) {
	rows, err := queries.New(s.Pool).ListAgentCredentials(ctx, queries.ListAgentCredentialsParams{OwnerUserID: owner, WorkspaceFilter: workspaceID})
	if err != nil {
		return nil, err
	}
	result := make([]Credential, 0, len(rows))
	for _, row := range rows {
		result = append(result, Credential(row))
	}
	return result, nil
}

func (s Service) Revoke(ctx context.Context, owner, id pgtype.UUID) error {
	n, err := queries.New(s.Pool).RevokeAgentCredential(ctx, queries.RevokeAgentCredentialParams{ID: id, OwnerUserID: owner})
	if err == nil && n == 0 {
		return database.ErrNotFound
	}
	return err
}

func (s Service) Authenticate(ctx context.Context, token string) (Credential, error) {
	if len(token) != len(tokenPrefix)+43 || !strings.HasPrefix(token, tokenPrefix) {
		return Credential{}, database.ErrUnauthenticated
	}
	hash := sha256.Sum256([]byte(token))
	q := queries.New(s.Pool)
	row, err := q.LookupAgentToken(ctx, hash[:])
	if errors.Is(err, pgx.ErrNoRows) {
		return Credential{}, database.ErrUnauthenticated
	}
	if err != nil {
		return Credential{}, err
	}
	if _, err := workspace.Check(ctx, q, row.WorkspaceID, row.OwnerUserID); err != nil {
		return Credential{}, err
	}
	if !row.LastUsedAt.Valid || time.Since(row.LastUsedAt.Time) >= time.Minute {
		if err := q.TouchAgentCredential(ctx, row.ID); err != nil {
			return Credential{}, err
		}
	}
	return Credential(row), nil
}

func (c Credential) Authorize(ctx context.Context, q *queries.Queries, workspaceID, documentID pgtype.UUID, write, lock bool) error {
	if c.WorkspaceID != workspaceID || (c.DocumentID.Valid && c.DocumentID != documentID) ||
		(write && c.Permission != "write") {
		return database.ErrForbidden
	}
	params := queries.ReadAgentCredentialParams{ID: c.ID, OwnerUserID: c.OwnerUserID, WorkspaceID: c.WorkspaceID,
		DocumentID: c.DocumentID, Permission: c.Permission}
	var err error
	if lock {
		_, err = q.LockAgentCredential(ctx, queries.LockAgentCredentialParams(params))
	} else {
		_, err = q.ReadAgentCredential(ctx, params)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return database.ErrUnauthenticated
	}
	return err
}
