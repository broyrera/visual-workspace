# Phase 6.3 — Hosted Workspace MVP

## Start the hosted application

Run from the repository root with Docker Compose. The example credentials are for loopback development. Set a PostgreSQL password in `.env` before initializing the volume. Use URL-safe characters in the Compose password because Compose interpolates it into the connection URL.

```sh
cp -n .env.example .env
docker compose up --build --wait
curl -fsS http://127.0.0.1:8080/readyz
```

Open [the workspace dashboard](http://127.0.0.1:8080/hosted) to register, create workspaces and documents, and open the editor. Each registration creates a Personal workspace. The root URL opens the local board. Copy that board into the selected workspace using **Import local board** on the same browser origin. For a board saved under another Vite host or port, export full JSON on that origin and import the file from the hosted library.

Go applies the embedded Goose migrations at launch using a PostgreSQL advisory lock. Readiness checks the required PostgreSQL tables and the worker handshake. The `workspace-postgres` named volume survives `docker compose down`.

### Vite development

Use Node.js 24 and Go 1.25 or newer on the current branch. The API reads environment variables from the process. Vite proxies `/api` to `http://127.0.0.1:8080` unless `VISUAL_WORKSPACE_PROXY_TARGET` is configured.

```sh
cp -n .env.example .env
docker compose up -d postgres
npm ci
set -a
. ./.env
set +a
npm run api
```

In a second terminal, run `npm run dev -- --host 127.0.0.1`. Open [the Vite dashboard](http://127.0.0.1:5173/hosted). If you changed the database credentials or published port, update the host development connection URL to match. For an HTTPS deployment configure the exact browser origin through `VISUAL_WORKSPACE_ORIGIN` and leave `VISUAL_WORKSPACE_DEV` unset. The Compose configuration is for loopback evaluation.

### PostgreSQL backup and restore

Back up the initialized database, including users, membership, sessions, receipts, and recovery snapshots.

```sh
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > visual-workspace.dump
```

Restore into a separate empty database and verify it before changing the API connection URL. The dump contains account and document data, so keep the file private.

```sh
docker compose exec -T postgres sh -c 'createdb -U "$POSTGRES_USER" visual_workspace_restore'
docker compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d visual_workspace_restore --exit-on-error' < visual-workspace.dump
```

## Hosted persistence

The API uses Chi, pgx, sqlc-generated PostgreSQL bindings, and Goose. Generate bindings with sqlc 1.30.0 by running `sqlc generate` in `apps/api`. The pgx, sqlc, and Goose licenses are MIT. The Go cryptography package uses a BSD-style license.

Sessions expire after seven days. The server stores password hashes and session-token hashes. Mutating browser requests require the configured origin. Authentication throttles by immediate peer address and caps concurrent password work. Owners manage their workspaces, editors write documents, and viewers read and export. Membership administration must acquire an exclusive workspace lock before changing roles. Workspace deletion requires the name as confirmation, preserves data behind a deletion marker, and is available for non-Personal workspaces.

Go loads the authorized PostgreSQL snapshot, checks the expected revision and prior receipt, and evaluates through the supervised Node worker. It then starts a short transaction to recheck membership, lock the document, apply the compare-and-set update, and write the receipt and any required recovery copy. Revisions are decimal strings. Destructive canvas changes and replacement imports require confirmation tied to the expected revision. Repeating the same mutation ID and request as the same actor returns the original result. Validated no-ops keep the revision. The workspace service serializes deletion and membership changes with document commits. [PostgreSQL transaction isolation](https://www.postgresql.org/docs/current/transaction-iso.html)

API responses use a `data` envelope on success and an `error` object with `code`, `message`, and optional `details` on failure. Write callers send a new `clientMutationId` and the last acknowledged `expectedRevision` for each operation. The mutation endpoint accepts `commands` or a `patch`. Replacement uses the document import endpoint and accepts compact exchange, complete exports, or legacy snapshots. The full export endpoint returns the authoritative snapshot in the complete Visual Workspace format. Add `?format=context` for engine-generated board context.

The hosted editor submits operations and reconciles against acknowledgements. It keeps acknowledged snapshots and recoverable drafts in a separate IndexedDB database scoped by account, workspace, and document. A revision conflict pauses the queue. **Recover drafts** downloads a complete draft that can be imported as a separate document. An open editor can save a draft while offline and retry the same request on reconnect. Reopening the hosted application requires authentication. Hosted viewports are session-local.

Hosted undo is deferred. See [Phase 7.6](PHASE-7.6.md) for hosted MCP. Invitations and live collaboration are documented in [Phase 6.4](PHASE-6.4.md). The local editor keeps its IndexedDB persistence, undo, and MCP connection.

## Acceptance checks

Use a PostgreSQL test database whose user can create schemas. The test creates and drops its own randomly named schema.

```sh
cd apps/api
VISUAL_WORKSPACE_TEST_DATABASE_URL='postgres://USER:PASSWORD@127.0.0.1:5434/DB?sslmode=disable' go test -count=1 ./...
```

With the hosted application running, run the focused browser checks from the repository root.

```sh
PLAYWRIGHT_HOSTED_URL=http://127.0.0.1:8080 npm run test:browser -- tests/hosted.spec.ts
```

The PostgreSQL suite covers session revocation and expiry, cross-user access, viewer permissions, stale and repeated requests, competing writers, membership revocation during evaluation, worker unavailability, and atomic rollback after backup or receipt failure. The browser suite exercises registration, library operations, canvas persistence after sign-in, local-board import, and recovery after an offline edit conflicts.
