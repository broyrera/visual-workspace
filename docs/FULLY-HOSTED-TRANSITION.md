# Fully Hosted Transition Strategy

## Decision and target

Visual Workspace will use hosted documents exclusively. PostgreSQL is the durable source of truth for accounts, workspaces, documents, revisions, and agent credentials. The Go API serves the web app, `/api/v1`, collaboration WebSockets, and Streamable HTTP `/mcp` from one origin. The supervised document-engine worker validates mutations and renders images. A self-hosted installation on a laptop or VPS is still a hosted installation; a tunnel changes how clients reach it, not where document data lives.

There will be no offline editing mode, IndexedDB snapshot cache, or IndexedDB draft queue. An open tab may keep the current document and pending mutation in memory. It must clearly show when a change has not reached PostgreSQL and must not claim it is saved. Browser reload or tab closure can lose an unacknowledged change. Server-side recovery records and database backups remain necessary for committed data.

The existing local board and local MCP companion are migration inputs, not supported product modes after cutover. No migration may delete or overwrite the original browser data on failure.

## Baseline before implementation

- The Go router already serves built web assets and mounts `/api/v1` and `/mcp` on one origin (`apps/api/internal/http/router.go`). Production Compose currently places Caddy in front of that origin.
- The hosted MCP handler already exposes `get_canvas_render`, and the worker implements `render_canvas` using `renderBoardSvg` and `@resvg/resvg-js` (`apps/api/internal/remotemcp/tools.go`, `apps/engine-worker/src/handlers.ts`). The older Phase 7.6 guide and README still describe hosted PNG rendering as unavailable; verify the complete HTTP MCP response and update those guides during implementation.
- `/` still opens a local IndexedDB board, while `/hosted` opens the account-backed app (`src/main.tsx`). Hosted editing still uses `src/hosted/cache.ts` for snapshots and drafts. `src/hosted/editor.ts` writes pending mutations to that store before sending them; `src/hosted/shell.tsx` can open a cached document after a server failure.
- Production is documented with Caddy and a public HTTPS origin. A Cloudflare Tunnel deployment needs its own tested origin, Host, cookie, WebSocket, and MCP transport configuration. It is an optional deployment path, not a prerequisite for the application transition.

## Implementation record

The hosted-only entry point, read-only legacy importer, in-memory unsaved edit flow, local MCP removal, hosted Antigravity adapter, and tunnel Compose overlay are implemented. The local browser database is never automatically deleted. The Docker test stack verified hosted browser editing, migration, conflict handling, idempotent retries, collaboration, headless PNG rendering, hierarchy, focus, and offscreen edge culling. A separate production-configured stack verified readiness, static serving, exact Host enforcement, HSTS, and secure session cookies. The public Cloudflare route still requires checks with a real hostname and credentials. The active browser suite uses authenticated hosted documents; older local-only cases remain in the repository as historical references and are not selected by Playwright.

## Implementation sequence

### 1. Prove the hosted baseline and preserve migration access

Run the existing hosted API, PostgreSQL, worker, browser, and MCP suites. Confirm a fresh account can create, edit, reload, share, and export a board; an agent can edit with no browser open; and hosted `get_canvas_render` returns a bounded PNG. Record any gaps before removal work. Back up PostgreSQL before a production cutover.

Keep the existing local board data untouched. Provide a one-way import for boards already in the browser on the *same origin*, plus JSON export/import for a changed origin or browser. Verify schema migration, document identity, content, and fingerprint after the server acknowledges import. A failed or interrupted import leaves the source board available. Do not automatically delete the old IndexedDB database.

### 2. Make Hosted the only application entry point

Route `/` to the hosted sign-in or workspace library and redirect old `/hosted` links to the same experience. Remove local/hosted navigation and storage labels from the main UI. Keep local import available through a clearly labelled migration action during the transition. All new boards must be created through the authenticated API and stored in PostgreSQL.

### 3. Remove browser persistence from hosted editing

Remove `src/hosted/cache.ts` and its snapshot fallback, draft reads/writes, and recovery UI. Keep only an in-memory pending mutation while the tab stays open. For a network failure, pause editing or retry the same `clientMutationId` without silently rebasing; show an unsaved state. For a revision conflict or permission change, keep the current in-memory state available for a user-initiated JSON download while the tab remains open, then require an explicit reload or import. Warn before navigation when a mutation is unacknowledged. On reload with no server acknowledgement, the server's last committed revision wins. Exercise lost acknowledgements so a retry does not duplicate a mutation.

Remove the old local `src/storage.ts` and Dexie dependency only after the migration action has an independent, tested way to read the old database, or after an explicitly documented migration cutoff with JSON exports available. A small, isolated legacy reader may remain temporarily; it must never become a second write path. Local storage for a cosmetic preference such as theme should be decided separately from document persistence.

### 4. Retire local MCP and local editor code

Remove the browser pairing UI, `src/integration/*` bridge, local stdio MCP companion, and local editor/storage branches once migration is proven. Preserve `server/remote-mcp-stdio.ts` only as a client adapter for agents that cannot speak Streamable HTTP. Give every agent a scoped, revocable credential and the same PostgreSQL mutation path. Update the visual reasoning skill, setup scripts, examples, and README to show one MCP endpoint and one document model.

### 5. Release and deploy

Use the existing single-origin Compose deployment as the baseline. If deploying through Cloudflare Tunnel, route HTTPS traffic to the Go origin or a private reverse proxy, set the exact public origin, and verify browser session cookies, WebSocket upgrades, MCP streaming, request origin checks, and reconnects through that tunnel. Keep PostgreSQL and the worker inaccessible from the public network. Test backup and restore before cutover.

## Acceptance gates

- No new board or edit is persisted in IndexedDB; a successful reload reads the PostgreSQL revision.
- Server unavailable: UI shows unsaved state and does not claim persistence. Closing the tab has an explicit data-loss warning while a mutation is pending.
- Conflicts, access revocation, failed import, and worker failures do not replace committed data or erase the source local board.
- Hosted MCP can discover, read, preview, edit, and render a document headlessly. An open browser receives the committed revision.
- Existing local boards can be imported once without content loss, and JSON export/import works across origins.
- Typecheck, lint, unit tests, browser tests, Go tests with PostgreSQL, build, and production smoke tests pass. Update local-mode browser tests to authenticate and seed hosted documents; do not retain a local app solely to satisfy old tests.

Historical phase documents describe the implementation at the time and need not be rewritten. Update the live architecture, product, setup, and deployment documentation as each cutover milestone lands.
