# Architecture v0.1

See [Phase 4](PHASE-4.md) for the current implementation of the editor, routing, layout, and storage. [Phase 4.1](PHASE-4.1.md) records the current projection caches, visibility trade-offs, performance measurements, and reliability tests. [Phase 4.2](PHASE-4.2.md) records geometry-based viewport rendering and the production benchmark. The original proposal follows.

## Engine boundaries

The version-2 board remains the canonical document. In-memory indexes hold structural parents, children, visible representatives, counts, and projected incident links. A per-canvas projection cache owns stable React Flow objects and the committed route plan. During dragging it updates only affected routes without rescanning obstacles. A worker calculates ELK layout and its result is checked against current board state and external placement obstacles.

Viewport rendering uses world-coordinate grids for card and connection bounds. React Flow mounts the retained cards and supplies the transform. A shared SVG in the same viewport draws routed connections independently of endpoint card mounting. Logical projection and board-level actions remain complete. A compact minimap separately aggregates logically visible cards and ink from committed board geometry.

IndexedDB schema version 2 adds recovery records independently of the board format version. The autosave queue tags each write with the last observed revision and uses a transaction to reject stale canonical updates. Conflicted drafts remain separately downloadable.
## Proposed stack
React + TypeScript + Vite; @xyflow/react (React Flow) for viewport and custom nodes/edges; SVG + perfect-freehand for drawing; optional Rough.js; ELK.js for scoped layout; Zustand for state; Dexie/IndexedDB for persistence; Zod for schema validation; Tailwind + shadcn/ui + Lucide; Vitest and Playwright. PWA after core validation. Verify current licenses before adoption; avoid tldraw licensing dependency. No server required.

## Domain model (conceptual)
```ts
type Point = { x: number; y: number };
type Element = { id: string; kind: 'node'|'rectangle'|'ellipse'|'diamond'|'text'|'sticky'|'stroke'|'image'; position: Point; width: number; height: number; zIndex: number; title?: string; notes?: string; data: unknown };
type Connection = { id: string; kind: 'hierarchy'|'relation'|'connector'; sourceId: string; targetId: string; category?: string; title?: string; notes?: string; style: { pattern: 'solid'|'dashed'|'dotted'; routing: 'straight'|'curve'|'elbow'; color: string; width: number; arrows: 'none'|'end'|'both' } };
type Board = { schemaVersion: number; id: string; title: string; elements: Element[]; connections: Connection[]; viewport: {x:number;y:number;zoom:number}; view: {collapsedNodeIds:string[]; collapsedNoteIds:string[]; pinnedNoteIds:string[]} };
```
Replace unknown payloads with discriminated Zod schemas before persistence. Hierarchy is derived from structural edges, not duplicated in node records. Use adjacency indexes for traversal. Validate unique IDs, existing endpoints, one structural parent, acyclic hierarchy, finite coordinates and supported schema version. Store freehand points in element-local coordinates. Keep focus, hover, tool and selection transient. React Flow is an adapter, not canonical storage.

## Suggested modules
```
src/
  app/             # workspace shell
  domain/          # board schema, commands, validation
  engine/
    hierarchy/     # parent/child indexes, counts, collapse
    relations/     # adjacency, notes, proxy edges
    focus/         # one-hop projection
    layout/        # ELK adapter
    history/       # reversible commands / transactions
  canvas/          # React Flow adapter, custom nodes and edges
  drawing/         # tools, strokes, shapes, hit testing
  storage/         # Dexie, migrations, import/export
  state/           # Zustand document and interaction stores
  ui/              # toolbar, inspector, board list, theme
```
Keep modules minimal until needed. Use pure functions for graph operations; derive visible projection from document + collapse + focus state. Never mutate original endpoints for proxies. Layout uses hierarchy only by default. Batch drag/stroke operations into single history transactions. Debounce autosave; serialize writes and surface errors. Validate imports before transaction commit. Use versioned migrations and backup/export before destructive migrations.

## Proof of concept gate
Build a single seeded board: root with children and grandchildren, second tree, dashed cross-link with editable notes, freehand tool. Demonstrate recursive collapse with nested state restoration; correct direct/total counts; edge click endpoint focus; modifier-click one-hop focus; shared pan/zoom and drag for graph and strokes; pointer input does not accidentally pan while drawing. Test at multiple zoom levels. Record known failures and license checks. If React Flow drawing integration is awkward, compare a custom SVG/Konva viewport or Excalidraw-based approach before committing. Do not stack two independent viewport engines.

## Tests
Unit: cycle rejection, counts, nested visibility, proxy mapping, focus adjacency, undo and schema validation. Integration: save/reload, invalid import, migrations. E2E: keyboard shortcuts, collapse controls, notes editing, drawing and coordinate alignment. Benchmark a synthetic large board (proposed 500–1000 nodes); report actual timings rather than promise a target.

## Deployment
Static build, optional Vercel preview, local browser data stays local to origin/profile. Offline app shell caching for PWA phase. No backend. Tauri desktop is a future option, not a dependency.
