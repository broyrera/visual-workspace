# Phase 5.1 — General-Purpose Visual Primitives & Connection Vocabulary

**Branch**: `phase-5.1/visual-primitives`
**Base**: `main` (`d9da868`)
**Status**: Implemented and verified; pending review before merge

---

## 1. Scope & Primary Objective

Phase 5.1 generalizes Visual Workspace from a mindmap-only editor into a general-purpose visual thinking canvas with an expressive, machine-readable visual grammar for both primitives and connections, while preserving Phase 4.2 viewport culling, shared SVG edge rendering, and Phase 7.2 command/transaction atomicity.

### Implemented Primitives

- **P0 primitives**: `mindmap`, `shape` (`rectangle`, `rounded-rectangle`, `ellipse`, `diamond`, `cylinder`), `text`, `sticky`, `line` (independently movable start and end points), and `freehand`.
- **P1 primitives**: `icon` (36 curated `lucide-react` glyphs) and `container` (visual frames/boundaries; nested containment/membership remains deferred to Phase 5.2).
- **Explicitly deferred P1 primitive**: `image` is intentionally deferred to a dedicated local-asset follow-up because embedding binary images directly in canonical Board JSON/IndexedDB snapshots or 10 MiB JSON exports compromises storage quotas, fingerprint hashing performance, and validation hygiene (requires an out-of-band IndexedDB asset table, MIME/dimension sanitization, and asset-bundled export containers).

---

## 2. Canonical Data Model & Migration (`Board` v3)

### Entity Model (`src/entities.ts`, `src/domain.ts`)

- Upgraded canonical `Board` from `version: 2` (`nodes`, `strokes`, `connections`, `collapsed`, `openNotes`) to `version: 3` (`entities: VisualEntity[]`, `connections`, `collapsed`, `openNotes`).
- `VisualEntity` is a Zod discriminated union across `mindmap`, `shape`, `text`, `sticky`, `line`, `freehand`, `icon`, and `container`, avoiding optional-field bloat on non-rectangular objects (such as `line` endpoints vs. sized boxes).
- Explicit `EntityCapabilities` (`movable`, `resizable`, `connectable`, `textEditable`, `styleEditable`, `hierarchyParticipant`, `collapsible`) keep structural hierarchy strictly restricted to `mindmap` entities while allowing semantic connections across any connectable primitive.
- `storage.ts` and `domain.ts` (`migrateBoard`, `decode`) perform safe transactional migration from `v1`/`v2` boards to `v3`, preserving all existing IDs, positions, notes, colors, tones, freehand points, `collapsed`, `openNotes`, manual edge geometry, and IndexedDB revisions.

### Expressive Connection Vocabulary (`src/entities.ts`, `src/edge-layer.tsx`, `src/renderers.tsx`, `src/inspector.tsx`)

- **Stroke vocabulary**: `solid`, `dashed`, `dotted`, and `dash-dot` patterns; configurable `width`, `color`, and `opacity`.
- **Independent endpoint markers**: `startMarker` and `endMarker` accept 10 marker types independently (`none`, `arrow`, `filled-arrow`, `triangle`, `diamond`, `filled-diamond`, `circle`, `filled-circle`, `bar`, `crow-foot`). Reusable `<marker>` definitions are generated once per `(marker, color, opacity)` key in the shared SVG `<defs>`.
- **Logical directionality & semantics**: `semantics` holds explicit `type`, `direction` (`undirected | forward | reverse | bidirectional`), and `description`, kept independent of visual markers.
- **Multi-role connection labels**: `labels[]` supports `primary`, `secondary`, `source`, `target`, `sequence`, `condition`, and `cardinality` roles with path-relative placement (`t` along the path and normal `offset`), rendered dynamically inside the shared edge overlay without blocking pointer selection.
- **Parallel edges & self-loops**: `parallelLanes()` separates bidirectional or multi-edge pairs between the same entities and computes curved/elbowed self-loops.
- **Presets (`CONNECTION_PRESETS`)**: 17 presets across `general` (`association`, `directed-flow`, `bidirectional`), `architecture` (`sync-call`, `async-event`, `response`), `uml` (`dependency`, `inheritance`, `realization`, `aggregation`, `composition`), `reasoning` (`causes`, `supports`, `contradicts`, `inhibits`), and `process` (`branch-condition`, `one-to-many`), each documented as `general-convention`, `application-convention`, `uml-inspired`, or `erd-inspired`.
- **Legacy migration**: v2 `style.arrows` (`none | end | both`) migrates losslessly to `startMarker` / `endMarker` and `semantics.direction`.

---

## 3. Pure Geometry, Commands, and Interoperability

- **Geometry (`src/geometry.ts`)**: `getEntityBounds()`, `getBoxAnchor()`, analytic perimeter anchors `getConnectionAnchor()` (ellipse, L1 diamond, rounded-rectangle corner arcs, cylinder top/bottom caps), `pointToSegmentDistance()`, `hitTestEntity()`, and `clampResize()`.
- **Commands & transactions (`src/command-types.ts`, `src/commands.ts`, `src/transactions.ts`)**:
  - Added generalized commands: `createEntity`, `updateEntity` (with discriminant `kind` immutability checks), `moveEntities`, `resizeEntity`, `deleteEntities`, `duplicateEntities`.
  - Updated `createConnection`, `updateConnection`, and `reverseConnection` (atomically swaps `source`/`target` and `startMarker`/`endMarker`).
  - Preserved `createNode`/`updateNode`/stroke commands as backward-compatible facades over `board.entities`, and verified deep-immutable `PreparedTransaction` diffs and canonical no-op checks.
- **Patches, Exchange & Context (`src/patch.ts`, `src/exchange.ts`, `schemas/*.json`)**:
  - Added `entity.create`, `entity.update`, `entity.move`, `entities.move`, `entity.resize`, `entity.delete`, `entities.delete`, and `entity.duplicate` patch ops alongside extended `connection.*` properties and legacy `arrows` compatibility.
  - Added `visual-workspace` compact exchange `version: 2` (`entities[]`) while maintaining `version: 1` (`nodes[]`) compatibility, plus generalized `entities` in `visual-workspace-context`.
  - Regenerated `schemas/document.schema.json`, `schemas/exchange.schema.json`, `schemas/context.schema.json`, and `schemas/patch.schema.json` with drift detection passing.
  - Added validated generalized examples (`examples/architecture-diagram.json`, `examples/decision-process-flow.json`, `examples/mixed-primitives-board.json`) alongside the existing updated examples.

---

## 4. UI & Canvas Editing (`src/toolbar.tsx`, `src/inspector.tsx`, `src/renderers.tsx`, `src/workspace.tsx`, `src/style.css`)

- Compact toolbar with Shape palette (`rectangle`, `rounded-rectangle`, `ellipse`, `diamond`, `cylinder`), `Text`, `Sticky`, `Line`, `Icon`, `Frame` (container), plus `Node`, `Connect`, `Draw`, `Layout`, `Focus`, and `Notes`.
- Click-or-drag creation overlay (`PrimitiveCreator`) generating single undoable entity creations and opening the Entity Inspector.
- Direct canvas resize corner grips (`NW`, `NE`, `SW`, `SE`) on resizable entities and draggable start/end grips on `line` entities, coalesced via `beginInteraction('drag')` / `endInteraction()` into one undo entry.
- Expanded **Relationship Inspector** with live `<svg>` preview, Connection Preset picker, Semantic Type & Directionality controls, Start/End Marker selectors, Pattern/Thickness/Opacity controls, Multi-role Label manager, and existing manual routing controls.
- Fixed pointer-event layering on `.shape-svg` (`pointer-events: none`) and bounded `.inspector, .help` `max-height: calc(100% - 152px)` so inspector panels remain scrollable and never occlude the bottom toolbar or minimap on standard desktop viewports (`1280×720`).

---

## 5. Verification Results

All automated checks passed after the final edits:

| Check | Command | Result |
|---|---|---|
| TypeScript | `npm run typecheck` | Passed (0 errors) |
| ESLint | `npm run lint` | Passed (0 errors, 0 warnings) |
| Schema drift check | `npm run schemas:check` | Passed (`schemas/*.json` synchronized with Zod) |
| Unit tests | `npm test` | **48 / 48 passed** (including 6 new Phase 5.1 unit suites in `src/primitives.test.ts` and schema/compiler validation of all 13 `examples/*.json` files) |
| Production build | `npm run build` | Passed (`vite build`) |
| Browser E2E tests | `npm run test:browser` | **37 / 37 passed** in Chromium (including 4 new suites in `tests/primitives.spec.ts`) |

---

## 6. Performance Benchmarks

Executed in Node.js v22.23.3 and headless Chromium against `vite preview` (`1440×900`, single trial per size for quick regression comparison):

### Node Transactions (`benchmarks/transactions.mjs`)

| Entities | Single Update | Batch Create (50) | Batch Move (100) | Prepare + FP | Diff Only | Atomic Commit | Undo / Redo |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 100 | 0.22 ms | 13.86 ms | 1.80 ms | 14.11 ms | 2.22 ms | 3.54 ms | 0.06 / 0.13 ms |
| 1,000 | 0.47 ms | 25.84 ms | 1.39 ms | 50.54 ms | 4.83 ms | 12.56 ms | 0.29 / 0.29 ms |
| 5,000 | 1.92 ms | 99.79 ms | 3.72 ms | 213.65 ms | 20.14 ms | 34.10 ms | 2.22 / 1.61 ms |

### Node Exchange Compilation & Validation (`benchmarks/exchange.mjs`)

| Scenario | Count | Parse | Schema Val | Semantic Val | SHA-256 FP | ELK Layout | Compact Compile | Import Commit |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Hierarchy | 100 | 0.6 ms | 14.8 ms | 3.2 ms | 5.0 ms | 264.9 ms | 272.6 ms | 2.7 ms |
| Hierarchy | 1,000 | 4.5 ms | 27.4 ms | 9.1 ms | 13.7 ms | 458.7 ms | 481.1 ms | 6.5 ms |
| Hierarchy | 5,000 | 22.9 ms | 66.4 ms | 27.7 ms | 67.0 ms | 1303.8 ms | 1422.8 ms | 29.5 ms |
| Mixed primitives | 100 | 0.5 ms | 20.0 ms | 2.1 ms | 2.0 ms | 198.2 ms | 203.5 ms | 1.7 ms |
| Mixed primitives | 1,000 | 4.4 ms | 29.9 ms | 7.1 ms | 12.6 ms | 131.9 ms | 149.4 ms | 9.3 ms |
| Mixed primitives | 5,000 | 18.4 ms | 97.1 ms | 17.6 ms | 45.9 ms | 388.3 ms | 462.8 ms | 18.2 ms |

### Chromium Production (`benchmarks/production.mjs` vs. `vite preview`)

| Scenario | Entities | Ready | DOM Nodes | Mounted Nodes | Heap (MiB) | Select (to Frame) | Focus (to Frame) | Drag P95 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Hierarchy | 100 | 363.7 ms | 572 | 34 | 10.5 | 103.1 (29.0) ms | 97.4 (29.8) ms | 16.7 ms |
| Hierarchy | 1,000 | 445.0 ms | 789 | 50 | 14.4 | 105.5 (35.4) ms | 131.2 (38.4) ms | 16.8 ms |
| Hierarchy | 5,000 | 955.8 ms | 794 | 50 | 35.1 | 120.3 (47.0) ms | 281.4 (71.9) ms | 83.3 ms |
| Mixed primitives | 100 | 347.7 ms | 410 | 32 | 9.9 | 101.1 (27.4) ms | 81.2 (28.6) ms | 16.7 ms |
| Mixed primitives | 1,000 | 434.0 ms | 537 | 48 | 12.7 | 97.0 (31.1) ms | 114.9 (29.8) ms | 16.8 ms |
| Mixed primitives | 5,000 | 702.5 ms | 572 | 48 | 27.4 | 103.0 (37.6) ms | 131.4 (44.2) ms | 16.7 ms |

Phase 4.2 viewport culling remains effective across all generalized primitives: even at 5,000 mixed entities, mounted React Flow nodes stay capped at 48 (`~572` DOM nodes total, `27.4 MiB` heap, `16.7 ms` drag P95).

---

## 7. Remaining Scope Boundaries (Deferred to Next Phases)

- **`image` primitive**: Explicitly deferred to a local binary asset follow-up (Dexie asset store + export bundling).
- **Phase 5.2 (Visual Composition Engine)**: Container membership/nested movement, z-index/layer ordering, multi-select alignment/distribution, general directed/orthogonal/sequence/swimlane layout, diagram legends, and automated readability diagnostics.
- **Phase 7.3+ (MCP & Agent Skills)**: Live WebSocket/MCP adapter, `visual-workspace` reasoning skill, and visual render inspection.
