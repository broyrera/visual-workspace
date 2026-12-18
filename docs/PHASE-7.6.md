# Phase 7.6 — Remote MCP and hosted AI collaboration

> Historical phase record. The current application is fully hosted at `/`, local MCP pairing has been removed, and hosted `get_canvas_render` returns a headless PNG. Use the [current README](../README.md) for setup.

## Start the hosted API

Run from the repository root.

```sh
cp -n .env.example .env
docker compose up --build --wait
curl -fsS http://127.0.0.1:8080/readyz
```

Open [Hosted Workspaces](http://127.0.0.1:8080/hosted). Select a workspace or document and open **AI Integrations**. Create a credential, choose its scope and expiration, and copy the token when it appears. The default is one document, read only, for one day. Choose workspace scope and read/write access when an agent needs to create a document. Owners and editors can grant write access. A viewer can grant read access. Account settings also lists your credentials for revocation after leaving a workspace.

The local Compose endpoint is `http://127.0.0.1:8080/mcp`. The Vite proxy forwards `/mcp` for the development origin. Use Go 1.25 or newer and Node.js 24 when running [the Vite development setup](PHASE-6.3.md). Hosted clients should connect through HTTPS when using a non-loopback origin. Configure the public browser origin on the Go API and proxy its Host header through to the API.

## Connect Codex

Set `VISUAL_WORKSPACE_AGENT_TOKEN` in the environment that launches Codex. For example, in Bash, read the generated token without echoing it or including it in a command.

```bash
read -rs VISUAL_WORKSPACE_AGENT_TOKEN
export VISUAL_WORKSPACE_AGENT_TOKEN
```

Add the following to the applicable Codex `config.toml`.

```toml
[mcp_servers.visual-workspace-hosted]
url = "http://127.0.0.1:8080/mcp"
bearer_token_env_var = "VISUAL_WORKSPACE_AGENT_TOKEN"
```

Codex documents Streamable HTTP with an environment-backed bearer token. The hosted endpoint is exercised with an official Go SDK harness. Codex-specific GUI behavior is unverified. [Codex MCP configuration](https://developers.openai.com/codex/mcp)

## Connect Antigravity through stdio

Run `npm ci` in the checkout and configure Antigravity to launch the adapter below. Use the full node executable path if the client cannot find `node`. Supply `VISUAL_WORKSPACE_AGENT_TOKEN` through the client launch environment or a private local environment entry. Adjust the checkout path and the MCP URL to match your installation.

```json
{
  "mcpServers": {
    "visual-workspace-hosted": {
      "command": "node",
      "args": [
        "--experimental-strip-types",
        "/absolute/path/to/visual-workspace/server/remote-mcp-stdio.ts"
      ],
      "env": {
        "VISUAL_WORKSPACE_MCP_URL": "http://127.0.0.1:8080/mcp"
      }
    }
  }
}
```

The adapter forwards tool discovery and calls over Streamable HTTP and rejects remote redirects. It was exercised with the TypeScript SDK over stdio. Native Antigravity Remote MCP and the Antigravity UI are unverified. The existing local stdio companion still uses browser pairing and can run separately.

## Protocol and tools

The endpoint uses the official Go SDK v1.9.1 in stateless Streamable HTTP mode. POST carries JSON-RPC requests, and GET and DELETE return 405 in stateless mode. The server checks the request Host, validates any supplied Origin, and authenticates a dedicated bearer token on each request. SDK negotiation and calls are exercised with version `2026-07-28` in Go and `2025-11-25` in the repository’s TypeScript SDK. The Go SDK tag includes Apache-2.0 and MIT notices. [Go SDK v1.9.1](https://github.com/modelcontextprotocol/go-sdk/tree/v1.9.1), [Streamable HTTP specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

- Discover scope with `list_workspaces` and `list_documents`. Read the current revision and fingerprint with `get_document`.
- Use `get_canvas_state` for the complete board or `get_canvas_context` for structured scope, semantic content, and ERD relationships. Use `get_canvas_capabilities` and `check_canvas` to inspect support and layout diagnostics.
- Use `preview_canvas_patch` and `apply_canvas_patch` with a versioned patch, the explicit document ID, the expected decimal-string revision, and the same client mutation ID. Supply a fresh mutation ID when the patch or base revision changes. After a revision conflict, read the affected state again before composing a revised patch.
- `create_document` requires workspace scope and supports a seed exchange. `import_diagram` appends compact exchange by default. Replacement requires `mode: "replace"` and `confirmDestructive: true`. `layout_canvas` evaluates layout and commits positions through the same document service.
- `get_canvas_render` reports `unsupported_rendering` in hosted mode. Browser-paired local PNG inspection remains available through the local companion.

Agent writes take the existing workspace lock, recheck role, and hold a shared lock on the active credential before the conditional document commit. Revocation serializes with that credential check. PostgreSQL stores token hashes and agent attribution on receipts and recovery records. Agent and browser mutation IDs are separate, and an agent can retry a create or edit without creating another document or revision. The collaboration hub publishes the agent name and committed revision after a successful edit. Browsers preserve pending drafts when an agent’s update wins a revision race.

## Focused verification

With an isolated PostgreSQL database whose test user can create schemas, run the Go suite from `apps/api`.

```sh
VISUAL_WORKSPACE_TEST_DATABASE_URL='postgres://USER:PASSWORD@127.0.0.1:5434/DB?sslmode=disable' go test -race -count=1 ./...
go build -o /tmp/visual-workspace-api ./cmd/server
```

From the root, with the hosted app running and Playwright Chromium installed:

```sh
npm run typecheck
npm run lint
npm run build
PLAYWRIGHT_HOSTED_URL=http://127.0.0.1:8080 npm run test:browser -- tests/remote-mcp.spec.ts tests/live-mcp-smoke.spec.ts
```

The Go MCP harness edits with no browser open and holds evaluated patches while credentials and memberships are revoked. The browser test uses the stdio adapter to apply a hosted patch and checks that the open canvas receives and retains it. The local smoke test exercises the independent stdio and Live Canvas workflow.
