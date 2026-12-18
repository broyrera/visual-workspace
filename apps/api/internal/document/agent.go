package document

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"strconv"
	"strings"

	"github.com/broyrera/visual-workspace/apps/api/internal/agent"
	"github.com/broyrera/visual-workspace/apps/api/internal/database"
	"github.com/broyrera/visual-workspace/apps/api/internal/database/queries"
	"github.com/jackc/pgx/v5/pgtype"
)

func agentDocumentID(workspaceID, credentialID pgtype.UUID, mutationID string) pgtype.UUID {
	hash := sha256.Sum256([]byte("agent-document:" + workspaceID.String() + ":" + credentialID.String() + ":" + mutationID))
	id := pgtype.UUID{Valid: true}
	copy(id.Bytes[:], hash[:16])
	id.Bytes[6] = id.Bytes[6]&0x0f | 0x80 // Application-defined UUID v8.
	id.Bytes[8] = id.Bytes[8]&0x3f | 0x80
	return id
}

func validMutationID(id string) bool {
	return id != "" && len(id) <= 128 && !strings.ContainsRune(id, 0)
}

func parseRevision(value string) (int64, error) {
	n, err := strconv.ParseInt(value, 10, 64)
	if err != nil || n < 0 || strconv.FormatInt(n, 10) != value {
		return 0, database.ErrInvalid
	}
	return n, nil
}

func creationReceipt(ctx context.Context, q *queries.Queries, key queries.FindMutationParams, digest []byte, role string) (Document, bool, error) {
	prior, err := loadReceipt(ctx, q, key, digest, role)
	if err != nil || prior == nil {
		return Document{}, false, err
	}
	var result MutationResult
	err = json.Unmarshal(prior, &result)
	return result.Document, true, err
}

func (s Service) CreateAsAgent(ctx context.Context, credential agent.Credential, workspaceID pgtype.UUID, title, mutationID string, exchange json.RawMessage) (Document, error) {
	if !validMutationID(mutationID) {
		return Document{}, database.ErrInvalid
	}
	return s.create(ctx, workspaceID, credential.OwnerUserID, title, emptyBoard, exchange, &credential, mutationID)
}

func (s Service) ReadAsAgent(ctx context.Context, credential agent.Credential, id pgtype.UUID) (Document, error) {
	if err := credential.Authorize(ctx, queries.New(s.Pool), credential.WorkspaceID, id, false, false); err != nil {
		return Document{}, err
	}
	return s.read(ctx, id, credential.OwnerUserID, credential.WorkspaceID)
}

func (s Service) MutateAsAgent(ctx context.Context, credential agent.Credential, id pgtype.UUID, kind string, m Mutation) (json.RawMessage, error) {
	return s.mutate(ctx, id, credential.OwnerUserID, kind, m, &credential)
}

func needsConfirmation(next candidate) (bool, error) {
	if next.IsNoOp {
		return false, nil
	}
	var diff struct {
		Destructive []json.RawMessage `json:"destructiveOperations"`
	}
	if next.Diff != nil && json.Unmarshal(next.Diff, &diff) != nil {
		return false, ErrEngine
	}
	return len(diff.Destructive) > 0, nil
}

type Preview struct {
	Revision             string          `json:"revision"`
	Fingerprint          string          `json:"fingerprint"`
	CandidateFingerprint string          `json:"candidateFingerprint"`
	Diff                 json.RawMessage `json:"diff"`
	AffectedIDs          []string        `json:"affectedIds"`
	CreatedIDs           []string        `json:"createdIds"`
	Warnings             []string        `json:"warnings"`
	IsNoOp               bool            `json:"isNoOp"`
	RequiresConfirmation bool            `json:"requiresConfirmation"`
}

func (s Service) PreviewPatch(ctx context.Context, credential agent.Credential, id pgtype.UUID, revision, mutationID string, patch json.RawMessage) (Preview, error) {
	if _, err := parseRevision(revision); err != nil || !validMutationID(mutationID) {
		return Preview{}, database.ErrInvalid
	}
	base, err := s.ReadAsAgent(ctx, credential, id)
	if err != nil {
		return Preview{}, err
	}
	if base.Revision != revision {
		return Preview{}, &RevisionConflict{base.Revision}
	}
	if base.ArchivedAt.Valid {
		return Preview{}, ErrArchived
	}
	var next candidate
	if err := s.evaluate(ctx, base, credential.ID, "evaluate_patch", map[string]any{"patch": patch}, mutationID, hostedTime(), &next); err != nil {
		return Preview{}, err
	}
	current, err := s.ReadAsAgent(ctx, credential, id)
	if err != nil {
		return Preview{}, err
	}
	if current.Revision != base.Revision {
		return Preview{}, &RevisionConflict{current.Revision}
	}
	confirm, err := needsConfirmation(next)
	return Preview{
		Revision: base.Revision, Fingerprint: base.Fingerprint, CandidateFingerprint: next.Fingerprint,
		Diff: next.Diff, AffectedIDs: next.AffectedIDs, CreatedIDs: next.CreatedIDs, Warnings: next.Warnings,
		IsNoOp: next.IsNoOp, RequiresConfirmation: confirm,
	}, err
}

func (s Service) ReadWithEngine(ctx context.Context, credential agent.Credential, id pgtype.UUID, operation string, fields map[string]any) (Document, json.RawMessage, error) {
	doc, err := s.ReadAsAgent(ctx, credential, id)
	if err != nil {
		return Document{}, nil, err
	}
	fields["snapshot"] = doc.Snapshot
	var result json.RawMessage
	if err := s.call(ctx, doc, operation, fields, &result); err != nil {
		return Document{}, nil, err
	}
	if _, err := s.ReadAsAgent(ctx, credential, id); err != nil {
		return Document{}, nil, err
	}
	return doc, result, nil
}

func (s Service) layoutCommands(ctx context.Context, doc Document, layout any) (any, error) {
	var result struct {
		Commands json.RawMessage `json:"commands"`
		Moves    json.RawMessage `json:"moves"`
	}
	err := s.call(ctx, doc, "layout", map[string]any{"snapshot": doc.Snapshot, "layout": layout}, &result)
	if err != nil {
		return nil, err
	}
	if result.Commands != nil {
		return result.Commands, nil
	}
	var moves []json.RawMessage
	if result.Moves == nil || json.Unmarshal(result.Moves, &moves) != nil || moves == nil {
		return nil, ErrEngine
	}
	if len(moves) == 0 {
		return []json.RawMessage{}, nil
	}
	return []map[string]any{{"type": "applyLayoutPositions", "positions": result.Moves}}, nil
}
