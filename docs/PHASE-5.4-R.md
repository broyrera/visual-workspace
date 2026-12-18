# Phase 5.4-R — Connector editing and custom ports

## Edit a route

Select the connector, then click a diamond to select its bend. Press Delete or Backspace to remove that bend, or right-click it and choose **Remove bend**. Escape clears bend selection. When removal needs an orthogonal repair, the engine shortens a local run of segments. A single elbow between diagonally offset endpoints is already minimal. Use **Reset to straight** if you want a direct diagonal.

Drag a segment or corner near an adjacent alignment to collapse a detour. The snap tolerance is measured in screen pixels. Shift-drag inserts a new detour. Segment handles recede when the path has several segments, then brighten near the pointer. The toolbar moves outside the route when space permits and hides during route dragging. Routing actions are available from the toolbar and connector menu.

- **Reset to automatic** switches to automatic orthogonal routing.
- **Reset to straight** switches to straight routing.
- **Remove all manual bends** clears explicit route, control, and waypoint geometry and keeps the current mode.

## Edit ports

Right-click a connectable object or open its inspector and choose **Edit ports**. Click its surface to add a perimeter port, or use a side button to add a midpoint port. Select a port to name it, set its direction, or delete it. Drag it along the object to reposition it. Escape or **Done** exits the editor.

Use the **Line** tool to snap to a port, or click two port dots in **Connect** mode. Ports store shape-relative coordinates. A perimeter port is projected onto the actual ellipse, diamond, rounded rectangle, or cylinder contour where applicable. Normalized ports can also be created through a patch. Moving, resizing, renaming, and duplicating objects preserve port identities within each object. Existing ERD columns keep their own IDs. Foreign keys still require column ports.

Before deleting a port, choose an automatic perimeter attachment or a compatible remaining port. Removing the port and reassigning its connectors is one transaction. Connector locks apply to reassignment.

## MCP and exchange

`get_canvas_capabilities` advertises the custom-port field and operations. Context lists entity `ports` and ERD `columnPortIds`. Use the following v2 patch operations through the normal preview and commit workflow:

| Operation | Fields |
| --- | --- |
| `port.upsert` | `entityId`, complete `port` with stable `id`, `position`, and optional name, direction, description |
| `port.delete` | `entityId`, `portId`, plus `replacement: {"mode":"auto"}` or `{"mode":"port","portId":"other"}` when attached |
| `connector.setEndpoint` | Connector ID, `handle`, and an endpoint with `anchor: {"mode":"port","portId":"port-id"}` |
| `connector.editRoute` | Connector ID and `edit: {"kind":"remove-bend","index":2}`, `{"kind":"simplify"}`, or `{"kind":"clear"}` |
| `connector.routing` | Connector ID and routing mode, such as `straight` or `orthogonal` for resets |

Full document and compact exchange retain ports and endpoint references. Local PNG region and selection inspection can show the port dots. Hosted edits use the existing revision-checked commit and collaboration paths.

Each supported object can have up to 48 custom ports. Port direction is advisory for connecting; it guides deletion replacement choices. A manual orthogonal route keeps terminal legs axis-aligned when an anchor changes.

## Browser evidence

- [Selected bend before Delete](evidence/phase-5.4r/bend-before.png) and [the simplified route after Delete](evidence/phase-5.4r/bend-after.png).
- [Two attached custom ports before moving the object](evidence/phase-5.4r/ports-before.png) and [the same attachments after moving and resizing the object and editing a port](evidence/phase-5.4r/ports-after.png).
