# Visual Workspace

A local-first visual thinking canvas for mindmaps, general diagram shapes, text, sticky notes, lines, icons, visual containers, semantic relationships, and freehand sketches. The workspace starts with a single board named Product foundations.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. Click a branch counter to collapse or expand it. Ctrl or Command + click an entity to focus its immediate neighbors. Use the left vertical creation rail to select, pan, add categorized shapes and annotations (`Rectangle`, `Rounded rectangle`, `Ellipse`, `Diamond`, `Cylinder`, `Text`, `Sticky`, `Frame`, `Icon`), add mindmap nodes, draw freehand ink (`Draw`), or connect primitives (`Connect`). Selecting an entity or connection opens a compact contextual toolbar for quick actions without auto-opening the full inspector; press `I`, click `Inspect properties`, or double-click text/inspector triggers to open or pin the progressive right inspector (with visual connection preset picker, independent markers/patterns/opacity, geometry, and notes). Use the bottom-left navigation dock for undo/redo, zoom controls, safe-inset fit-to-view, and minimap visibility, or use `Import / Export` in the top bar for JSON document/exchange import, incremental patch review, lossless backup export, and scoped context export.

## Try structured nodes

Open the arrow beside **Shape tool** to search for product, documentation, database, and custom objects. The inspector edits their structured fields. Double-click documents or code to open the expanded view. Import [Family Device Management](examples/semantic/family-device-management.json) for a product-to-ERD walkthrough, or [Library Study](examples/semantic/library-study.json) for reusable research templates. See [Phase 5.3](docs/PHASE-5.3.md) for controls and MCP examples.

## Connect an AI Agent (MCP Live Canvas)

### Google Antigravity (Recommended — One-Command Setup)

```sh
npm run setup:antigravity
```

This idempotently detects your local Visual Workspace path and installed Antigravity config directories (`~/.gemini/config` and `~/.gemini/antigravity`), backs up existing `mcp_config.json` files before updating them, registers the stdio MCP server with absolute executable and repository paths, and installs the global `visual-workspace` skill (`SKILL.md` + `references/`) so you can use the canvas from any project. Pass `-- --dry-run` to preview changes or `-- --token <secret>` to pin a reusable pairing token.

### Manual MCP Client Configuration

Start the web app (`npm run dev`), then configure your MCP-compatible AI client (Claude Desktop, Cursor, Windsurf, etc.) to launch the companion MCP stdio server:

```json
{
  "mcpServers": {
    "visual-workspace": {
      "command": "node",
      "args": ["--experimental-strip-types", "/absolute/path/to/visual-workspace/server/mcp-server.ts"],
      "env": {
        "VISUAL_WORKSPACE_BRIDGE_PORT": "47832"
      }
    }
  }
}
```

When the MCP server starts, it binds a localhost-only WebSocket bridge (`127.0.0.1:47832`), writes `.visual-workspace-bridge.json`, and prints a pairing token and quick-pair URL to `stderr`. Paste the token into the **Agent offline** pill in the top bar (or open the printed quick-pair URL) to pair the live canvas. You can also load the portable reasoning skill from `skills/visual-workspace/SKILL.md`.

### Inspect the canvas through MCP

After pairing, call `get_canvas_render` with `{"scope":"board"}` for a PNG overview. Use `selection` or `region` to inspect an area in detail. See [Phase 7.5](docs/PHASE-7.5.md).

## Run hosted workspaces

Docker Compose runs the Go API, supervised Node worker, built frontend, and PostgreSQL on loopback.

```sh
cp -n .env.example .env
docker compose up --build --wait
curl -fsS http://127.0.0.1:8080/readyz
```

Open [Hosted workspaces](http://127.0.0.1:8080/hosted) and create an account. Use **Import local board** from a workspace library to copy an IndexedDB board on the same browser origin. The editor at [the root URL](http://127.0.0.1:8080/) uses IndexedDB. Existing boards on a different origin can be transferred using full JSON export and import.

Use **Share** to invite another authenticated editor or viewer to a workspace. See [Phase 6.4](docs/PHASE-6.4.md) for sharing and collaboration tests and [Phase 6.3](docs/PHASE-6.3.md) for Vite development and database backups. To run the worker supervisor and health endpoints without PostgreSQL, use Go 1.25 or newer and run `npm ci` followed by `npm run api` with `VISUAL_WORKSPACE_DATABASE_URL` unset.

## Connect an AI agent to a hosted document

Open **AI Integrations** in a hosted workspace or document to issue a scoped agent credential. External agents can use the hosted MCP endpoint while the browser is closed. See [Phase 7.6](docs/PHASE-7.6.md) for Codex configuration, the Antigravity stdio adapter, and verification commands.

## Validate

```sh
npm run typecheck
npm run lint
npm run schemas:check
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use a compatible system Chromium. The app stores the board and its persistent document identity in IndexedDB (`Board` v4 with automatic v1/v2/v3 migration) and migrates legacy POC boards from `localStorage`. See [Roadmap](docs/ROADMAP.md), [Phase 4](docs/PHASE-4.md), [Phase 7.1](docs/PHASE-7.1.md), [Phase 7.2](docs/PHASE-7.2.md), [Phase 5.1](docs/PHASE-5.1.md), [Phase 5.1-R](docs/PHASE-5.1-R.md), [Phase 5.2](docs/PHASE-5.2.md), [Phase 5.2-R](docs/PHASE-5.2-R.md), and [Phase 7.3–7.4](docs/PHASE-7.3-7.4.md) for editor controls, command/patch contracts, composition capabilities, live MCP integration, and limitations.
