# Phase 6.4 — Hosted collaboration and sharing

Start from the repository root with Docker Compose.

```sh
cp -n .env.example .env
docker compose up --build --wait
curl -fsS http://127.0.0.1:8080/readyz
```

Open [Hosted Workspaces](http://127.0.0.1:8080/hosted). Create a workspace and a document. Select **Share** in the workspace library or document toolbar to create an editor or viewer invitation. Set an email restriction if the link is meant for a specific account. Copy the link when it appears and send it to the recipient. They can register or sign in before accepting. Use a second browser profile or private window to test with another user.

Goose adds the invitation table when the API starts. Existing workspace memberships and documents remain available. For Vite and PostgreSQL setup, see [Phase 6.3](PHASE-6.3.md). The Vite proxy forwards WebSocket upgrades at `/api/v1/collaboration`.

## Invitations and members

Sharing applies to every document in a workspace. Personal workspaces are private and keep their owner. Owners can invite, change editor/viewer roles, remove members, and revoke invitations. Editors and viewers can leave a non-Personal workspace. The sole owner is protected from removal, demotion, and leaving.

Each invitation is single-use and expires after its configured lifetime. The database stores only its token hash. The full link is available after creation, and the pending list shows its role, restriction, and expiration. The token stays in the URL fragment until acceptance sends it in an authenticated request body. Existing members keep their role if they open another invitation. Acceptance and member changes use the workspace administrative lock, so they serialize with the permission check in document commits.

## Live documents

The API authenticates the WebSocket with the existing session cookie and checks the configured browser origin. Each connection subscribes to one authorized document and has a distinct connection ID. The Go hub keeps a bounded outbound queue and checks authorization on subscribe, on committed notifications, after member changes, and periodically. Logout closes sockets for the revoked session. Removed members and users of deleted workspaces lose their document subscription. Role and archive changes update open editors.

The protocol uses JSON text messages with `version: 1`. Clients send `subscribe`, `unsubscribe`, `presence.update`, and `ping`. The server sends `subscribed`, `document.committed`, `presence.snapshot`, `presence.updated`, `presence.removed`, `access.revoked`, `resync.required`, `error`, and `pong`. Revisions are decimal strings. The pinned WebSocket implementation is [coder/websocket v1.8.15 (ISC)](https://pkg.go.dev/github.com/coder/websocket@v1.8.15).

PostgreSQL commits through the existing REST mutation service. The hub emits a revision signal after a successful commit that changes a document. A signal identifies the document, committed revision, actor, and client mutation ID. No-ops, failed writes, and replayed receipts leave the revision and event stream unchanged. Reconnection reads the latest authorized snapshot. Incoming revisions wait for a safe interaction boundary, and the editor keeps pending commands and recoverable drafts in IndexedDB.

Collaborator names, cursors, selection, and editing indicators are ephemeral. Cursor updates are coalesced in the client and throttled on the server. The hub clears stale cursor and selection state and removes presence when a connection leaves. Separate sessions for the same user appear as separate connections.

Revision checks apply to the entire document. Simultaneous edits to different objects can conflict. A conflict retains the local draft, which can be downloaded and imported as a separate document. If access ends, the affected account can still download its local drafts from the direct document URL. Hosted undo and live text merging are deferred. The hub runs in one process. Agent collaboration through Remote MCP is documented in [Phase 7.6](PHASE-7.6.md).

## Focused acceptance checks

With a test PostgreSQL database whose account can create schemas:

```sh
cd apps/api
VISUAL_WORKSPACE_TEST_DATABASE_URL='postgres://USER:PASSWORD@127.0.0.1:5434/DB?sslmode=disable' go test -race -count=1 ./...
```

With the hosted application running, run from the repository root:

```sh
npm ci
npm run typecheck
npm run lint
npm run build
npx playwright install chromium
PLAYWRIGHT_HOSTED_URL=http://127.0.0.1:8080 npm run test:browser -- tests/collaboration.spec.ts tests/hosted.spec.ts
```

The focused Go tests exercise invitation constraints, transactional permission changes, session revocation, socket origin checks, and commit notifications. The collaboration browser test exercises two independent accounts, reciprocal edits, world-space presence, conflict recovery, reconnect, promotion and demotion, member removal, and the local board.
