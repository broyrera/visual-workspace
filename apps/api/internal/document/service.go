package document

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/broyrera/visual-workspace/apps/api/internal/database"
	"github.com/broyrera/visual-workspace/apps/api/internal/database/queries"
	"github.com/broyrera/visual-workspace/apps/api/internal/engine"
	"github.com/broyrera/visual-workspace/apps/api/internal/workspace"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Engine interface {
	Call(context.Context, engine.Request) (json.RawMessage, error)
}

type Service struct {
	Pool      *pgxpool.Pool
	Engine    Engine
	Committed func(Commit)
}

type Commit struct {
	DocumentID pgtype.UUID
	ActorID    pgtype.UUID
	Revision   int64
	MutationID string
}

var (
	ErrEngine       = errors.New("document engine unavailable")
	ErrMutationID   = errors.New("mutation ID already used for a different request")
	ErrConfirmation = errors.New("destructive changes require confirmation")
	ErrArchived     = errors.New("restore the archived document before editing")
)

type RevisionConflict struct{ Current string }

func (e *RevisionConflict) Error() string { return "document revision changed" }

type Metadata struct {
	ID        string    `json:"id"`
	Title     string    `json:"title"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}
type Snapshot struct {
	Board    json.RawMessage `json:"board"`
	Metadata Metadata        `json:"metadata"`
}
type Document struct {
	Snapshot
	ID          pgtype.UUID        `json:"id"`
	WorkspaceID pgtype.UUID        `json:"workspaceId"`
	Fingerprint string             `json:"fingerprint"`
	Revision    string             `json:"revision"`
	ArchivedAt  pgtype.Timestamptz `json:"archivedAt"`
	Role        string             `json:"role"`
}
type Summary struct {
	ID         pgtype.UUID        `json:"id"`
	Title      string             `json:"title"`
	Revision   string             `json:"revision"`
	UpdatedAt  pgtype.Timestamptz `json:"updatedAt"`
	ArchivedAt pgtype.Timestamptz `json:"archivedAt"`
}
type Mutation struct {
	ClientMutationID   string          `json:"clientMutationId"`
	ExpectedRevision   string          `json:"expectedRevision"`
	ConfirmDestructive bool            `json:"confirmDestructive,omitempty"`
	Commands           json.RawMessage `json:"commands,omitempty"`
	Patch              json.RawMessage `json:"patch,omitempty"`
	Exchange           json.RawMessage `json:"exchange,omitempty"`
	Title              string          `json:"title,omitempty"`
}
type candidate struct {
	Snapshot
	Fingerprint    string   `json:"fingerprint"`
	RequiresBackup bool     `json:"requiresBackup"`
	IsNoOp         bool     `json:"isNoOp"`
	Warnings       []string `json:"warnings"`
	Diff           struct {
		Destructive []json.RawMessage `json:"destructiveOperations"`
	} `json:"diff"`
}
type MutationResult struct {
	Document Document `json:"document"`
	IsNoOp   bool     `json:"isNoOp"`
	Warnings []string `json:"warnings"`
}

var emptyBoard = json.RawMessage(`{"version":4,"entities":[],"connections":[],"collapsed":[],"openNotes":[]}`)

func present(row queries.Document, role string) Document {
	return Document{Snapshot: Snapshot{
		Board:    row.BoardSnapshot,
		Metadata: Metadata{ID: row.ID.String(), Title: row.Title, CreatedAt: row.CreatedAt.Time.UTC(), UpdatedAt: row.UpdatedAt.Time.UTC()},
	}, ID: row.ID, WorkspaceID: row.WorkspaceID, Fingerprint: row.Fingerprint,
		Revision: strconv.FormatInt(row.Revision, 10), ArchivedAt: row.ArchivedAt, Role: role}
}

func (s Service) List(ctx context.Context, id, actor pgtype.UUID, search string) ([]Summary, error) {
	q := queries.New(s.Pool)
	if _, err := workspace.Check(ctx, q, id, actor); err != nil {
		return nil, err
	}
	if utf8.RuneCountInString(search) > 200 || strings.ContainsRune(search, 0) {
		return nil, database.ErrInvalid
	}
	rows, err := q.ListDocuments(ctx, queries.ListDocumentsParams{WorkspaceID: id, UserID: actor, Search: search})
	if err != nil {
		return nil, err
	}
	result := make([]Summary, 0, len(rows))
	for _, row := range rows {
		result = append(result, Summary{row.ID, row.Title, strconv.FormatInt(row.Revision, 10), row.UpdatedAt, row.ArchivedAt})
	}
	return result, nil
}

func (s Service) Read(ctx context.Context, id, actor pgtype.UUID) (Document, error) {
	row, err := queries.New(s.Pool).ReadDocument(ctx, queries.ReadDocumentParams{ID: id, UserID: actor})
	if err != nil {
		return Document{}, database.NotFound(err)
	}
	return present(row.Document, row.Role), nil
}

func validTitle(title string) bool {
	return strings.TrimSpace(title) != "" && utf8.RuneCountInString(title) <= 200 && !strings.ContainsRune(title, 0)
}

func hostedTime() time.Time                 { return time.Now().UTC().Truncate(time.Microsecond) }
func pgTime(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }

func (s Service) call(ctx context.Context, doc Document, op string, fields map[string]any, out any) error {
	result, err := s.Engine.Call(ctx, engine.Request{Operation: op, DocumentID: doc.ID.String(), BaseRevision: doc.Revision, Fields: fields})
	var domain *engine.DomainError
	if errors.As(err, &domain) {
		return domain
	}
	if err != nil || json.Unmarshal(result, out) != nil {
		return ErrEngine
	}
	return nil
}

func (s Service) validate(ctx context.Context, doc Document) (candidate, error) {
	var validated candidate
	if err := s.call(ctx, doc, "validate_document", map[string]any{"board": doc.Board}, &validated); err != nil {
		return candidate{}, err
	}
	doc.Board = validated.Board
	if err := s.call(ctx, doc, "fingerprint", map[string]any{"snapshot": doc.Snapshot}, &validated); err != nil {
		return candidate{}, err
	}
	validated.Metadata = doc.Metadata
	return validated, nil
}

func (s Service) Create(ctx context.Context, workspaceID, actor pgtype.UUID, title string, exchange json.RawMessage) (Document, error) {
	return s.create(ctx, workspaceID, actor, title, emptyBoard, exchange)
}

func (s Service) Duplicate(ctx context.Context, id, actor pgtype.UUID, title string) (Document, error) {
	doc, err := s.Read(ctx, id, actor)
	if err != nil {
		return Document{}, err
	}
	if title == "" {
		runes := []rune(doc.Metadata.Title)
		title = string(runes[:min(len(runes), 193)]) + " (copy)"
	}
	return s.create(ctx, doc.WorkspaceID, actor, title, doc.Board, nil)
}

func (s Service) create(ctx context.Context, workspaceID, actor pgtype.UUID, title string, board, exchange json.RawMessage) (result Document, err error) {
	q := queries.New(s.Pool)
	access, err := workspace.Check(ctx, q, workspaceID, actor)
	if err != nil {
		return result, err
	}
	if !workspace.WriteAllowed(access.Role) {
		return result, database.ErrForbidden
	}
	now := hostedTime()
	id := database.NewUUID()
	title = strings.TrimSpace(title)
	if title == "" {
		title = "Untitled board"
	}
	if !validTitle(title) {
		return result, database.ErrInvalid
	}
	base := Document{ID: id, WorkspaceID: workspaceID, Revision: "0", Snapshot: Snapshot{
		Board: board, Metadata: Metadata{id.String(), title, now, now},
	}}
	var next candidate
	if exchange != nil {
		if err := s.evaluate(ctx, base, actor, "compile_exchange", map[string]any{"mode": "replace", "exchange": exchange}, "create", now, &next); err != nil {
			return result, err
		}
	} else {
		next, err = s.validate(ctx, base)
		if err != nil {
			return result, err
		}
	}
	if !validTitle(next.Metadata.Title) {
		return result, database.ErrInvalid
	}
	err = database.Transaction(ctx, s.Pool, func(q *queries.Queries) error {
		current, err := workspace.LockWrite(ctx, q, workspaceID, actor)
		if err != nil {
			return err
		}
		row, err := q.InsertDocument(ctx, queries.InsertDocumentParams{
			ID: id, WorkspaceID: workspaceID, Title: next.Metadata.Title, BoardSnapshot: next.Board,
			BoardSchemaVersion: 4, Fingerprint: next.Fingerprint, CreatedBy: actor, CreatedAt: pgTime(now),
		})
		if err != nil {
			return err
		}
		result = present(row, current.Role)
		return nil
	})
	return result, err
}

func (s Service) evaluate(ctx context.Context, doc Document, actor pgtype.UUID, operation string, fields map[string]any, mutationID string, now time.Time, out *candidate) error {
	seed := sha256.Sum256([]byte(doc.ID.String() + ":" + actor.String() + ":" + mutationID))
	fields["snapshot"] = doc.Snapshot
	fields["execution"] = map[string]string{"idSeed": fmt.Sprintf("%x", seed), "timestamp": now.Format(time.RFC3339Nano)}
	return s.call(ctx, doc, operation, fields, out)
}

func mutationOperation(kind string, m Mutation) (string, map[string]any, error) {
	invalid := func() (string, map[string]any, error) { return "", nil, database.ErrInvalid }
	switch kind {
	case "mutations":
		if m.Exchange != nil || m.Title != "" || (m.Commands == nil) == (m.Patch == nil) {
			return invalid()
		}
		if m.Patch != nil {
			return "evaluate_patch", map[string]any{"patch": m.Patch}, nil
		}
		var commands []struct {
			Type string `json:"type"`
		}
		if json.Unmarshal(m.Commands, &commands) != nil || commands == nil {
			return invalid()
		}
		for _, command := range commands {
			if command.Type == "replaceDocument" {
				return invalid()
			}
		}
		return "evaluate_commands", map[string]any{"commands": m.Commands}, nil
	case "rename":
		if m.Commands != nil || m.Patch != nil || m.Exchange != nil || !validTitle(m.Title) {
			return invalid()
		}
		return "evaluate_commands", map[string]any{"commands": []map[string]string{{"type": "renameDocument", "title": strings.TrimSpace(m.Title)}}}, nil
	case "import":
		if m.Exchange == nil || m.Commands != nil || m.Patch != nil || m.Title != "" {
			return invalid()
		}
		return "compile_exchange", map[string]any{"mode": "replace", "exchange": m.Exchange}, nil
	case "archive", "restore":
		if m.Commands != nil || m.Patch != nil || m.Exchange != nil || m.Title != "" {
			return invalid()
		}
		return "", nil, nil
	default:
		return invalid()
	}
}

func loadReceipt(ctx context.Context, q *queries.Queries, key queries.FindMutationParams, digest []byte, role string) (json.RawMessage, error) {
	row, err := q.FindMutation(ctx, key)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if !bytes.Equal(row.RequestDigest, digest) {
		return nil, ErrMutationID
	}
	var result MutationResult
	if err := json.Unmarshal(row.Result, &result); err != nil {
		return nil, err
	}
	result.Document.Role = role
	return json.Marshal(result)
}

func (s Service) Mutate(ctx context.Context, id, actor pgtype.UUID, kind string, m Mutation) (result json.RawMessage, err error) {
	baseRevision, err := strconv.ParseInt(m.ExpectedRevision, 10, 64)
	if err != nil || baseRevision < 0 || strconv.FormatInt(baseRevision, 10) != m.ExpectedRevision ||
		len(m.ClientMutationID) == 0 || len(m.ClientMutationID) > 128 || strings.ContainsRune(m.ClientMutationID, 0) {
		return nil, database.ErrInvalid
	}
	operation, fields, err := mutationOperation(kind, m)
	if err != nil {
		return nil, err
	}
	base, err := s.Read(ctx, id, actor)
	if err != nil {
		return nil, err
	}
	if !workspace.WriteAllowed(base.Role) {
		return nil, database.ErrForbidden
	}
	request, err := json.Marshal(m)
	if err != nil {
		return nil, database.ErrInvalid
	}
	digest := sha256.Sum256(append([]byte(kind+":"), request...))
	key := queries.FindMutationParams{DocumentID: id, ActorID: actor, ClientMutationID: m.ClientMutationID}
	q := queries.New(s.Pool)
	if saved, err := loadReceipt(ctx, q, key, digest[:], base.Role); saved != nil || err != nil {
		return saved, err
	}
	if base.Revision != m.ExpectedRevision {
		return nil, &RevisionConflict{base.Revision}
	}
	if base.ArchivedAt.Valid && kind != "archive" && kind != "restore" {
		return nil, ErrArchived
	}

	now := hostedTime()
	archived := base.ArchivedAt
	next := candidate{Snapshot: base.Snapshot, Fingerprint: base.Fingerprint, IsNoOp: true}
	switch kind {
	case "archive":
		if !archived.Valid {
			next, err = s.validate(ctx, base)
			if err != nil {
				return nil, err
			}
			archived = pgTime(now)
		}
	case "restore":
		if archived.Valid {
			next, err = s.validate(ctx, base)
			if err != nil {
				return nil, err
			}
			archived = pgtype.Timestamptz{}
		}
	default:
		if err := s.evaluate(ctx, base, actor, operation, fields, m.ClientMutationID, now, &next); err != nil {
			return nil, err
		}
		// Replacement evaluation includes its new timestamp. Equal content and title still constitute a server no-op.
		if kind == "import" && next.Fingerprint == base.Fingerprint && next.Metadata.Title == base.Metadata.Title {
			next.IsNoOp = true
		}
	}
	if !validTitle(next.Metadata.Title) {
		return nil, database.ErrInvalid
	}
	destructive := len(next.Diff.Destructive) > 0
	if !next.IsNoOp && destructive && !m.ConfirmDestructive {
		return nil, ErrConfirmation
	}

	var committedRevision int64
	err = database.Transaction(ctx, s.Pool, func(q *queries.Queries) error {
		access, err := workspace.LockWrite(ctx, q, base.WorkspaceID, actor)
		if err != nil {
			return err
		}
		row, err := q.LockDocument(ctx, id)
		if err != nil {
			return database.NotFound(err)
		}
		if result, err = loadReceipt(ctx, q, key, digest[:], access.Role); result != nil || err != nil {
			return err
		}
		if row.Revision != baseRevision {
			return &RevisionConflict{strconv.FormatInt(row.Revision, 10)}
		}
		if !next.IsNoOp {
			if next.RequiresBackup || destructive || kind == "archive" {
				metadata, err := json.Marshal(base.Metadata)
				if err != nil {
					return err
				}
				if err := q.InsertRecovery(ctx, queries.InsertRecoveryParams{
					DocumentID: id, Revision: row.Revision, BoardSnapshot: row.BoardSnapshot, Metadata: metadata, Reason: kind, CreatedBy: actor,
				}); err != nil {
					return err
				}
			}
			row, err = q.CommitDocument(ctx, queries.CommitDocumentParams{
				ID: id, Revision: row.Revision, Title: next.Metadata.Title, BoardSnapshot: next.Board,
				BoardSchemaVersion: 4, Fingerprint: next.Fingerprint, ArchivedAt: archived, UpdatedBy: actor, UpdatedAt: pgTime(now),
			})
			if err != nil {
				return err
			}
		}
		if !next.IsNoOp {
			committedRevision = row.Revision
		}
		result, err = json.Marshal(MutationResult{Document: present(row, access.Role), IsNoOp: next.IsNoOp, Warnings: next.Warnings})
		if err != nil {
			return err
		}
		return q.InsertMutation(ctx, queries.InsertMutationParams{
			DocumentID: id, ActorID: actor, ClientMutationID: m.ClientMutationID, RequestDigest: digest[:],
			BaseRevision: baseRevision, CommittedRevision: row.Revision, Result: result,
		})
	})
	if err == nil && committedRevision > 0 && s.Committed != nil {
		s.Committed(Commit{DocumentID: id, ActorID: actor, Revision: committedRevision, MutationID: m.ClientMutationID})
	}
	return result, err
}

func (s Service) Export(ctx context.Context, id, actor pgtype.UUID, asContext bool) (any, error) {
	doc, err := s.Read(ctx, id, actor)
	if err != nil {
		return nil, err
	}
	if asContext {
		var result json.RawMessage
		err := s.call(ctx, doc, "export_context", map[string]any{"snapshot": doc.Snapshot, "scope": "board", "includeNotes": true, "includeGeometry": true}, &result)
		return result, err
	}
	return map[string]any{
		"format": "visual-workspace-document", "version": 1, "metadata": doc.Metadata, "fingerprint": doc.Fingerprint,
		"exportedAt": hostedTime(), "document": doc.Board, "viewport": map[string]int{"x": 0, "y": 0, "zoom": 1},
	}, nil
}
