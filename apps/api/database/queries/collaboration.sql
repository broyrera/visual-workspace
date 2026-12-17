-- name: CollaborationAccess :one
SELECT d.workspace_id, d.revision, d.archived_at, m.role,
    EXISTS (SELECT 1 FROM workspace_members other WHERE other.workspace_id = w.id AND other.user_id <> w.created_by) AS shared
FROM documents d
JOIN workspaces w ON w.id = d.workspace_id
JOIN workspace_members m ON m.workspace_id = d.workspace_id
JOIN sessions s ON s.user_id = m.user_id
WHERE d.id = sqlc.arg(document_id) AND s.id = sqlc.arg(session_id) AND s.revoked_at IS NULL AND s.expires_at > now() AND w.deleted_at IS NULL;
