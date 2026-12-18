-- name: CreateWorkspace :one
INSERT INTO workspaces (name, description, created_by, personal)
VALUES ($1, $2, $3, $4) RETURNING id;

-- name: AddWorkspaceOwner :exec
INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner');

-- name: ListWorkspaces :many
SELECT w.id, w.name, w.description, w.personal, m.role,
    EXISTS (SELECT 1 FROM workspace_members other WHERE other.workspace_id = w.id AND other.user_id <> w.created_by) AS shared
FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id
WHERE m.user_id = $1 AND w.deleted_at IS NULL
ORDER BY w.personal DESC, lower(w.name), w.id;

-- name: GetWorkspace :one
SELECT w.id, w.name, w.description, w.personal, m.role,
    EXISTS (SELECT 1 FROM workspace_members other WHERE other.workspace_id = w.id AND other.user_id <> w.created_by) AS shared
FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id
WHERE w.id = $1 AND m.user_id = $2 AND w.deleted_at IS NULL;

-- name: LockWorkspaceForWrite :one
SELECT id FROM workspaces WHERE id = $1 AND deleted_at IS NULL FOR SHARE;

-- name: LockWorkspaceForAdministration :one
SELECT id FROM workspaces WHERE id = $1 AND deleted_at IS NULL FOR UPDATE;

-- name: UpdateWorkspace :exec
UPDATE workspaces SET name = $2, description = $3, updated_at = now() WHERE id = $1;

-- name: DeleteWorkspace :exec
UPDATE workspaces SET deleted_at = now(), updated_at = now() WHERE id = $1;
