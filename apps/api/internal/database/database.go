package database

import (
	"context"
	"crypto/rand"
	"errors"

	"github.com/broyrera/visual-workspace/apps/api/internal/database/queries"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrNotFound        = errors.New("resource not found")
	ErrForbidden       = errors.New("insufficient workspace permission")
	ErrUnauthenticated = errors.New("authentication required")
	ErrInvalid         = errors.New("invalid request")
	ErrConflict        = errors.New("resource conflict")
)

func UUID(value string) (pgtype.UUID, error) {
	var id pgtype.UUID
	if id.Scan(value) != nil || id.String() != value {
		return id, ErrNotFound
	}
	return id, nil
}

func NewUUID() pgtype.UUID {
	id := pgtype.UUID{Valid: true}
	_, _ = rand.Read(id.Bytes[:])
	id.Bytes[6] = id.Bytes[6]&0x0f | 0x40
	id.Bytes[8] = id.Bytes[8]&0x3f | 0x80
	return id
}

func NotFound(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

func Transaction(ctx context.Context, pool *pgxpool.Pool, fn func(*queries.Queries) error) error {
	return pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error { return fn(queries.New(tx)) })
}

func Ready(ctx context.Context, pool *pgxpool.Pool) bool {
	var ready bool
	err := pool.QueryRow(ctx, `SELECT
        to_regclass('users') IS NOT NULL AND to_regclass('sessions') IS NOT NULL AND
        to_regclass('workspaces') IS NOT NULL AND to_regclass('workspace_members') IS NOT NULL AND
        to_regclass('documents') IS NOT NULL AND to_regclass('document_mutations') IS NOT NULL AND
        to_regclass('document_recovery') IS NOT NULL AND to_regclass('workspace_invitations') IS NOT NULL AND to_regclass('agent_credentials') IS NOT NULL`).Scan(&ready)
	return err == nil && ready
}
