# Phase 7.5 — Visual Inspection and Feedback MVP

Pair the Live Canvas MCP server as usual and call `get_canvas_render` with `{"scope":"board"}` or `{"scope":"viewport"}`. Use `selection` with object IDs or `region` with world-space bounds for readable details on large boards. The response contains an MCP PNG image block and a separate JSON metadata block.

The browser projects the committed revision into a temporary React Flow view with the editor's existing node renderers, viewport geometry and shared SVG edge layer. A pinned MIT-licensed `html-to-image` dependency rasterizes that view. This keeps capture independent of which objects are mounted in the live viewport. Scoped views use readable canvas detail settings, and viewport captures use the live zoom and bounds. The temporary view omits editing chrome and uncommitted gesture previews.

The browser limits images to 2048 × 2048, rejects scopes with more than 500 projected nodes and edges, and bounds rasterization time. Each browser accepts one capture at a time. Hidden and collapsed content follows the normal canvas visibility rules. Captures are read-only and require a connected browser session.

The Chromium smoke test pairs a real stdio MCP client, imports [Family Device Management](../examples/semantic/family-device-management.json), captures all four scopes, applies an incremental patch and checks that decoded pixels change. It also checks that rendering preserves revisions, selection, undo/redo availability and the live viewport. The installed Antigravity CLI required sign-in, so image presentation in Antigravity remains unverified. Other browser engines remain unverified.

See the [visual inspection skill reference](../skills/visual-workspace/references/visual-inspection.md) for the bounded feedback workflow.
