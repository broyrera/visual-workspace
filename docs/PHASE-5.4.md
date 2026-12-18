# Phase 5.4 — Advanced connector routing

## Canvas interaction

Select a line or relationship to show its route handles. Drag a horizontal segment vertically or a vertical segment horizontally. Pull a straight connector from its midpoint to create a detour. Hold Shift when starting a segment drag to insert a detour within that segment. Drag a diamond-shaped corner handle to reposition a bend. Double-click a connector's path or choose **Add bend** from its context menu. Right-click a corner and choose **Remove bend**. In a manual orthogonal path this may remove a pair of bends or replace a corner with the opposite elbow to preserve right angles.

Endpoint handles move, detach, or reconnect the connector. Drop on a shape perimeter or ERD column to attach. Hold Alt to suppress attachment snapping. The canvas **Snap to grid** control snaps bend and free endpoint drags to the 22-unit grid. Escape cancels an in-progress edit. A completed drag commits one undoable change. Use **Reset to automatic** in the routing menu to discard manual bends while keeping labels, stroke, markers, and relationship semantics. The inspector exposes sharp or rounded corners and the corner radius.

## Geometry and compatibility

The five routing modes are straight, curved, automatic orthogonal, manual orthogonal, and freeform polyline. Historical `elbow` and `manual` values retain their rendering behavior. Historical `geometry.waypoints` remain offsets from evenly spaced interpolations between endpoint box centers. Editable routes store `geometry.route` with `sourceCenter`, `targetCenter`, and ordered world-coordinate `vertices` including both endpoint reference positions. Vertices describe the centerline before rounding. The renderer resolves attachments afresh and returns vertices and indexed segments, separate from its SVG path and label samples.

- When one endpoint moves or its node resizes, the engine recomputes its actual perimeter or column anchor and repairs the terminal leg. Interior vertices stay in world space wherever the route is still valid.
- Moving both endpoints by the same delta translates the route frame. The same rule applies when a group or container moves both endpoints. A move that affects only one endpoint keeps interior bends in place.
- Reconnecting repairs the route around the newly resolved anchor. Reversing a connector reverses the vertex order and swaps the endpoint reference centers.
- Duplicate, paste, and append place copied routes with their endpoints. Full exchange preserves the frame verbatim on replacement. Compact exchange exports positions when an explicit route needs them.
- Sharp corners use a radius of zero. Orthogonal routing defaults to an 8-unit corner radius. Rounding affects drawing only.

Automatic orthogonal routing uses bounded, deterministic candidate channels and a 12-unit clearance when space allows. It avoids visible unrelated obstacle shapes through the canvas spatial index. Container interiors are available for routing. Crowded diagrams can still have crossings or use a fallback with lower clearance. Manual routes retain their placement when unrelated shapes move.

## Agent editing

Read `get_canvas_capabilities` for connector-routing support. Inspect `get_canvas_context` with geometry included or read the document state. Context includes a resolved world-space frame for visible straight and editable polylines. Hosted resolution uses canonical node sizes. Use v2 patch operation `connector.routing` with a connector ID and `routing` value. To edit bends, submit the revised ordered `route.vertices` with its two reference centers in the same operation. Omitting the frame when entering a manual mode seeds one from the current geometry. Setting `routing: "orthogonal"` resets manual geometry. Keep the existing connector ID and attachment specs. Use `connector.setEndpoint` for intentional attachment changes.

Preview a patch before applying it. Hosted edits use the existing expected revision, mutation receipt, and collaboration notification path. Local edits use the existing browser transaction and undo stack.

## Limits

Structural hierarchy links retain their hierarchy renderer. Connector routing avoids nodes on a bounded search and does not perform global connector-crossing optimization. Explicit routes support up to 256 vertices.
