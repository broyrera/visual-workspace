# Composition & Layout Guide

## 1. Spacing & Edge Label Clearance

- Leave at least **120–180 px horizontal gap** between connected nodes when edges carry short labels (`Yes`, `No`, `Auth`), and **180–240 px** when edges carry endpoint paths or phrases (`POST /oauth/token`, `Publish OrderCreated`).
- Leave at least **70–100 px vertical gap** between stacked sibling cards so connectors and headers breathe cleanly.
- When placing children inside a `container`:
  - Reserve **64–96 px at the top** for the container title (and description body if present).
  - Keep at least **28–36 px padding** on the left, right, and bottom edges.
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
