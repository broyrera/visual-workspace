-- +goose Up
CREATE TABLE agent_credentials (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id uuid NOT NULL REFERENCES users(id),
    display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 120),
    token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    workspace_id uuid NOT NULL REFERENCES workspaces(id),
    document_id uuid REFERENCES documents(id),
    permission text NOT NULL CHECK (permission IN ('read', 'write')),
    expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
    revoked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_used_at timestamptz
);
CREATE INDEX agent_credentials_owner_workspace ON agent_credentials(owner_user_id, workspace_id, created_at DESC);

ALTER TABLE document_mutations
    ADD COLUMN agent_credential_id uuid REFERENCES agent_credentials(id),
    DROP CONSTRAINT document_mutations_document_id_actor_id_client_mutation_id_key;
CREATE UNIQUE INDEX document_mutations_human_identity
    ON document_mutations(document_id, actor_id, client_mutation_id) WHERE agent_credential_id IS NULL;
CREATE UNIQUE INDEX document_mutations_agent_identity
    ON document_mutations(document_id, agent_credential_id, client_mutation_id) WHERE agent_credential_id IS NOT NULL;

ALTER TABLE document_recovery ADD COLUMN agent_credential_id uuid REFERENCES agent_credentials(id);

-- +goose Down
-- A downgrade fails atomically if a browser and an agent reused the same mutation ID.
ALTER TABLE document_mutations ADD UNIQUE (document_id, actor_id, client_mutation_id);
DROP INDEX document_mutations_human_identity, document_mutations_agent_identity;
ALTER TABLE document_recovery DROP COLUMN agent_credential_id;
ALTER TABLE document_mutations DROP COLUMN agent_credential_id;
DROP TABLE agent_credentials;
