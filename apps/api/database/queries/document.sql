-- name: ListDocuments :many
SELECT d.id, d.title, d.revision, d.updated_at, d.archived_at
FROM documents d JOIN workspaces w ON w.id = d.workspace_id
JOIN workspace_members m ON m.workspace_id = w.id
WHERE d.workspace_id = $1 AND m.user_id = $2 AND w.deleted_at IS NULL
AND (sqlc.arg(search)::text = '' OR strpos(lower(d.title), lower(sqlc.arg(search)::text)) > 0)
ORDER BY d.updated_at DESC, d.id;

-- name: ReadDocument :one
SELECT sqlc.embed(d), m.role FROM documents d
JOIN workspaces w ON w.id = d.workspace_id
JOIN workspace_members m ON m.workspace_id = w.id
WHERE d.id = $1 AND m.user_id = $2 AND w.deleted_at IS NULL
AND (sqlc.narg(workspace_filter)::uuid IS NULL OR d.workspace_id = sqlc.narg(workspace_filter)::uuid);

-- name: LockDocument :one
SELECT * FROM documents WHERE id = $1 FOR UPDATE;

-- name: InsertDocument :one
INSERT INTO documents
    (id, workspace_id, title, board_snapshot, board_schema_version, fingerprint, created_by, updated_by, created_at, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8, $8)
RETURNING *;

-- name: CommitDocument :one
UPDATE documents SET title = $3, board_snapshot = $4, board_schema_version = $5, fingerprint = $6,
    revision = revision + 1, archived_at = $7, updated_by = $8, updated_at = $9
WHERE id = $1 AND revision = $2
RETURNING *;

-- name: FindMutation :one
SELECT request_digest, result FROM document_mutations
WHERE document_id = $1 AND actor_id = $2 AND client_mutation_id = $3
AND agent_credential_id IS NOT DISTINCT FROM sqlc.narg(agent_credential_id)::uuid;

-- name: InsertMutation :exec
INSERT INTO document_mutations
    (document_id, actor_id, client_mutation_id, request_digest, base_revision, committed_revision, result, agent_credential_id)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8);

-- name: InsertRecovery :exec
INSERT INTO document_recovery (document_id, revision, board_snapshot, metadata, reason, created_by, agent_credential_id)
VALUES ($1, $2, $3, $4, $5, $6, $7);


-- name: LockAgentCreate :exec
SELECT pg_advisory_xact_lock(hashtextextended(sqlc.arg(document_id)::text, 760));
