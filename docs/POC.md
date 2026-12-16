# Visual Workspace proof of concept

## Scope demonstrated

Product foundations is a single seeded board with two trees, a cross-tree relationship, and a drawing tool. React Flow supplies one viewport for graph elements and SVG ink. Freehand points are converted from screen coordinates at input time and stored relative to the stroke origin. Strokes become draggable elements in that viewport. Drawing input captures its pointer and leaves the toolbar available.

Structural edges form the hierarchy. Collapse preserves positions and nested collapse choices. The branch controls always show direct and total descendant counts. Cross-links use original IDs in storage and temporarily project onto visible ancestors when their endpoints are hidden. Internal relationships hidden under the same ancestor are omitted until expansion.

Select a relationship to focus its endpoints and expose its inspector. Category, title, Markdown notes, line pattern, routing, color, thickness, and arrows are editable. A boxed toggle opens the notes on the edge. Ctrl or Command + click and the toolbar focus action highlight one-hop neighbors and incident edges. Focus and viewport movement are excluded from undo. Node drag, stroke drag and creation, collapse, and relationship edits use document snapshots for undo/redo.

## Technical trade-offs

- The board schema and graph logic are independent of React Flow. Zod validates versioned storage, IDs, endpoints, parent uniqueness, and structural cycles before using a saved document.
- Autosave writes to localStorage on committed changes and viewport movement. An unreadable saved payload is preserved and writes are disabled for that session. Cross-tab conflict handling, migrations, backups, and IndexedDB are deferred.
- Notes support Markdown formatting with escaped raw HTML and inert links and images. Every input change currently creates an undo entry. Grouping edits by field or typing session needs review.
- Coincident proxy edges keep separate IDs and notes, but can overlap. Aggregation, edge avoidance, and note-card placement need design review. Notes are anchored to the edge in canvas space and scale with zoom.
- The POC validates the seeded forest. Creation and reparenting of hierarchy nodes, shape tools, deletion, board management, import/export, and PWA behavior belong to later work. There are no backend services or accounts.
- Review keyboard bindings, note pinning, stroke hit regions, and the rendering library before expanding scope.

## Validation

- TypeScript strict checking, ESLint, six Node domain tests, and the Vite production build.
- Desktop Chromium 156 via Playwright. Two end-to-end scenarios cover link creation, inert note HTML, nested collapse, proxy presentation, one-hop focus, relationship focus and note editing, undo/redo, drawing at two zoom levels, graph and stroke drag, pan, and reload. Firefox, pen pressure, touch editing, and a formal accessibility audit were outside this check.
- A 1,000-node synthetic binary hierarchy with 490 visible nodes after collapse averaged about 1.08 ms per iteration across 200 iterations for hierarchy indexing, visibility and edge projection, descendant counts, and one-hop focus on this cloud instance. This measures domain calculations only. Browser rendering and input latency at scale remain unmeasured.
- Vite reports that it ignores React Flow's module-level `use client` directive in the static build. The build completes.

## Dependency licensing

Direct dependencies are pinned, with transitive versions locked by npm. Package metadata reports MIT for React, React DOM, React Flow, perfect-freehand, Zod, Marked, and Vite. Lucide React reports ISC and the self-hosted Inter font reports OFL-1.1. TypeScript and Playwright report Apache-2.0. ESLint, typescript-eslint, and the React and Node type packages report MIT.

Installed transitive dependencies on this Linux instance report MIT, Apache-2.0, ISC, BSD-2-Clause, BSD-3-Clause, or Python-2.0. Platform-specific optional packages absent from this instance were excluded. Preserve applicable license notices when redistributing the build.
