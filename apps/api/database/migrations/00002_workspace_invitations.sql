-- +goose Up
CREATE TABLE workspace_invitations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL REFERENCES workspaces(id),
    token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    role text NOT NULL CHECK (role IN ('editor', 'viewer')),
    email text NOT NULL DEFAULT '' CHECK (email = lower(email) AND char_length(email) <= 254),
    created_by uuid NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
    revoked_at timestamptz,
    accepted_at timestamptz,
    accepted_by uuid REFERENCES users(id),
    CHECK ((accepted_at IS NULL) = (accepted_by IS NULL)),
    CHECK (revoked_at IS NULL OR accepted_at IS NULL)
);
CREATE INDEX workspace_invitations_pending ON workspace_invitations(workspace_id, created_at DESC)
    WHERE revoked_at IS NULL AND accepted_at IS NULL;

-- +goose Down
DROP TABLE workspace_invitations;
