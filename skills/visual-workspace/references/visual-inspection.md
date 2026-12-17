# Visual inspection

Read `get_canvas_context` for intent, content, IDs and relationships. Create or edit the visual through `import_diagram` or `apply_canvas_patch`. Use `check_canvas` for structured diagnostics and `get_canvas_render` when the image can inform a design decision.

The tool returns PNG image content and JSON metadata containing the document ID, editor revision, world-space bounds, image dimensions, and partial/downscaled flags. Compare the reported revision with the revision you intended to inspect. Read current context again if edits intervened.

| Scope | Use |
| --- | --- |
| `viewport` | Inspect the current visible area and its zoom. This is the default. |
| `board` | Check overall reading order, layout and density. |
| `selection` | Inspect selected objects. Pass `entityIds` to target known objects directly. |
| `region` | Inspect a world-space crop using `region: { x, y, width, height }`. Use geometry from context to locate it. |

For a detailed crop, call `get_canvas_render` with `{ "scope": "selection", "entityIds": ["policies", "members"], "maxWidth": 1200 }`. For a region, include both position and size in canvas world units. Set `background: false` for transparency. The maximum image dimensions are 2048 × 2048. If detail is too small or a scope exceeds the capture limit, request a smaller region or selection.

Look for clipping and overflow, overlapping nodes, excessive whitespace, poor reading order, avoidable edge crossings, ambiguous labels, ERD edges that miss their rows, inconsistent hierarchy, and density that obscures meaningful detail. Check the structured data before assuming a detail is missing because it is absent at the current zoom.

Use a narrow, revision-checked patch to address the issues that matter. Preserve meaningful content, stable IDs and unrelated work. Keep autonomous refinement to one or two meaningful passes unless the user asks for more. Skip rendering after trivial edits. If the MCP client cannot present image content, use context and diagnostics and state that the visual result was not inspected.
