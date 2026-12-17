# Phase 7.3–7.4 — Live Canvas & AI Visual Reasoning MVP

## Overview

Phase 7.3–7.4 connects external MCP-compatible AI agents directly to a running Visual Workspace browser canvas over an authenticated localhost WebSocket bridge, paired with a portable Visual Reasoning agent skill and ready-to-use explanatory examples.

The active browser canvas remains the single authoritative document state. All agent mutations pass through the existing Phase 7.1/7.2/5.1/5.2/5.2-R transaction, validation, undo/redo, backup, and IndexedDB persistence pipeline.

## Architecture

```text
AI Agent (MCP stdio client)
  └─ server/mcp-server.ts (McpServer + StdioServerTransport)
       ├─ server/tools.ts (8 MCP tools + 4 JSON Schema resources)
       └─ server/canvas-bridge.ts (127.0.0.1 WebSocket, origin + token auth)
            └─ src/integration/bridge-client.ts (auto-reconnect + state sync)
                 └─ src/integration/canvas-actions.ts (CanvasActionAdapter)
                      └─ Zustand EditorStore → ReactFlow/SVG + SaveQueue/IndexedDB
```

## Implemented Components

- **Bridge Protocol (`src/integration/bridge-protocol.ts`)**: Versioned Zod schemas for `hello`/`welcome`, `state_update`, `request`/`response`, `agent_status`, and localhost origin validation.
- **MCP Companion Server (`server/mcp-server.ts`, `server/canvas-bridge.ts`, `server/session-manager.ts`, `server/tools.ts`)**:
  - Localhost-only (`127.0.0.1`) WebSocket server with `Origin` validation and timing-safe pairing token check.
  - Exposes 8 MCP tools: `get_canvas_state`, `get_canvas_context`, `import_diagram`, `apply_canvas_patch`, `layout_canvas`, `focus_canvas`, `check_canvas`, `get_canvas_capabilities`.
  - Exposes 4 generated JSON Schema MCP resources (`visual-workspace://schemas/{document,compact-exchange,patch,context}`).
- **Browser Adapter & Status UI (`src/integration/canvas-actions.ts`, `src/integration/bridge-client.ts`, `src/integration/bridge-context.ts`, `src/integration/integration-status.tsx`)**:
  - Compact topbar status pill (`Agent offline`, `Connecting…`, `Agent connected`, `Agent editing…`, `Bridge error`) with pairing popover and copyable MCP config.
  - Supports `?bridgeToken=...&bridgePort=...` quick-pair URL (immediately strips token from browser URL).
  - Enforces `expectedRevision` conflict detection, `activeInteraction` guards, `confirmReplace: true` + mandatory recovery backup on replace, and `confirmDestructive: true` on broad deletions.
- **Google Antigravity Setup (`scripts/setup-antigravity.mjs`)**:
  - `npm run setup:antigravity` verifies `server/mcp-server.ts` with the absolute Node binary (`process.execPath`), detects `~/.gemini/config` and `~/.gemini/antigravity`, backs up existing `mcp_config.json` before modifying, preserves all existing MCP server entries, installs `skills/visual-workspace/` globally to `~/.gemini/config/skills/visual-workspace/`, and is strictly idempotent.
- **Visual Reasoning Skill (`skills/visual-workspace/`)**:
  - `SKILL.md` + `references/{visual-reasoning,canvas-operations,composition-guide,examples}.md`.
- **AI Explanation Examples (`examples/ai-explanations/`)**:
  - `technical-concept.json` (Database Transaction Isolation Levels — mixed density)
  - `system-architecture.json` (Event-Driven Order Processing)
  - `decision-flow.json` (Production Incident Triage)
  - `business-brainstorming.json` (B2B SaaS Growth Strategy)

## Verification Results

- `npm run typecheck`: Passed (0 errors)
- `npm run build`: Passed (Vite production bundle built cleanly)
- `node --experimental-strip-types --test src/integration/live-canvas-bridge.test.ts`: 3/3 passed (origin check, token auth, disconnected errors, all 4 AI explanation examples, replace/revision/interaction guards, undo)
- `npx playwright test tests/live-mcp-smoke.spec.ts`: 1/1 passed (real MCP stdio client + live Chromium browser: disconnected check, quick-pair URL, live `import_diagram`, live incremental `apply_canvas_patch`, stale revision rejection, `Ctrl+Z` undo, `Ctrl+Shift+Z` redo, and IndexedDB reload persistence)

## Known Limitations (MVP)

- Single-machine localhost only (`127.0.0.1`); remote access and multi-user collaboration are out of scope.
- No visual screenshot inspection loop yet (deferred to Phase 7.5).
- Multiple paired browser tabs are tracked by `SessionManager` (defaulting to the most recently connected tab), with optional `sessionId` targeting, but there is no multi-tab picker UI yet.
- Pairing token is stored in `localStorage` on the local origin for convenience across reloads; restarting the MCP server generates a fresh token unless `VISUAL_WORKSPACE_BRIDGE_TOKEN` is explicitly set.
