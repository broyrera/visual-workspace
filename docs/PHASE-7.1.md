# Phase 7.1 — Interoperability Foundation

Phase 7.1 introduces persistent document identity, revision and SHA-256 fingerprint separation, canonical validation with structured errors, persistent expanded-note visibility (`openNotes`), lossless and compact JSON exchange, scoped context export, an asynchronous exchange compiler with an injectable `LayoutProvider`, and machine-readable JSON Schemas.

## Identity, Metadata, and Revision Separation

`DocumentMetadata` (`id`, `title`, `createdAt`, `updatedAt`) is stored alongside `board` and `viewport` in IndexedDB and in-memory history (`DocumentState`), separated from the internal Dexie key (`local-board`):

- **Document identity (`metadata.id`)**: Portable `crypto.randomUUID()` generated on board creation or migration of pre-7.1 IndexedDB records lacking `metadata`. Persists across reloads without regenerating on startup.
- **Storage revision (`storageRevision`)**: Integer revision on the Dexie `boards` row used exclusively for cross-tab conditional write checks (`saveBoard`) and recovery backups (`saveRecoveryBackup`).
- **Editor revision (`editorRevision`)**: In-memory revision string (`rev-N`) incremented on committed edits, text edits, renames, undo, redo, and imports. Used by `prepareImport` and `executeImportCommit` to prevent stale previews from overwriting newer edits.
- **Content fingerprint (`computeBoardFingerprint`)**: Deterministic SHA-256 hex digest over canonicalized `Board` JSON (`canonicalJson`: object keys sorted lexicographically, `undefined` properties omitted, array order including node and sibling connection order preserved, `-0` normalized to `0`). Excludes `viewport`, `metadata.updatedAt`, `storageRevision`, `editorRevision`, and transient UI state (`focus`, `selected`, `tool`). Computed on demand at export/import boundaries, never during drag frames or keystrokes.

### Identity rules across operations

- **Creating a new document** (fresh board or replacing with a `CompactExchange`): generates a new `metadata.id`, sets `createdAt` and `updatedAt`, and sets `title`.
- **Restoring a lossless export (`FullDocumentExport`, `replace` mode)**: preserves the exported `metadata.id`, `metadata.title`, `createdAt`, and `updatedAt`.
- **Appending imported content (`append` mode)**: preserves the receiving document's `metadata.id`, `metadata.title`, and `createdAt`, and updates `updatedAt`. Colliding incoming IDs are remapped deterministically (`id-2`, `id-3`, ...) without modifying existing entities.
- **Future document duplication (Phase 6)**: will duplicate content with a new `metadata.id`, fresh timestamps, and a suffixed title.

## Exchange Formats and Schemas

Envelope versions are independent from canonical `Board` (`version: 2`):

- **`schemas/document.schema.json` (`visual-workspace-document`, version `1`)**: Lossless export wrapping `metadata`, SHA-256 `fingerprint`, `exportedAt`, canonical `Board` v2, and optional `viewport`. Preserves IDs, positions, hierarchy, relations, notes, styles, manual routing geometry, strokes, `collapsed`, and `openNotes`.
- **`schemas/exchange.schema.json` (`visual-workspace`, version `1`)**: Compact AI exchange format (`title?`, `direction?`, `nodes`, `relations?`). **Not lossless**: omits freehand `strokes`, manual connection `geometry`, hierarchy link labels/notes, `openNotes`, and `viewport`. Preserves stable IDs, sibling order, multiple roots, optional explicit `position`, `tone`/`color`, `collapsed`, and semantic relations.
- **`schemas/context.schema.json` (`visual-workspace-context`, version `1`)**: Scoped export for `board`, `selection`, `subtree`, or `neighborhood` (`1-hop`). Includes `documentId`, `title`, SHA-256 `fingerprint`, `nodes` with local `childCount`/`descendantCount`, internal `relations` with both endpoints inside scope, and `boundaryConnections` describing structural and semantic links crossing the scope boundary without dangling internal references. Supports `includeNotes` and `includeGeometry` options.

### Semantic invariants not expressible in JSON Schema

JSON Schema validates structural shapes, types, strict keys (`additionalProperties: false`), finite numbers, and pattern formats. `validateBoard` (`src/domain.ts`) and `compileExchange` (`src/exchange.ts`) additionally enforce:

1. Input size limit (`MAX_DOCUMENT_BYTES = 10 MiB`) prior to JSON parsing.
2. Globally unique IDs across `nodes`, `connections`, and `strokes` (`duplicate_id`).
3. Existing endpoints on all connections (`missing_endpoint`) and existing parents on compact nodes (`unknown_parent`).
4. At most one structural `hierarchy` parent per node (`multiple_parents`).
5. Acyclic structural `hierarchy` graph (`hierarchy_cycle`), while permitting cycles in semantic `relation` links.
6. Valid `collapsed` node references and `openNotes` relation references (`invalid_view_ref`).

## Compiler, Layout Provider, and Import Safety

- `compileExchange` accepts an injectable `LayoutProvider` (`compute(board, request, dimensions?, signal?) => Promise<LayoutPlan>`):
  - Browser UI uses `browserElkLayoutProvider` (existing ELK Web Worker in `src/layout.ts`).
  - Node tests and benchmarks use `createNodeElkLayoutProvider` (`src/elk-node.ts`).
  - When ELK is unavailable or throws a non-abort runtime error, `deterministicTreeFallback` places unpositioned nodes and explicitly sets `usedFallbackLayout: true` with a `layout_fallback` warning. Cancellation via `AbortSignal` always rejects without falling back.
  - Note: ELK's `considerModelOrder` / `forceNodeModelOrder` options are applied for trees/subgraphs up to 250 nodes; larger connected single trees omit model-order forcing after measurements showed 1,000-node ternary tree ELK runtime dropping from ~45–64 s to ~0.7 s.
- Explicit `position` values on compact nodes are preserved; in `append` mode, unpositioned nodes are laid out and shifted clear of existing board items and positioned incoming nodes using `BoxIndex`.
- `executeImportCommit` checks `documentId` and `editorRevision` before and inside an atomic Zustand `commitImport` state transition, revalidates the candidate board, requires `saveRecoveryBackup` to succeed before `replace` (aborting replacement on backup failure), commits as a single undoable history entry, and schedules persistence.

## Resolved `openNotes` Visibility Inconsistency

Previously, `board.openNotes` was validated in `domain.ts` and maintained by `commands.ts`, while `workspace.tsx` used transient React state (`notePreview`) for `"Show note on canvas"`. Expanded relationship note visibility now reads from and toggles `board.openNotes` via `change()`, making expanded notes undoable, persistent across reloads, and faithfully preserved in lossless exports.

## Remaining UI-Coupled Mutation Paths (Deferred to Phase 7.2)

Per the Phase 7.1 scope, editor interactions outside `commands.ts` and `executeImportCommit` were not refactored into a unified command union yet. In `src/workspace.tsx`, node/stroke drag commits, node rename/color/notes edits, relationship `editLink`/`editText`, collapse toggles, `Drawing` stroke commits, and layout position commits still use inline `change()` / `editPresent()` updates and will be unified in Phase 7.2.

## Verification and Benchmarks

- `npm run typecheck`, `npm run lint`, `npm run schemas:check`, `npm test` (27 unit tests), `npm run build`, and `npm run test:browser` (31 Chromium Playwright tests, including `tests/exchange.spec.ts`) all passed after the final edit.
- Production benchmark (`benchmarks/exchange.mjs` against `vite preview` + headless Chromium at `1440x900`, seed `410` from `benchmarks/fixture.mjs`, single run per size):

| Metric | 100 / 30 | 1,000 / 300 | 5,000 / 1,500 |
|---|---:|---:|---:|
| Full JSON bytes | 37,876 | 381,932 | 1,938,957 |
| Compact JSON bytes | 13,366 | 137,258 | 703,762 |
| JSON parse, ms | 0.4 | 3.8 | 17.3 |
| Schema validation, ms | 12.9 | 17.3 | 42.2 |
| Semantic validation, ms | 2.2 | 7.2 | 19.2 |
| SHA-256 fingerprint, ms | 1.5 | 11.6 | 50.6 |
| ELK layout (Node), ms | 253.5 | 417.7 | 1,266.1 |
| Compact compile total, ms | 257.6 | 429.0 | 1,332.4 |
| In-memory import commit, ms | 1.9 | 4.5 | 27.3 |
| Browser import-to-canvas ready, ms | 112.2 | 207.6 | 486.6 |
| Mounted React Flow nodes after import | 34 | 50 | 50 |
| DOM elements after import | 539 | 756 | 761 |

## Known Limitations

- Single-board IndexedDB slot (`local-board`) remains in use until Phase 6; `replace` import backs up the prior board to IndexedDB's `recovery` table rather than creating multiple switchable boards.
- Firefox, mobile viewports, and live external MCP transport remain outside Phase 7.1 scope.
- `vite build` continues to emit Rollup `"use client"` ignored-directive notices from dependencies and a chunk-size warning for the main editor bundle (`766.56 kB` / `246.71 kB` gzip) and ELK worker (`1,613.73 kB`).
