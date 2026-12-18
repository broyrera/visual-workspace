# Composition & Layout Guide

## 1. Frame Grouping, Spacing & Edge Label Clearance

- Wrap every logical diagram in an outer Frame (`kind: "container"`, e.g. `frame-<topic>`) with `parentId` on its top-level stages/nodes so `get_canvas_render({ scope: "selection", entityIds: ["frame-<topic>"] })` captures the whole diagram in one PNG.
- Leave at least **160–220 px horizontal gap** between stage containers (and **120–180 px** between connected nodes) when edges carry labels (`Brief konten`, `Ya, siap`, `POST /oauth/token`).
- Leave at least **90–120 px vertical gap** between stacked sibling cards so edge label pills never touch card borders.
- For `cylinder` and `diamond` shapes, add generous vertical/horizontal size margin so titles and bullets stay well clear of curved caps and slanted corners.
- Route backward/feedback loops (`Revisi`, `Perbarui ide`) through clean outer channels (below/above/outside containers) using explicit custom ports or `manual-orthogonal` routes instead of cutting across sibling containers.
- When placing children inside a `container`:
  - Reserve **72–96 px at the top** for the container title (and description body if present).
  - Keep at least **32–44 px padding** on the left, right, and bottom edges.
  - Or run `composition.fitContainer` in a patch after positioning children.

## 2. Layout Scope Discipline

- Use `layout_canvas` with `scope: "container"` or `scope: "selection"` when refining one section of a populated board.
- Avoid running `scope: "board"` on a mixed-diagram workspace unless the user explicitly asks to rearrange everything.
- Remember `layered` respects `forward` and `reverse` semantic edges, while `undirected` / `bidirectional` edges do not force rank order.

## 3. Remediating `check_canvas` Diagnostics

| Diagnostic Code | Recommended Fix |
| --- | --- |
| `overlapping_entities` | Move one entity apart with `entity.move` or run scoped `layout_canvas` with larger `spacing` / `levels`. |
| `clipped_child` | Run `composition.fitContainer` on the parent container or nudge the child below the container header. |
| `content_overflow` | Switch `sizing.mode` to `"fixed-width"` (automatic height) or increase `size.width` / `size.height`. |
| `unlabeled_connector` | Add a concise `title` via `connection.update` if the relationship meaning isn't obvious. |
| `excessive_density` | Group related nodes into a container or increase spacing between dense clusters. |
