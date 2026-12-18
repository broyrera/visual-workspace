# Visual Workspace

A fully hosted visual thinking canvas for mindmaps, general diagram shapes, text, sticky notes, lines, icons, visual containers, semantic relationships, and freehand sketches. PostgreSQL stores the durable documents; the browser requires a live server connection.

## Deploy

Run the commands from the repository root. Use Docker with Compose v2 for the full stack.

### Local Docker stack

Runs the built frontend, API, worker, and PostgreSQL on loopback. Edit `.env` to change the local ports or initial database password before the first startup.

```sh
[ -f .env ] || cp .env.example .env
docker compose up --build --wait
curl -fsS http://127.0.0.1:8080/readyz
```

Open [Visual Workspace](http://127.0.0.1:8080/) and create an account. All new documents are stored in PostgreSQL. Run `docker compose logs --tail=100 workspace postgres` for startup errors. Run `docker compose down` to stop the stack and keep the database volume.

### Open a self-hosted workspace from another device

Set `VISUAL_WORKSPACE_LAN_IP` in `.env` to the server's LAN address, then run `docker compose up -d --wait`. Open `http://<server-ip>:8080/` from another device. Both browsers use the same account-backed server documents. Use HTTPS for access from the public Internet.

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

Open `https://<hostname>/`. For startup errors, run `docker compose --env-file .env.production -f compose.production.yaml logs --tail=100 workspace postgres caddy`. For upgrades, back up PostgreSQL, check out the reviewed release, and rerun the production `up` command. [Backup and restore](docs/PHASE-8.1-8.2-PRODUCTION.md#5-automated-backup--restore)

For a host reached through Cloudflare Tunnel, use the [self-hosted tunnel guide](docs/SELF-HOSTED-TUNNEL.md).

### Frontend development

Use Node.js 24 and npm. Start the Go API and PostgreSQL with the [hosted development setup](docs/PHASE-6.3.md), then run Vite and open its URL. Vite alone cannot open or save documents.

```sh
npm ci
npm run dev
```

The development origin configured on the API must match the Vite URL.

## Use the canvas

Click a branch counter to collapse or expand it. Ctrl or Command + click an entity to focus its immediate neighbors. Use the left vertical creation rail to select, pan, add categorized shapes and annotations (`Rectangle`, `Rounded rectangle`, `Ellipse`, `Diamond`, `Cylinder`, `Text`, `Sticky`, `Frame`, `Icon`), add mindmap nodes, draw freehand ink (`Draw`), or connect primitives (`Connect`). Selecting an entity or connection opens a compact contextual toolbar for quick actions without auto-opening the full inspector; press `I`, click `Inspect properties`, or double-click text/inspector triggers to open or pin the progressive right inspector (with visual connection preset picker, independent markers/patterns/opacity, geometry, and notes). Use the bottom-left navigation dock for undo/redo, zoom controls, safe-inset fit-to-view, and minimap visibility, or use **Export** in the document top bar for a JSON copy. Use **Import JSON** from the library to create a document.

To migrate a board saved by an older Local release on the same origin, use **Import local board** in the workspace library. The reader never modifies the browser original. Across origins, use an existing JSON export and **Import JSON**. Use **Share** to invite a collaborator. [Hosted collaboration guide](docs/PHASE-6.4.md)

## Try structured nodes

Open the arrow beside **Shape tool** to search for product, documentation, database, and custom objects. The inspector edits their structured fields. Double-click documents or code to open the expanded view. Import [Family Device Management](examples/semantic/family-device-management.json) for a product-to-ERD walkthrough, or [Library Study](examples/semantic/library-study.json) for reusable research templates. See [Phase 5.3](docs/PHASE-5.3.md) for controls and MCP examples.

## Edit connector routes

Lines and relationships share the same routing controls. Use **Line** to draw between two canvas points or drop an endpoint on a shape or ERD column to attach it. Use **Connect** to link existing entities. Select the connector and open **Line routing** in its contextual toolbar, or press `I` and look under **Stroke & routing** in the relationship inspector.


| Mode                     | When to use it                                                            |
| -------------------------- | --------------------------------------------------------------------------- |
| **Straight**             | A direct connection between nearby items.                                 |
| **Curved**               | A smooth relationship path or a visual distinction from orthogonal links. |
| **Automatic orthogonal** | A right-angle route that adapts when nearby objects move.                 |
| **Manual orthogonal**    | An exact right-angle path that you arrange yourself.                      |
| **Freeform polyline**    | A custom path that can include diagonal legs.                             |

### Shape a route on the canvas

1. Draw a horizontal line on an open part of the canvas and select it. Drag the small midpoint handle upward to create a rectangular detour. Dragging a segment of an automatic orthogonal route also switches it to **Manual orthogonal**.
2. Drag a horizontal segment up or down, or a vertical segment left or right. The adjacent legs follow, and attachments stay in place. Hold **Shift** when you start a segment drag to add another detour.
3. Drag a diamond-shaped handle to move a corner. Double-click the path away from its label and handles, or right-click and choose **Add bend**. Right-click a diamond and choose **Remove bend**. On an orthogonal route, removal can simplify adjacent corners to keep the path at right angles.
4. Drag a circular endpoint handle to reconnect it. Drop it on a shape boundary or a specific ERD column, or drop it in open canvas to leave it free. Hold **Alt** while dragging to bypass attachment snapping.
5. Use **Snap to grid** in the bottom-left dock for 22-unit alignment. Press **Escape** during a drag to cancel it. A completed drag uses one undo step.
6. In the inspector, choose **Sharp** or **Rounded** corners and adjust **Corner radius** for rounded corners. Choose **Reset to automatic** in the routing menu to discard manual bends.

Routing controls preserve line color, width, stroke pattern, markers, labels, and relationship semantics, including ERD cardinalities. When one attached node moves or resizes, the route repairs its terminal leg and keeps the interior bends where possible. Moving both endpoints together, including through a group move, translates the route with them.

### Save and share a routed diagram

Edits are saved to the PostgreSQL document revision and broadcast to connected collaborators. Use **Export** in the document or library and **Import JSON** in the library for a complete backup and restore. Compact exchange also includes positions when explicit routing depends on them.

Segment and endpoint handles appear on selected, editable connectors. If handles are missing, switch to **Select** and check whether the connector is locked or represents a collapsed endpoint. Structural hierarchy links keep their dedicated rendering. Older documents keep their legacy elbow and manual routes. Automatic orthogonal routing prefers clearance around visible objects and may cross an obstacle when space is tight. Explicit routes support up to 256 vertices. [Routing behavior and compatibility](docs/PHASE-5.4.md)

## Connect an AI agent with MCP

1. Start the stack and sign in at `/`. Open **AI Integrations** from a document or workspace.
2. Create a scoped credential with the minimum needed permission and an expiry. Copy the `vw_agent_…` token when it appears.
3. Connect the client to `http://127.0.0.1:8080/mcp` on the local Docker stack or `https://<hostname>/mcp` on a public deployment using Streamable HTTP and the token as a bearer credential.
4. Verify `list_workspaces`, `list_documents`, `get_document`, and `get_canvas_render`. The browser may be closed during agent work.

**Codex CLI.** Add this to `~/.codex/config.toml`, substituting your MCP URL:

```toml
[mcp_servers.visual-workspace]
url = "https://workspace.example.com/mcp"
bearer_token_env_var = "VISUAL_WORKSPACE_AGENT_TOKEN"
```

Export `VISUAL_WORKSPACE_AGENT_TOKEN` in the shell that launches Codex. Keep the token out of the repository.

**Antigravity.** Connect directly over Streamable HTTP without cloning this repository on the client machine. Add the snippet from **AI Integrations** to `~/.gemini/config/mcp_config.json` (or a workspace plugin):

```json
{
  "mcpServers": {
    "visual-workspace": {
      "url": "https://workspace.example.com/mcp",
      "headers": {
        "Authorization": "Bearer vw_agent_..."
      }
    }
  }
}
```

Or register it with the CLI (`agy mcp add --header "Authorization: Bearer vw_agent_..." visual-workspace https://<hostname>/mcp`). Keep the config out of version control when it holds a live token. Running `npm run setup:antigravity -- --url https://<hostname>/mcp` from this checkout installs both the Streamable HTTP MCP configuration and the Visual Workspace skills (`--stdio` writes the `server/remote-mcp-stdio.ts` relay for stdio-only clients; use `--dry-run` to preview).

If the connection fails, check the `/mcp` URL, token scope and expiry. Use `check_canvas` for diagnostics and `get_canvas_render` for a headless PNG. [Hosted MCP operations](skills/visual-workspace/references/hosted-operations.md)

## Visual Workspace skills

The Antigravity setup above installs the general skill and seven specialists. For Codex, copy the desired folders from [skills](skills/) into `~/.codex/skills/`. Each specialist can also draft a diagram without a connected board.

| Skill | Example request |
|---|---|
| [`$vw-c4-container`](skills/vw-c4-container/SKILL.md) | Petakan sistem pemesanan dan integrasi pembayarannya pada level container. |
| [`$vw-c4-component`](skills/vw-c4-component/SKILL.md) | Uraikan komponen Order API untuk proses checkout. |
| [`$vw-c4-code`](skills/vw-c4-code/SKILL.md) | Telusuri implementasi Order Repository dari kode yang tersedia. |
| [`$vw-erd`](skills/vw-erd/SKILL.md) | Buat ERD dari migrasi database dan tandai relasi yang belum punya constraint. |
| [`$vw-flowchart`](skills/vw-flowchart/SKILL.md) | Gambarkan alur checkout termasuk pembayaran gagal dan batas percobaan. |
| [`$vw-mindmap`](skills/vw-mindmap/SKILL.md) | Susun mindmap strategi peluncuran produk dengan cabang yang dapat dilipat. |
| [`$vw-product-map`](skills/vw-product-map/SKILL.md) | Bahas MVP checkout, lalu petakan epic, feature, user story, dan task. |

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

- **Hosted document.** Read the latest server revision and fingerprint with `get_document`. Pass `patch`, the outer `documentId`, the server revision as the decimal-string `expectedRevision`, and a unique `clientMutationId` to `preview_canvas_patch`. Apply with the same arguments. On a revision conflict, reread the document and preview a revised patch with a new mutation ID. [Hosted MCP reference](skills/visual-workspace/references/hosted-operations.md)

To reset a route, send `connector.routing` with the connector ID and `"routing": "orthogonal"`, omitting `route`. Re-read the context or use `check_canvas` after applying. For visual verification, use hosted `get_canvas_render`.

## Validate

```sh
npm run typecheck
npm run lint
npm run schemas:check
npm test
npm run build
npx playwright install chromium
PLAYWRIGHT_HOSTED_URL=http://127.0.0.1:8080 npm run test:browser
```

Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use a compatible system Chromium. Hosted browser tests require `PLAYWRIGHT_HOSTED_URL` pointing at a running API and PostgreSQL stack. The active browser suite covers authenticated hosted flows; historical local-only browser cases remain in `tests/` for migration and are not selected by `playwright.config.ts`. Only the explicit **Import local board** action reads the old browser database. See [Roadmap](docs/ROADMAP.md), [Phase 4](docs/PHASE-4.md), [Phase 7.1](docs/PHASE-7.1.md), [Phase 7.2](docs/PHASE-7.2.md), [Phase 5.1](docs/PHASE-5.1.md), [Phase 5.1-R](docs/PHASE-5.1-R.md), [Phase 5.2](docs/PHASE-5.2.md), [Phase 5.2-R](docs/PHASE-5.2-R.md), and [Phase 7.3–7.4](docs/PHASE-7.3-7.4.md) for editor controls, command/patch contracts, composition capabilities, live MCP integration, and limitations.
