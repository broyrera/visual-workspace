# Visual Workspace — PRD v0.1

> Historical MVP requirements. The current product uses authenticated hosted workspaces and PostgreSQL as its document source of truth. See the [fully hosted transition](FULLY-HOSTED-TRANSITION.md) for the removal of local editing and browser document storage.
## Vision
A personal, offline-first visual knowledge workspace combining flexible mindmaps, graph relationships and simple Excalidraw-like drawing in one infinite canvas. Useful for brainstorming, repository mapping, system architecture and personal notes. Simple visually, deep informationally. No separate editing modes or canvases required for different object types; tools may change interaction behavior.

## Scope
P0: canvas pan/zoom, selection, dragging, hierarchy, cross-links, relationship notes, collapse, one-hop focus, dark interface, local boards and autosave, basic drawing. P1: richer drawing, search, filters, export PNG/SVG, Markdown node notes, PWA installation. JSON import/export is foundational for backups and agent interoperability. No accounts, collaboration, backend, AI API integration or cloud sync in MVP.

## Functional requirements and acceptance criteria
### Canvas
- Multiple independent mindmaps, free nodes, text, shapes and drawings coexist in one viewport. Connect arbitrary supported objects. Pan, zoom, drag and select without coordinate drift. Support multi-selection and deletion with undo.
### Hierarchy
- Parent-child edges form a forest: at most one structural parent per node; no structural cycles. Relational edges never affect hierarchy or descendant counts.
- Add child/sibling, detach and reparent; reject cycles. Manual placement remains possible. Explicit auto-layout applies to selected tree/subtree only; preserve unrelated objects.
- Each node with children displays a persistent boxed +/- control at the outgoing branch side, with direct-child/total-descendant counts. Example + 3/24. Leaf nodes have no hierarchy control.
- Collapse hides every structural descendant and its hierarchy edges, not a list inside the parent box. Expand restores prior positions and nested collapse states. Counts include hidden descendants. No automatic repositioning of other branches by default.
### Relationships
- Cross-links within or across mindmaps, including cycles. Optional custom category, title and Markdown description/notes explain why the relationship exists. Suggested categories: related, references, depends_on, implements, contradicts. Support solid/dashed/dotted, straight/curved/elbow, color, thickness and arrow direction independently of category.
- Click a relationship: highlight its two endpoints and edge, dim unrelated objects, show its title and notes. Notes have a visible boxed +/- control; collapsing notes does not remove the relationship. Proposed optional pinning and minimal/title/expanded display modes.
- Hidden endpoints: proposed proxy edge to nearest visible ancestor, preserving original IDs and notes; aggregate duplicate proxies without losing access to individual relations. Internal hidden relations may be omitted until expansion. No silent rewiring.
### Neighborhood focus
- Modifier + node click highlights selected node, direct parent, direct children, directly related neighbors (incoming/outgoing), and incident edges only. Not recursive. Unrelated objects dim, remain in place. Escape or empty canvas clears focus. Normal click selects normally. Do not auto-expand collapsed branches; show visible proxy where applicable. Focus is transient and excluded from undo history.
### Drawing
- Basic rectangles, ellipses, diamonds, lines/arrows, text, sticky notes and freehand strokes. Shared coordinate system, selection, drag, resize, deletion and layering. Grouping and image insertion may follow. Clean style default; optional hand-drawn rendering. No advanced illustration suite.
### Workspace and data
- Create, rename, open and delete boards; confirm destructive actions. Local persistence, autosave status, reload restores document, viewport and collapse state. JSON export/import with schema validation and versioning; invalid import leaves existing board untouched. Provide backups because browser storage can be cleared. Undo/redo for document edits including collapse, not focus or viewport movement.

## Release acceptance
One board containing two trees, cross-links with notes and freehand strokes can be edited, collapsed, focused, saved, reloaded and exported/imported without loss of data. Keyboard and pointer interactions remain predictable. Test on desktop Chromium and Firefox; mobile editing is not required for MVP.

## Open decisions
Exact keyboard bindings, proxy-edge presentation, notes pinning, layout behavior beyond default, drawing feature depth and performance targets require review. Priorities and name are provisional.
