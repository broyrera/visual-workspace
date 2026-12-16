# Architecture

See [Phase 4](PHASE-4.md), [Phase 4.1](PHASE-4.1.md), [Phase 4.2](PHASE-4.2.md), [Phase 7.1](PHASE-7.1.md), [Phase 7.2](PHASE-7.2.md), and [Roadmap](ROADMAP.md) for the current implementation status and agreed evolution sequence.

## Current baseline (Phase 7.2)

- **Canonical document (`src/domain.ts`)**: Zod-validated version-2 `Board` (`nodes`, `connections`, `strokes`, `collapsed`, `openNotes`), `DocumentMetadata` (`id`, `title`, `createdAt`, `updatedAt`), and `Viewport`, kept independent of React Flow. `validateBoard()` and `decode()` enforce structural invariants (unique IDs across entities, existing endpoints, single structural parent, acyclic hierarchy, valid collapse/open-note view IDs, finite coordinates) and v1-to-v2 migration. `computeBoardFingerprint()` produces deterministic SHA-256 hashes over canonicalized `Board` JSON.
- **Unified command & transaction engine (`src/command-types.ts`, `src/commands.ts`, `src/transactions.ts`)**: All persistent document mutations converge on the Zod-validated `DocumentCommand` union executed purely by `executeCommand()`. Multi-step updates run through `prepareTransaction()` (returning a frozen `PreparedTransaction` handle backed by a module-private `WeakMap` and a before-and-after `TransactionDiff`) and commit atomically via `commitTransaction()`.
- **External interoperability & patch protocol (`src/exchange.ts`, `src/patch.ts`, `src/exchange-ui.tsx`)**: External formats (`visual-workspace-document` v1, `visual-workspace` v1, `visual-workspace-context` v1, and `visual-workspace-patch` v1) compile into canonical documents or `DocumentCommand[]` and commit through the unified transaction engine with pre-replace IndexedDB backups and conflict detection (`editorRevision`, `baseFingerprint`, `baseMetadata.title`).
- **Graph indexes (`src/domain.ts`, `src/canvas-model.ts`)**: Iterative `hierarchy()` traversal derives structural parents, children, roots, collapsed representatives, and descendant totals. `project()` computes visible connections and proxy relationships without mutating canonical storage IDs.
- **Viewport & rendering (`src/viewport.ts`, `src/viewport-scene.ts`, `src/renderers.tsx`, `src/edge-layer.tsx`, `src/board-minimap.tsx`)**: World-coordinate `VisibilityGrid` instances filter mounted nodes and connections with 128 px overscan and a 56 px hysteresis guard. React Flow provides viewport transforms, pan/zoom, and retained card/ink node rendering. `EdgeLayer` draws all routed connections in one shared SVG inside `<ViewportPortal>` independently of mounted endpoint cards. `BoardMinimap` renders the logically visible board in two SVG paths plus a viewport rectangle.
- **Routing & layout (`src/routing.ts`, `src/layout.ts`, `src/spatial.ts`)**: `BoxIndex` accelerates obstacle checks for relationship path/label scoring and scoped ELK layout (`elkjs` Web Worker via `LayoutProvider`). Scoped layout preserves the anchor and external obstacles, translates collapsed descendants, and aborts stale runs via `AbortSignal`.
- **State, interaction sessions, history, and persistence (`src/editor-state.ts`, `src/storage.ts`, `src/save-queue.ts`)**: Zustand stores the 50-entry undo/redo `History<DocumentState>` stack, `editorRevision`, `activeInteraction` (`'drag' | 'text' | 'route'`), and transient UI state (`tool`, `focus`, `selected`, `source`, `target`, `routing`, `inspector`). Unrestricted `change()` / `editPresent()` mutation escape hatches have been removed in favor of `dispatchCommand`, `dispatchTransaction`, and `commitPreparedTransaction`. Dexie (`visual-workspace` v2) persists `boards` and `recovery` tables in IndexedDB with revision-checked conditional writes and a 120 ms coalescing save queue.

## Future MCP adapter boundary (Phase 7.3 readiness)

Future MCP tool handlers will run against the pure domain/interoperability layer without importing React components:

- Read context: `exportContext()` (`src/exchange.ts`)
- Validate & preview patches/operations: `preparePatchTransaction()` (`src/patch.ts`) / `prepareTransaction()` (`src/transactions.ts`)
- Inspect diffs & conflicts: `PreparedTransaction.diff` / `CommandIssue[]`
- Apply approved operations: `commitTransaction()` (`src/transactions.ts`) wired to `editor.getState().commitPreparedTransaction` and `saveRecoveryBackup` (`src/storage.ts`)
