# Architecture

See [Phase 4](PHASE-4.md), [Phase 4.1](PHASE-4.1.md), [Phase 4.2](PHASE-4.2.md), and [Roadmap](ROADMAP.md) for the current implementation status and agreed evolution sequence.

## Current baseline (Phase 4.2)

- **Canonical document (`src/domain.ts`)**: Zod-validated version-2 `Board` (`nodes`, `connections`, `strokes`, `collapsed`, `openNotes`) and `Viewport`, kept independent of React Flow. `decode()` handles v1-to-v2 migration and validates structural invariants (unique IDs across entities, existing endpoints, single structural parent, acyclic hierarchy, valid view IDs).
- **Graph indexes (`src/domain.ts`, `src/canvas-model.ts`)**: Iterative `hierarchy()` traversal derives structural parents, children, roots, collapsed representatives, and descendant totals. `project()` computes visible connections and proxy relationships without mutating canonical storage IDs.
- **Viewport & rendering (`src/viewport.ts`, `src/viewport-scene.ts`, `src/renderers.tsx`, `src/edge-layer.tsx`, `src/board-minimap.tsx`)**: World-coordinate `VisibilityGrid` instances filter mounted nodes and connections with 128 px overscan and a 56 px hysteresis guard. React Flow provides viewport transforms, pan/zoom, and retained card/ink node rendering. `EdgeLayer` draws all routed connections in one shared SVG inside `<ViewportPortal>` independently of mounted endpoint cards. `BoardMinimap` renders the logically visible board in two SVG paths plus a viewport rectangle.
- **Routing & layout (`src/routing.ts`, `src/layout.ts`, `src/spatial.ts`)**: `BoxIndex` accelerates obstacle checks for relationship path/label scoring and scoped ELK layout (`elkjs` Web Worker). Scoped layout preserves the anchor and external obstacles, translates collapsed descendants, and aborts stale runs via `AbortSignal`.
- **State, history, and persistence (`src/editor-state.ts`, `src/storage.ts`, `src/save-queue.ts`)**: Zustand stores the 50-entry undo/redo snapshot stack and transient interaction state (`tool`, `focus`, `selected`, `source`, `target`, `routing`, `inspector`). Dexie (`visual-workspace` v2) persists `boards` and `recovery` tables in IndexedDB with revision-checked conditional writes and a 120 ms coalescing save queue.

## Target evolution boundaries (Phase 7.1 -> 7.2)

- **Document identity & revisions**: Portable `DocumentMetadata` (`id`, `title`, `createdAt`, `updatedAt`) is separated from the internal IndexedDB storage key, `storageRevision` (IndexedDB concurrency), `editorRevision` (in-memory editing state), and deterministic SHA-256 `contentFingerprint`.
- **Interoperability boundary (`src/exchange.ts`)**: External exchange envelopes (`visual-workspace-document`, `visual-workspace`, `visual-workspace-context`) use independent envelope versions wrapping the canonical v2 `Board` contract and route imports through a centralized commit boundary with pre-replace backup and stale-revision checks.
- **Note for Phase 7.2 command unification**: `src/commands.ts` currently covers tree insertion, reparenting, sibling reordering, removal, fragmentation, and paste. Node/stroke drag commits, node rename/color/notes edits, relationship style/routing/label/notes updates, collapse/open-note toggles, stroke creation, and layout position commits still execute as inline `change(current => ...)` closures (and `editText` in `src/workspace.tsx`). Phase 7.2 will unify all document mutations under a single command union and atomic transaction engine.

## Actual module layout

Modules currently live flat under `src/` (`domain.ts`, `commands.ts`, `editor-state.ts`, `canvas-model.ts`, `viewport.ts`, `viewport-scene.ts`, `spatial.ts`, `routing.ts`, `layout.ts`, `renderers.tsx`, `edge-layer.tsx`, `board-minimap.tsx`, `drawing.tsx`, `notes.tsx`, `inspector.tsx`, `toolbar.tsx`, `editor-ui.tsx`, `shortcuts.ts`, `storage.ts`, `save-queue.ts`, `seed.ts`, `workspace.tsx`). Extract subdirectories incrementally only when module boundaries warrant it.
