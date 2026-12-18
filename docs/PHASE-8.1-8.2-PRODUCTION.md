# Phase 8.1–8.2 — Release Readiness & Production Guide

> This records the Phase 8.1–8.2 release baseline. The current application has since moved to the [fully hosted transition](FULLY-HOSTED-TRANSITION.md); use the [README](../README.md) for current runtime and MCP instructions.

The production Compose stack now sets `VISUAL_WORKSPACE_INTERNAL_DATABASE=1` for its private `postgres:5432` connection. The API accepts that exact internal endpoint without TLS; external PostgreSQL still requires verified TLS or a Unix socket. Its readiness probe sends the configured public Host with Node's HTTP client.

**Branch:** `phase-8.1-8.2/production-readiness`  
**Base commit:** `1f19e1af74b0ab5e88bd1b9091043b7a87977d7a` (Phase 7.6)

---

## 1. Verified Features

- **Local & Hosted Document Engine:** Unified commands, atomic transactions, optimistic concurrency (`expectedRevision`), idempotent `clientMutationId` receipts, recovery backups, undo/redo, draft recovery on conflict or access loss, lossless exchange import/export, semantic nodes, ERD column-level references, custom templates, and local-to-hosted import.
- **Real-Time Collaboration:** WebSocket hub with origin checks, session-revocation disconnect, presence, and live commit broadcasts (including agent attribution).
- **MCP Interoperability:**
  - **Local mode:** `server/mcp-server.ts` stdio companion, browser pairing, Visual Reasoning Skill (`skills/visual-workspace/SKILL.md`), and native PNG inspection (`get_canvas_render`).
  - **Hosted mode:** Stateless Streamable HTTP `/mcp` endpoint (`go-sdk` v1.9.1) with scoped bearer credentials (`vw_agent_*`), document discovery, structured context, patch preview, atomic commits, collaboration notifications, and stdio relay (`server/remote-mcp-stdio.ts`).

---

## 2. Actual Test Results

| Suite | Command / Scope | Result |
| :--- | :--- | :--- |
| TypeScript typecheck | `npm run typecheck` | **Pass** |
| ESLint | `npm run lint` | **Pass** |
| JSON Schema consistency | `npm run schemas:check` (after `npm run schemas:generate` for Zod `4.6.7`) | **Pass** |
| Unit tests | `npm test` | **75/75 pass** |
| Production frontend build | `npm run build` | **Pass** (`3.93s`) |
| Antigravity setup test | `node --test scripts/setup-antigravity.test.mjs` | **1/1 pass** |
| Production npm audit | `npm audit --omit=dev` | **0 vulnerabilities** |
| Go build | `cd apps/api && go build ./...` | **Pass** |
| Go race + PostgreSQL tests | `VISUAL_WORKSPACE_TEST_DATABASE_URL=... go test -race -v ./...` against PostgreSQL `18.6` | **Pass** (`config`, `engine`, `http` including `TestSharingAndCollaborationPostgres`, `TestHostedPostgresIntegrity`, `TestRemoteMCPAuthorizationAndCommit`) |
| Chromium Playwright (local) | `PLAYWRIGHT_CHROMIUM_EXECUTABLE=... npm run test:browser` | **56 pass**, 4 hosted tests skipped without `PLAYWRIGHT_HOSTED_URL` |
| Hosted Docker Compose e2e | `PLAYWRIGHT_HOSTED_URL=http://127.0.0.1:18080 ... npx playwright test tests/hosted.spec.ts tests/collaboration.spec.ts tests/remote-mcp.spec.ts` | **4/4 pass** (`17.0s`) |
| Focused Firefox checks | `PLAYWRIGHT_BROWSER=firefox ... npx playwright test tests/board.spec.ts tests/ui-refinement.spec.ts tests/semantic.spec.ts tests/viewport.spec.ts` | **18/18 pass** (`33.5s`) |
| Browser benchmarks | `BENCH_SIZES=100,1000,5000 BENCH_TRIALS=1 node benchmarks/production.mjs` against `vite preview` | **Pass** (100: `ready 355.2ms`, `9.2 MiB`; 1,000: `ready 387.5ms`, `13.4 MiB`, `dom 771`; 5,000: `ready 927.1ms`, `33.1 MiB`, `dom 775`, `frameMedian 16.7ms`) |

---

## 3. Security Findings & Fixes

1. **Markdown link/image HTML escaping (`src/renderers.tsx`):** `notesMarkdown` custom `link` and `image` renderers now pass output through `escapeHtml(...)` so embedded HTML in link/image labels remains inert. Verified by `tests/board.spec.ts`.
2. **Production host, headers, and proxy trust (`apps/api/internal/http/security.go`, `apps/api/internal/config/config.go`):**
   - Enforces `ProductionHost` (`421 Misdirected Request` on mismatch).
   - Sets `Strict-Transport-Security`, `Content-Security-Policy`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, and `X-Frame-Options: DENY`.
   - Rejects non-HTTPS `VISUAL_WORKSPACE_ORIGIN` outside loopback development and requires verified PostgreSQL TLS (`sslmode=verify-full` / `verify-ca`) or Unix socket unless `VISUAL_WORKSPACE_DEV=1` (or internal Docker network).
   - `clientAddress` trusts `X-Real-IP` only from the configured `VISUAL_WORKSPACE_TRUSTED_PROXY`.
   - `limitRequests(24)` caps concurrent API/MCP requests with `503 Retry-After: 1`.
3. **Structured logging & runtime limits (`apps/api/cmd/server/main.go`, `Dockerfile`, `compose.production.yaml`):**
   - JSON structured logging via `log/slog`.
   - Node.js engine worker bounded with `--max-old-space-size=384`; Go bounded with `GOMEMLIMIT=384MiB`.
   - PostgreSQL and the worker run on an internal Docker network (`backend`) with no public ports exposed.
4. **Dependencies:** Updated `zod` (`4.6.7`), `vite` (`7.3.8`), `typescript-eslint` (`8.76.0`), `pgx/v5` (`v5.9.2`), Go `1.26.12`, and Node `24.24.0` in `Dockerfile`.

---

## 4. Production Deployment (Single VPS)

Files: [compose.production.yaml](../compose.production.yaml), [deploy/Caddyfile](../deploy/Caddyfile), [.env.production.example](../.env.production.example).

1. Prepare secret files on the host (mode `0600`, root-owned):
   - `/etc/visual-workspace/secrets/postgres_password`: 32+ character random password.
   - `/etc/visual-workspace/secrets/database_url`: `postgres://visual_workspace:<password>@postgres:5432/visual_workspace?sslmode=disable` (internal Docker network only).
2. Copy `.env.production.example` to `.env.production` and set `VISUAL_WORKSPACE_DOMAIN` and `VISUAL_WORKSPACE_ORIGIN=https://<domain>`.
3. Validate and start:
   ```sh
   docker compose --env-file .env.production -f compose.production.yaml config --quiet
   docker compose --env-file .env.production -f compose.production.yaml up -d --build
   ```
4. Verify `/readyz` returns `{"status":"ready"}` over HTTPS.

---

## 5. Automated Backup & Restore

Scripts: [scripts/backup-postgres.sh](../scripts/backup-postgres.sh), [scripts/restore-postgres.sh](../scripts/restore-postgres.sh).

- **Scheduled backups (cron/systemd):**
  ```sh
  BACKUP_DIR=/var/backups/visual-workspace BACKUP_RETENTION_DAYS=14 ./scripts/backup-postgres.sh
  ```
  Produces custom-format `.dump` files with `umask 077` (`0600` permissions), verifies readability with `pg_restore --list`, and prunes scheduled backups older than `BACKUP_RETENTION_DAYS`.
- **Pre-upgrade backup:**
  ```sh
  BACKUP_DIR=/var/backups/visual-workspace ./scripts/backup-postgres.sh --pre-upgrade
  ```
- **Off-server encrypted backups:** Encrypt `.dump` files before syncing to object storage or another host, e.g. `age -r <public-key> -o backup.dump.age backup.dump` or `gpg --symmetric --cipher-algo AES256 backup.dump`.
- **Restore into a clean database:**
  ```sh
  ./scripts/restore-postgres.sh /var/backups/visual-workspace/visual-workspace-scheduled-YYYYMMDDTHHMMSSZ.dump
  ```
- **Verified restore drill:** Executed against an isolated `visual_workspace_restore_drill` database on PostgreSQL `18.6`; confirmed `0600` dump permissions and full row recovery.

---

## 6. Supported MCP Configurations & Manual Verification

- **Local mode (Antigravity):** Run `npm run setup:antigravity` to register `server/mcp-server.ts` and install `skills/visual-workspace/SKILL.md`.
- **Hosted mode (Codex):** Use `[mcp_servers.visual-workspace-hosted]` with `url = "https://<domain>/mcp"` and `bearer_token_env_var = "VISUAL_WORKSPACE_AGENT_TOKEN"`.
- **Hosted mode (Antigravity via stdio relay):** Configure `node --experimental-strip-types /abs/path/to/server/remote-mcp-stdio.ts` with `VISUAL_WORKSPACE_MCP_URL=https://<domain>/mcp` and `VISUAL_WORKSPACE_AGENT_TOKEN`.
- **Manual verification (when live client auth is not run in CI):**
  1. Sign in to `/hosted`, open **AI Integrations**, create a workspace or document credential, and export `VISUAL_WORKSPACE_AGENT_TOKEN`.
  2. Launch Codex or Antigravity, run `list_workspaces` -> `list_documents` -> `get_canvas_context` -> `preview_canvas_patch` -> `apply_canvas_patch`, and confirm the open browser tab updates live.

---

## 7. CI/CD, Release & Rollback Procedure

Workflow: [.github/workflows/ci.yml](../.github/workflows/ci.yml) (runs TypeScript/lint/schemas/unit/build, Go build + race tests with PostgreSQL `18.6`, and `docker build .`; does not auto-deploy unreviewed branches).

- **Release:** Tag a reviewed commit on `main` (e.g. `v0.8.2`), run `./scripts/backup-postgres.sh --pre-upgrade` on the VPS, pull the tag, and run `docker compose --env-file .env.production -f compose.production.yaml up -d --build`.
- **Rollback:** Check out the previous release tag, rebuild/restart the `workspace` container, and restore the pre-upgrade `.dump` if a schema migration must be reverted.

---

## 8. Remaining Limitations & Release Blockers

- **Limitations:** Live Codex and Antigravity GUI client sessions against a public HTTPS VPS were not exercised in this local environment (protocol and stdio relay are verified via Go SDK and Playwright e2e harnesses). `govulncheck` was not installed in the local environment.
- **Release blockers:** None identified for a single-VPS release.
