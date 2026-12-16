# Phase 4 — Core editor and engine improvements

## Editor workflow

- Right-click empty canvas to add a root at the pointer, paste a copied selection, select all, fit the board, or lay it out. The toolbar provides node creation, layout, tool switching, and focus.
- Right-click a node for hierarchy actions. **Move to parent** starts a mode where you can click a new parent or drag the subtree root onto it. A normal drag only changes position. Reparenting preserves relationships, coordinates, and nested collapse state. Use **Detach subtree** to create an independent root.
- **Delete selected, keep children** reparents surviving children to their nearest surviving ancestor or promotes them to roots. **Delete entire subtrees** removes descendants and their incident connections. Both are undoable.
- Node and subtree duplication remap internal relationships and collapse state. Sibling order is structural and takes effect on the next applicable layout. The multi-selection menu supports duplicate, align left, scoped layout, and delete.
- Select a relationship to edit its title and style. Select a node or link, then click Notes in the toolbar or press M to edit its Markdown note. Notes also opens from the context menu. Right-click a line, title, or note to access routing, reconnect, reverse, and deletion. Drag the title along the line. To place a relationship note independently, open Notes and choose Show note on canvas, then drag its header. Enable **Edit path** for the control point. Add waypoints using the context menu and right-click a waypoint to remove it. **Reset routing** clears manual geometry and label/note offsets.
- Layout scopes include the whole board, the selected node's containing tree, the selected subtree, and selected nodes. Root and subtree layouts anchor the root. Drawings stay in place. Layout follows structural edges and supports all four cardinal directions and adjustable spacing.

## Canvas controls

Hover or keyboard-focus a node in Select mode to reveal add-child on the right, add-sibling above and below, and the parent grip on the left. Drag the grip to a new parent to reconnect the whole subtree while preserving coordinates. Click the grip to choose a parent by clicking a node. Change or reset a node accent in its context menu. Child links show a compact label that opens an editor on click. Relationship labels use a compact card on the line, including when manually positioned. Default nodes use a neutral style; custom node colors remain visible.

During a node drag, the controlled canvas preserves React Flow handle measurements. Hierarchy handle directions and automatic route choices stay fixed until drop. Connected lines follow their nodes during the gesture. The autosave indicator uses a dedicated header column.

## Architecture

The Zod document format is version 2. Pure modules handle hierarchy operations, validation, undo snapshots, and relationship geometry. A Zustand store owns the document history and interaction state. React Flow renders a projection of that state and remains the shared viewport for nodes, links, and ink.

Dexie stores the current board and viewport in IndexedDB. On first open, the app validates and migrates a version-1 POC board from localStorage. The original storage value stays available as a backup. Invalid documents surface a save-paused status and remain untouched. No account or remote service is required.

Committed drags and layout changes create one history entry each. Text changes in one field focus session share one entry. Temporary pan, focus, selection, and viewport movement stay outside document history. The layout adapter runs ELK in an on-demand worker and discards results if a newer layout, node drag, or board mutation invalidates the calculation.

Routing offsets are stored relative to the current path or the segment between endpoints. This keeps edits useful when endpoints move. Temporary proxy edges preserve the original endpoints and geometry in storage and use automatic routes while projected. The router gives parallel edges separate lanes and scores path and label candidates against node/label bounds. Manually placed items remain where the user put them.

## Dependencies

New direct versions are pinned. npm metadata reports MIT for Zustand 5.0.8 and Radix Context Menu 2.2.16 and Tooltip 1.2.8. Dexie 4.2.1 uses Apache-2.0. ELK.js 0.11.0 uses EPL-2.0. Radix and Zustand accept the existing React 19 versions. ELK runs as a browser worker with Vite. Keep applicable license notices with redistributed artifacts. The existing React Flow, Marked, Zod, and perfect-freehand stack remains in place.

## Validation

TypeScript strict checking, ESLint, 12 domain tests, 11 Playwright tests in desktop Chromium, and the production build passed. The production preview also opened successfully and exercised the keyboard context menu, manual routing, and ELK layout while capturing screenshots. Browser coverage exercises hierarchy creation and editing, deliberate drag reparenting, cycle rejection, routing gestures and proxy behavior, scoped ELK layout, migration, shortcuts, undo, and existing canvas interactions. Domain tests also verify invariants, route offsets, and validation.

## Known limitations and deferred scope

- Automatic routing uses sampled path and label bounds. Dense scenes can still overlap, especially independently positioned notes, manual routes, and collapsed proxy bundles. Waypoints use segmented paths. Routing is recalculated during node movement, and large-board rendering performance remains unmeasured.
- Editor copy and paste use an in-memory board selection. System clipboard interchange and importing or exporting boards are later work. Grouping, shape tools, workspace and board management, sync, and authentication are outside this phase.
- Dexie storage is local to a browser profile and origin. Concurrent tabs can overwrite each other's saves, and IndexedDB is not a backup. Firefox, mobile, pen input, and assistive technology combinations remain unverified.
- The production build reports ignored client directives from dependencies and a bundle-size warning for the main editor chunk. ELK's separate worker downloads when layout is used.
