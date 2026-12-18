# Visual Workspace

A local-first visual thinking canvas for mindmaps, general diagram shapes, text, sticky notes, lines, icons, visual containers, semantic relationships, and freehand sketches. The workspace starts with a single board named Product foundations.

## Deploy

Run the commands from the repository root. Use Docker with Compose v2 for the full stack.

### Local Docker stack

Runs the built frontend, API, worker, and PostgreSQL on loopback. Edit `.env` to change the local ports or initial database password before the first startup.

```sh
[ -f .env ] || cp .env.example .env
docker compose up --build --wait
curl -fsS http://127.0.0.1:8080/readyz
```

Open the [local canvas](http://127.0.0.1:8080/) for IndexedDB or [hosted workspaces](http://127.0.0.1:8080/hosted) for accounts and PostgreSQL. Run `docker compose logs --tail=100 workspace postgres` for startup errors. Run `docker compose down` to stop the stack and keep the database volume.

### Production on a Linux VPS

1. Point the public domain at the VPS and allow inbound TCP ports 80 and 443. Caddy serves HTTPS.
2. Run `[ -f .env.production ] || cp .env.production.example .env.production`. Set `VISUAL_WORKSPACE_DOMAIN` to your hostname and `VISUAL_WORKSPACE_ORIGIN` to `https://<hostname>` without a trailing slash.
3. On a fresh install with the template's database user, database name, and secret paths, create the secrets once. The command stops if either file already exists.

   ```sh
   sudo sh <<'SH'
   set -eu
   umask 077
   install -d -m 700 /etc/visual-workspace/secrets
   cd /etc/visual-workspace/secrets
   if [ -e postgres_password ] || [ -e database_url ]; then
     printf '%s\n' 'Secret files already exist. Use the existing files.' >&2
     exit 1
   fi
   db_password=$(openssl rand -hex 32)
   printf '%s' "$db_password" > postgres_password
   printf 'postgres://visual_workspace:%s@postgres:5432/visual_workspace?sslmode=disable' "$db_password" > database_url
   chown 1000:1000 database_url
   SH
   ```

   The API runs as UID 1000 and needs read access to `database_url`. Both files are created with mode `0600`. [Docker Compose secrets](https://docs.docker.com/compose/how-tos/use-secrets/) · [Node image user](https://github.com/nodejs/docker-node/blob/main/24/bookworm-slim/Dockerfile)

4. Validate and start. Replace the example domain in the health check.

   ```sh
   docker compose --env-file .env.production -f compose.production.yaml config --quiet
   docker compose --env-file .env.production -f compose.production.yaml up --build --wait
   curl -fsS https://workspace.example.com/readyz
   ```

Open `https://<hostname>/hosted`. For startup errors, run `docker compose --env-file .env.production -f compose.production.yaml logs --tail=100 workspace postgres caddy`. For upgrades, back up PostgreSQL, check out the reviewed release, and rerun the production `up` command. [Backup and restore](docs/PHASE-8.1-8.2-PRODUCTION.md#5-automated-backup--restore)

### Frontend development

Use Node.js 24 and npm, then open the URL printed by Vite.

```sh
npm ci
npm run dev
```

For Go API and Vite development against PostgreSQL, see the [hosted development guide](docs/PHASE-6.3.md).

## Use the canvas

Click a branch counter to collapse or expand it. Ctrl or Command + click an entity to focus its immediate neighbors. Use the left vertical creation rail to select, pan, add categorized shapes and annotations (`Rectangle`, `Rounded rectangle`, `Ellipse`, `Diamond`, `Cylinder`, `Text`, `Sticky`, `Frame`, `Icon`), add mindmap nodes, draw freehand ink (`Draw`), or connect primitives (`Connect`). Selecting an entity or connection opens a compact contextual toolbar for quick actions without auto-opening the full inspector; press `I`, click `Inspect properties`, or double-click text/inspector triggers to open or pin the progressive right inspector (with visual connection preset picker, independent markers/patterns/opacity, geometry, and notes). Use the bottom-left navigation dock for undo/redo, zoom controls, safe-inset fit-to-view, and minimap visibility, or use `Import / Export` in the top bar for JSON document/exchange import, incremental patch review, lossless backup export, and scoped context export.

To move an IndexedDB board into hosted storage on the same origin, use **Import local board** in the hosted workspace library. Across origins, use full JSON export and import. Use **Share** to invite a collaborator. [Hosted collaboration guide](docs/PHASE-6.4.md)

## Try structured nodes

Open the arrow beside **Shape tool** to search for product, documentation, database, and custom objects. The inspector edits their structured fields. Double-click documents or code to open the expanded view. Import [Family Device Management](examples/semantic/family-device-management.json) for a product-to-ERD walkthrough, or [Library Study](examples/semantic/library-study.json) for reusable research templates. See [Phase 5.3](docs/PHASE-5.3.md) for controls and MCP examples.

## Edit connector routes

Lines and relationships share the same routing controls. Use **Line** to draw between two canvas points or drop an endpoint on a shape or ERD column to attach it. Use **Connect** to link existing entities. Select the connector and open **Line routing** in its contextual toolbar, or press `I` and look under **Stroke & routing** in the relationship inspector.

| Mode | When to use it |
| --- | --- |
| **Straight** | A direct connection between nearby items. |
| **Curved** | A smooth relationship path or a visual distinction from orthogonal links. |
| **Automatic orthogonal** | A right-angle route that adapts when nearby objects move. |
| **Manual orthogonal** | An exact right-angle path that you arrange yourself. |
| **Freeform polyline** | A custom path that can include diagonal legs. |

### Shape a route on the canvas

1. Draw a horizontal line on an open part of the canvas and select it. Drag the small midpoint handle upward to create a rectangular detour. Dragging a segment of an automatic orthogonal route also switches it to **Manual orthogonal**.
2. Drag a horizontal segment up or down, or a vertical segment left or right. The adjacent legs follow, and attachments stay in place. Hold **Shift** when you start a segment drag to add another detour.
3. Drag a diamond-shaped handle to move a corner. Double-click the path away from its label and handles, or right-click and choose **Add bend**. Right-click a diamond and choose **Remove bend**. On an orthogonal route, removal can simplify adjacent corners to keep the path at right angles.
4. Drag a circular endpoint handle to reconnect it. Drop it on a shape boundary or a specific ERD column, or drop it in open canvas to leave it free. Hold **Alt** while dragging to bypass attachment snapping.
5. Use **Snap to grid** in the bottom-left dock for 22-unit alignment. Press **Escape** during a drag to cancel it. A completed drag uses one undo step.
6. In the inspector, choose **Sharp** or **Rounded** corners and adjust **Corner radius** for rounded corners. Choose **Reset to automatic** in the routing menu to discard manual bends.

Routing controls preserve line color, width, stroke pattern, markers, labels, and relationship semantics, including ERD cardinalities. When one attached node moves or resizes, the route repairs its terminal leg and keeps the interior bends where possible. Moving both endpoints together, including through a group move, translates the route with them.

### Save and share a routed diagram

Local edits are saved to IndexedDB. Use **Import / Export** and export the full JSON document for a lossless backup. Import that file to restore the route, styling, and attachments together. Compact exchange also includes positions when explicit routing depends on them. Hosted workspaces save routing changes to the shared document revision and notify connected collaborators.

Segment and endpoint handles appear on selected, editable connectors. If handles are missing, switch to **Select** and check whether the connector is locked or represents a collapsed endpoint. Structural hierarchy links keep their dedicated rendering. Older documents keep their legacy elbow and manual routes. Automatic orthogonal routing prefers clearance around visible objects and may cross an obstacle when space is tight. Explicit routes support up to 256 vertices. [Routing behavior and compatibility](docs/PHASE-5.4.md)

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

## Connect an AI agent to a hosted document

Open **AI Integrations** in a hosted workspace or document to issue a scoped agent credential. External agents can use the hosted MCP endpoint while the browser is closed. See [Phase 7.6](docs/PHASE-7.6.md) for Codex configuration, the Antigravity stdio adapter, and verification commands.

## Edit connector routes through MCP

1. Call `get_canvas_capabilities` and check for `connectorRouting`.
2. Call `get_canvas_context` with `includeGeometry: true`. Read the connector ID, endpoint attachments, and `resolvedRoute` when available. `geometry.route` is the saved manual frame. `resolvedRoute` reflects the current endpoint positions.
3. Build a v2 patch with the current document ID and fingerprint. For an explicit route, copy the two centers and the first and last vertices from the resolved frame, then edit the intermediate vertices. Align consecutive vertices on one axis for `manual-orthogonal` or use `polyline` for diagonal legs. Use `connector.setEndpoint` for intentional changes to attachments.

This patch gives a connector a rectangular detour. Replace the sample IDs, fingerprint, and coordinates with values from your document. Each center is the center of the attached object or the position of a free endpoint. Vertices use canvas coordinates and include both endpoint reference positions.

```json
{
  "format": "visual-workspace-patch",
  "version": 2,
  "documentId": "YOUR_DOCUMENT_ID",
  "baseFingerprint": "YOUR_CURRENT_FINGERPRINT",
  "operations": [
    {
      "op": "connector.routing",
      "id": "YOUR_CONNECTOR_ID",
      "routing": "manual-orthogonal",
      "route": {
        "sourceCenter": { "x": 40, "y": 200 },
        "targetCenter": { "x": 560, "y": 200 },
        "vertices": [
          { "x": 100, "y": 200 },
          { "x": 200, "y": 200 },
          { "x": 200, "y": 100 },
          { "x": 400, "y": 100 },
          { "x": 400, "y": 200 },
          { "x": 500, "y": 200 }
        ]
      }
    }
  ]
}
```

- **Paired local canvas.** Pass the JSON as `patch` to `apply_canvas_patch` and pass the `editorRevision` from `get_canvas_state` as `expectedRevision`. To review interactively, paste the patch into **Import / Export** and use the patch preview there before applying.
- **Hosted document.** Read the latest server revision and fingerprint with `get_document`. Pass `patch`, the outer `documentId`, the server revision as the decimal-string `expectedRevision`, and a unique `clientMutationId` to `preview_canvas_patch`. Apply with the same arguments. On a revision conflict, reread the document and preview a revised patch with a new mutation ID. [Hosted MCP reference](skills/visual-workspace/references/hosted-operations.md)

To reset a route, send `connector.routing` with the connector ID and `"routing": "orthogonal"`, omitting `route`. Re-read the context or use `check_canvas` after applying. For visual verification, use `get_canvas_render` on a paired local canvas.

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
