# Phase 5.1-R — Visual Workspace Interaction Design & UI Refinement

**Branch**: `phase-5.1r/ui-refinement`
**Base**: `phase-5.1/visual-primitives` (`d4f9db0`)
**Direction**: Approved Alternative A — Left Vertical Creation Rail + Contextual Selection Toolbar + Progressive Right Inspector
**Status**: Implemented and verified; awaiting human visual and technical review before merging

---

## 1. Implementation Summary

Phase 5.1-R transforms the Visual Workspace chrome from a mindmap-centered toolbar layout into a decoupled, canvas-first visual thinking environment while keeping `Board` v3, Phase 7.2 command/transaction atomicity, Phase 4.2 viewport culling, and shared SVG edge rendering intact:

1. **Engine Correctness First (`c0115e9`)**: Defined the explicit `reverseConnection` contract (logical + visual opposite by default, optional `representationOnly: true` for migration/mirroring), added bounded deterministic multi-label local collision resolution in `src/routing.ts`, and tightened `estimateEdgeLabelSize` + `estimateMarkerOverhang` bounds in `src/viewport.ts` / `src/viewport-scene.ts`.
2. **Dark Design System & Decoupled Shell (`2780b03`)**: Extracted UI chrome design tokens into `src/tokens.css`, separated from user-authored diagram colors. Replaced the duplicate floating `.board-info` card and overflowing bottom pill bar with a compact document header, a bottom-left `.nav-dock` (undo/redo, zoom controls, safe-inset fit, minimap toggle), and a collapsible bottom-right minimap that auto-hides on empty boards. Fixed collapsed `2 px` `<input type="color">` swatches (`28×28 px` styled swatches).
3. **Left Vertical Creation Rail & Categorized SVG Primitive Palette (`bbb4689`)**: Replaced the horizontal tool bar and text dropdown with a slim vertical creation rail (`src/toolbar.tsx`) and categorized SVG visual primitive palette (`Basic shapes`: Rectangle, Rounded rectangle, Ellipse, Diamond, Cylinder; `Annotation & structure`: Text, Sticky, Frame, Icon) with keyboard shortcuts, hover tooltips, outside-click/Escape dismissal, and instant tool switching.
4. **Capability-Driven Contextual Selection Toolbar (`eba5717`)**: Added `src/context-bar.tsx` floating near the current selection with 4–6 frequent actions per selection capability (`mindmap`, `shape`, `text`/`sticky`, `icon`, `container`, `line`/`freehand`, `connection`, `multi-selection`) plus a `···` overflow menu. Automatically hides during drag, resize, routing, drawing, panning, and creation gestures, clears label overlays above connections, and flips/clamps cleanly away from inspector and screen edges.
5. **Progressive, Pinnable Right Inspector & Visual Preset Picker (`809830c`)**: Redesigned `src/inspector.tsx` around progressive collapsible sections (`Content`, `Appearance`, `Geometry`, `Connection preset`, `Markers & pattern`, `Routing`, `Labels`, `Notes`, `Advanced properties`), driven directly by canonical `CONNECTION_PRESETS` with a live SVG `A ──► B` connection preview, filterable category tabs (`All`, `General`, `Arch`, `UML`, `Reason`, `Process`), and formal vs. convention badges (`notation`). Added `inspectorPinned` (`src/editor-state.ts`) so simple canvas creation/selection stays unobstructed while `Inspect properties` (`I`), double-click editing, or pinning keeps the inspector open without resetting the viewport.
6. **Canvas Readability, Safe-Inset Framing & Polish (`3b7a2be`, final commit)**: Suppressed redundant `"Child"` and `"Relationship"` default pills on untitled edges at rest (revealing hover `+ Label` / `Add label` handles), added a dismissible empty-canvas onboarding guide, grouped context menus with `ContextMenu.Separator`, updated `fit()` and `fitSelection()` to honor occupied UI safe insets without overriding manually saved viewports, and verified live screenshots at `1280×720`, `1440×900`, and `1920×1080`.

---

## 2. Architecture & Changed Files

| File | Responsibility |
|---|---|
| `src/tokens.css` | Semantic UI design tokens (`--bg-canvas`, `--surface-*`, `--border-*`, `--text-*`, `--accent-*`, typography, spacing, radii) separated from diagram fills |
| `src/style.css` | Decoupled shell layout, vertical creation rail, visual palettes, contextual selection bar, progressive inspector, nav dock (`span:not(.divider)` fix), and native `28×28 px` color swatch styling |
| `src/toolbar.tsx` | Left vertical creation rail (`Select`, `Pan`, `Primitives`, `Mindmap`, `Line`, `Connect`, `Draw`) + categorized SVG primitive palette popover |
| `src/context-bar.tsx` | Compact capability-driven contextual selection bar (`≤ 6` primary actions + `···` overflow), measured viewport/popover clamping & upward flip, and separated visual-only quick markers vs. canonical `getConnectionPreset()` semantic presets |
| `src/inspector.tsx` | Progressive right inspector with live SVG connection preview, categorized `CONNECTION_PRESETS` visual picker, `Pin inspector` toggle, collapsible advanced semantics, geometry fields, and `Edit notes` trigger |
| `src/workspace.tsx` | Coordinates shell regions, interaction gesture hiding (`activeInteraction`, `movingViewport`), `ResizeObserver` `canvasSize`, safe-inset `fit()`/`fitSelection()`, section-grouped context menus, empty board guide, and non-auto-opening selection |
| `src/renderers.tsx`, `src/edge-layer.tsx` | Suppresses untitled `"Child"`/`"Relationship"` edge pills at rest while preserving hover/focus label creation affordances; consumes resolved local multi-label offsets |
| `src/editor-state.ts`, `src/shortcuts.ts` | Adds persistent UI `inspectorPinned` state plus `G` (`container`) and `I` (`inspect`) keyboard shortcuts |
| `src/command-types.ts`, `src/commands.ts`, `src/patch.ts`, `schemas/patch.schema.json` | Defines explicit `reverseConnection` / `connection.reverse` contract (`representationOnly?: boolean`) |
| `src/routing.ts`, `src/canvas-model.ts`, `src/viewport.ts`, `src/viewport-scene.ts` | Bounded deterministic local multi-label collision resolution, conservative wrapped label & marker overhang visibility bounds |
| `tests/ui-refinement.spec.ts` (+ `tests/*.spec.ts`, `src/*.test.ts`) | Cross-viewport shell overlap tests, visual palette & preset picker E2E coverage, contextual toolbar & pinning tests, plus unit regressions for `reverseConnection`, label placement, and culling |
| `benchmarks/production.mjs` | Updated relationship editing trigger (`Inspect properties` before editing relationship title) for progressive non-auto-opening inspector |

---

## 3. Correctness Fixes & Regression Coverage

### `reverseConnection` Contract (`src/commands.ts`, `src/command-types.ts`, `src/patch.ts`, `src/workspace.tsx`)
- **Default user action (`representationOnly` omitted/`false`)**: Performs a logical **and** visual reversal on semantic relationships by swapping `source` and `target`, keeping `startMarker`/`endMarker` and `semantics.direction` in `source → target` orientation, reversing `waypoints`, negating manual label `offset` (since the curve tangent flips), and keeping world-space `control` coordinates anchored. For **self-loops** (`source === target`) or when **`representationOnly: true`** is requested (e.g., representation normalization), `startMarker`↔`endMarker`, `forward`↔`reverse` direction, `source`↔`target` label roles, and path parameter `t → 1 - t` swap so world appearance stays equivalent.
- **Structural `hierarchy` reversal contract**:
  - **Command & patch boundary (`reverseConnection` / `connection.reverse`)**: Structural `hierarchy` edges always orient from parent (`source`) to child (`target`), so `representationOnly: true` is rejected (`schema_error`). Logical reversal on a `hierarchy` edge is supported **only when `source` is currently a root** (no existing parent), inverting `parent → child` into `child → parent` while retaining `semantics.direction: 'forward'` and single-parent acyclicity. Reversing a non-root `hierarchy` edge rejects cleanly with `multiple_parents` without mutating state.
  - **Editor UI**: `ContextBar`, `Inspector`, and the `hierarchy` link context menu intentionally expose `Reverse relationship` exclusively for semantic `relation` connections; structural tree restructuring in the UI uses `Move to parent` (`reparentNode`) and `Detach subtree`.

### Connection Semantic Consistency (`src/context-bar.tsx`)
- Split the contextual quick marker popover (`Endpoint markers`) into two explicit groups: **Markers (visual only)** (`No markers`, `End filled arrow`, `End open arrow`, `Both filled arrows`, `Start filled diamond`), which update only `style.startMarker`/`style.endMarker` while preserving `semantics.type`, `semantics.direction`, and advanced styling; and **Apply semantic preset** (`Directed flow`, `Bidirectional`, `Composition`) backed directly by canonical `getConnectionPreset()` so both `semantics` and `style` stay consistent.

### Contextual Toolbar & Popover Bounds (`src/context-bar.tsx`, `src/style.css`)
- Replaced fixed width/height estimates with `useLayoutEffect` measurement of the rendered `.context-bar` and active `.ctx-popover` when mounted/changed (zero per-frame measurement during drags/pans, when the bar is hidden), clamping horizontally clear of the left creation rail (`74 px`) and open inspector (`306 px`), clamping vertically clear of `.nav-dock` and the minimap, and automatically flipping `.ctx-popover.pop-up` upward when space below is insufficient.

### Multi-Label Local Collision Resolution (`src/routing.ts`)
- Added deterministic bounded placement in `routeRelationship` that expands primary, sequence, condition, source/target endpoint, cardinality, and secondary label boxes against conservative line-wrapped widths (`estimateEdgeLabelSize`), resolving local collisions along alternating perpendicular lanes without mutating canonical document data during render.

### Geometry-Aware Culling & Label Bounds (`src/viewport.ts`, `src/viewport-scene.ts`, `src/style.css`)
- Added `estimateEdgeLabelSize` (handling explicit `\r?\n` multiline breaks, wide Unicode / CJK / emoji glyph widths, wrapped `.conn-extra-label` CSS bounds at `max-width: 216px` / `white-space: pre-wrap`, and `· proxy` suffixes without synchronous DOM measurements) plus `estimateMarkerOverhang` (`markerOverhang` parameterized by stroke width and marker type), folding both into `SceneIndex.update` connection hulls so arrowheads and wrapped/multiline labels stay visible even when endpoints sit offscreen.

---

## 4. Visual Review & Screenshots

All review PNGs are committed directly under [`docs/screenshots/phase-5.1r/`](screenshots/phase-5.1r/).

### Before vs. After

| View | Before (Phase 5.1) | After (Phase 5.1-R) |
|---|---|---|
| Default Workspace (`1280×720`) | ![Before Default](screenshots/phase-5.1r/before-01-default-1280x720.png) | ![After Default](screenshots/phase-5.1r/01-default-shell-1280x720.png) |
| Shape Selection & Swatches (`1440×900`) | ![Before Shape](screenshots/phase-5.1r/before-02-shape-selected-1440x900.png) | ![After Shape Context](screenshots/phase-5.1r/06-mixed-brainstorming-context-bar-1280x720.png) |
| Process / Architecture (`1440×900` / `1920×1080`) | ![Before Process](screenshots/phase-5.1r/before-03-process-flow-1920x1080.png) | ![After Architecture Inspector](screenshots/phase-5.1r/09-architecture-inspector-1440x900.png) |

### Core Phase 5.1-R Interaction States

| Visual SVG Primitive Palette (`1280×720`) | Mindmap Contextual Bar (`1280×720`) |
|---|---|
| ![Primitive Palette](screenshots/phase-5.1r/02-visual-shape-palette-1280x720.png) | ![Mindmap Context Bar](screenshots/phase-5.1r/03-mindmap-context-bar-1280x720.png) |

| Visual Connection Preset Picker (`1440×900`) | Parallel Edges, Self-Loops & Dense Labels (`1440×900`) |
|---|---|
| ![Preset Picker](screenshots/phase-5.1r/08-architecture-preset-picker-1440x900.png) | ![Parallel Selfloop Dense](screenshots/phase-5.1r/10-parallel-selfloop-dense-labels-1440x900.png) |

| Knowledge Map Zoomed Out (`69%`, `1280×720`) | Knowledge Map Zoomed In (`144%`, `1280×720`) |
|---|---|
| ![Zoomed Out](screenshots/phase-5.1r/04-knowledge-map-zoomed-out-1280x720.png) | ![Zoomed In](screenshots/phase-5.1r/05-knowledge-map-zoomed-in-1280x720.png) |

| Decision Process Flow (`1920×1080`) | Empty Canvas Guide & Hidden Minimap (`1280×720`) |
|---|---|
| ![Decision Flow](screenshots/phase-5.1r/11-decision-flow-1920x1080.png) | ![Empty Canvas](screenshots/phase-5.1r/07-empty-canvas-1280x720.png) |

---

## 5. Automated Verification Results

Executed after the final code/style/doc edits:

| Check | Command | Observed Result |
|---|---|---|
| TypeScript | `npm run typecheck` | Passed (`tsc --noEmit`, 0 errors) |
| ESLint | `npm run lint` | Passed (`eslint src tests playwright.config.ts`, 0 errors) |
| Schema sync | `npm run schemas:check` | Passed (`schemas/*.json` match Zod runtime schemas) |
| Unit tests | `npm test` | **51 / 51 passed** (0 failed, 0 skipped; covers `reverseConnection` root/non-root hierarchy & representation-only contracts, local label collision resolution, and marker/multiline/Unicode/wrapped label culling bounds) |
| Production build | `npm run build` | Passed (`vite build`) |
| Browser E2E | `npm run test:browser` | **43 / 43 passed** in Chromium (0 failed; includes 6 tests in `tests/ui-refinement.spec.ts` covering `1280×720`, `1440×900`, `1920×1080` shell bounds, palette Escape dismissal, hidden default edge badges, mindmap card/branch/edge-label/nav-divider CSS regressions, contextual bar density & hide-on-drag, visual vs. preset marker semantic consistency, popover/toolbar bounds clamping, SVG contour highlight on focused non-rectangular shapes, inspector non-auto-open/pinning/viewport preservation, color swatch dimensions, and empty-board onboarding) |

---

## 6. Production Benchmark Comparison vs. Phase 5.1

Measured in headless Chromium against `vite preview` (`1440×900`, single trial per size in `benchmarks/production.mjs`):

| Scenario | Count | Metric | Phase 5.1 | Phase 5.1-R | Delta |
|---|---:|---|---:|---:|---:|
| Hierarchy | 100 | Ready / DOM / Nodes / Heap | 363.7 ms / 572 / 34 / 10.5 MiB | 333.7 ms / 518 / 34 / 10.6 MiB | -30.0 ms / -54 DOM / 0 nodes |
| Hierarchy | 100 | Select / Focus / Drag P95 | 103.1 (29.0) / 97.4 (29.8) / 16.7 ms | 89.7 (28.6) / 81.1 (28.3) / 16.8 ms | On target (~60 fps drag) |
| Hierarchy | 1,000 | Ready / DOM / Nodes / Heap | 445.0 ms / 789 / 50 / 14.4 MiB | 430.7 ms / 722 / 51 / 14.4 MiB | -14.3 ms / **-67 DOM (-8.5%)** |
| Hierarchy | 1,000 | Select / Focus / Drag P95 | 105.5 (35.4) / 131.2 (38.4) / 16.8 ms | 91.5 (30.2) / 131.7 (34.6) / 16.8 ms | Identical `16.8 ms` drag P95 |
| Hierarchy | 5,000 | Ready / DOM / Nodes / Heap | 955.8 ms / 794 / 50 / 35.1 MiB | 883.8 ms / 727 / 51 / 35.3 MiB | -72.0 ms / **-67 DOM (-8.4%)** |
| Hierarchy | 5,000 | Select / Focus / Drag P95 | 120.3 (47.0) / 281.4 (71.9) / 83.3 ms | 107.6 (42.7) / 231.8 (61.7) / 83.3 ms | Preserved `83.3 ms` P95 (hierarchy bottleneck unchanged) |
| Mixed primitives | 100 | Ready / DOM / Nodes / Heap | 347.7 ms / 410 / 32 / 9.9 MiB | 307.2 ms / 387 / 32 / 10.0 MiB | -40.5 ms / -23 DOM |
| Mixed primitives | 1,000 | Ready / DOM / Nodes / Heap | 434.0 ms / 537 / 48 / 12.7 MiB | 381.1 ms / 514 / 48 / 12.8 MiB | -52.9 ms / -23 DOM / `16.8 ms` drag P95 |
| Mixed primitives | 5,000 | Ready / DOM / Nodes / Heap | 702.5 ms / 572 / 48 / 27.4 MiB | 656.8 ms / 549 / 48 / 27.5 MiB | -45.7 ms / -23 DOM / `16.8 ms` drag P95 |

DOM node counts dropped cleanly (`~8.5%` on large hierarchies) because untitled hierarchy connectors no longer mount static `"Child"` badge buttons at rest, while Phase 4.2 viewport culling holds mounted nodes bounded (`48–51` at `5,000` entities) and `1,000`-entity + `5,000`-mixed drag P95 stays at `16.7–16.8 ms`.

---

## 7. Remaining Usability Limitations & Deferred Scope

- **Multi-selection contextual actions**: Multi-selection currently exposes group move, fit-selection, duplication, and deletion; alignment, distribution, grouping/nesting, and layer ordering (`zIndex`) remain scoped for **Phase 5.2 — Visual Composition Engine**.
- **Cross-diagram global label placement**: Connection labels now avoid local multi-label overlaps on the same route, but global edge-to-node / cross-edge label optimization across complex dense diagrams remains deferred to **Phase 5.2**.
- **Multi-entity style editing**: Selecting multiple heterogeneous entities simultaneously shows multi-selection summary controls in the inspector rather than batch intersection property editing.
- **5,000-node pure hierarchy drag tail (`83.3 ms`)**: Dense single-hierarchy index recalculation at 5,000 mindmap nodes remains at `83.3 ms` (matching Phase 4.2 / Phase 5.1; unaffected by UI refinement).

---

## 8. Commit Sequence

1. `c0115e9` — `fix(engine): define reverseConnection contract, resolve local label collisions, and refine culling bounds`
2. `2780b03` — `feat(ui): establish dark design tokens and decoupled application shell`
3. `bbb4689` — `feat(ui): build left vertical creation rail and visual primitive palette`
4. `eba5717` — `feat(ui): add capability-driven contextual selection toolbar`
5. `809830c` — `feat(ui): redesign progressive inspector with visual connection preset picker and pinning`
6. `3b7a2be` — `feat(ui): improve canvas readability, grouped menus, empty state, and safe-inset viewport fit`
7. `321d126` — `test,bench,docs: finalize Phase 5.1-R polish, UI regression tests, screenshots, and documentation`
8. `e6b01bb` — `fix(ui): highlight shape contour on connection focus and tidy inspector labels`
9. *Final review commit (following)* — `fix: reconcile hierarchy reversal, semantic markers, toolbar/label bounds, and merge-readiness tests`
