-- name: CreateUser :one
INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, $3) RETURNING id;

-- name: FindCredentials :one
SELECT id, password_hash FROM users WHERE email = $1;

-- name: CreateSession :exec
INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, $3);

-- name: Authenticate :one
SELECT u.id, u.email, u.display_name, s.id AS session_id
FROM sessions s JOIN users u ON u.id = s.user_id
WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now();

-- name: RevokeSession :one
UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL RETURNING id;

-- name: SessionActive :one
SELECT EXISTS (SELECT 1 FROM sessions WHERE id = $1 AND revoked_at IS NULL AND expires_at > now());
