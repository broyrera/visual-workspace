-- name: ListMembers :many
SELECT u.id, u.display_name, m.role
FROM workspace_members m JOIN users u ON u.id = m.user_id
JOIN workspaces w ON w.id = m.workspace_id
JOIN workspace_members actor ON actor.workspace_id = m.workspace_id
WHERE m.workspace_id = $1 AND actor.user_id = $2 AND w.deleted_at IS NULL
ORDER BY (m.role = 'owner') DESC, lower(u.display_name), u.id;

-- name: AddWorkspaceMember :execrows
INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)
ON CONFLICT (workspace_id, user_id) DO NOTHING;

-- name: UpdateMemberRole :execrows
UPDATE workspace_members SET role = $3 WHERE workspace_id = $1 AND user_id = $2 AND role <> 'owner';

-- name: RemoveMember :execrows
DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 AND role <> 'owner';

-- name: CreateInvitation :one
INSERT INTO workspace_invitations (workspace_id, token_hash, role, email, created_by, expires_at)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING id, role, email, expires_at;

-- name: ListInvitations :many
SELECT i.id, i.role, i.email, i.expires_at
FROM workspace_invitations i
JOIN workspaces w ON w.id = i.workspace_id
JOIN workspace_members m ON m.workspace_id = i.workspace_id
WHERE i.workspace_id = $1 AND m.user_id = $2 AND m.role = 'owner' AND w.deleted_at IS NULL
AND i.revoked_at IS NULL AND i.accepted_at IS NULL AND i.expires_at > now()
ORDER BY i.created_at DESC, i.id;

-- name: FindInvitationWorkspace :one
SELECT workspace_id FROM workspace_invitations WHERE token_hash = $1;

-- name: LockInvitation :one
SELECT id, role, email, revoked_at, accepted_by, expires_at > clock_timestamp() AS valid
FROM workspace_invitations WHERE token_hash = $1 FOR UPDATE;

-- name: RevokeInvitation :execrows
UPDATE workspace_invitations SET revoked_at = now()
WHERE workspace_id = $1 AND id = $2 AND accepted_at IS NULL AND revoked_at IS NULL;

-- name: AcceptInvitation :exec
UPDATE workspace_invitations SET accepted_at = now(), accepted_by = $2 WHERE id = $1;
