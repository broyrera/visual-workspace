-- name: CreateAgentCredential :one
INSERT INTO agent_credentials (owner_user_id, display_name, token_hash, workspace_id, document_id, permission, expires_at)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING id, owner_user_id, display_name, workspace_id, document_id, permission, expires_at, revoked_at, created_at, last_used_at;

-- name: ListAgentCredentials :many
SELECT id, owner_user_id, display_name, workspace_id, document_id, permission, expires_at, revoked_at, created_at, last_used_at
FROM agent_credentials WHERE owner_user_id = $1
AND (sqlc.narg(workspace_filter)::uuid IS NULL OR workspace_id = sqlc.narg(workspace_filter)::uuid)
ORDER BY created_at DESC, id;

-- name: LookupAgentToken :one
SELECT id, owner_user_id, display_name, workspace_id, document_id, permission, expires_at, revoked_at, created_at, last_used_at
FROM agent_credentials WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > clock_timestamp();

-- name: ReadAgentCredential :one
SELECT id FROM agent_credentials
WHERE id = $1 AND owner_user_id = $2 AND workspace_id = $3
AND document_id IS NOT DISTINCT FROM sqlc.narg(document_id)::uuid AND permission = $4
AND revoked_at IS NULL AND expires_at > clock_timestamp();

-- name: LockAgentCredential :one
SELECT id FROM agent_credentials
WHERE id = $1 AND owner_user_id = $2 AND workspace_id = $3
AND document_id IS NOT DISTINCT FROM sqlc.narg(document_id)::uuid AND permission = $4
AND revoked_at IS NULL AND expires_at > clock_timestamp() FOR SHARE;

-- name: RevokeAgentCredential :execrows
UPDATE agent_credentials SET revoked_at = COALESCE(revoked_at, now())
WHERE id = $1 AND owner_user_id = $2;

-- name: TouchAgentCredential :exec
UPDATE agent_credentials SET last_used_at = now()
WHERE id = $1 AND revoked_at IS NULL AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute');
