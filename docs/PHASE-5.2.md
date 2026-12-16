# Phase 5.2 — Visual Composition Engine & Unified Connector Interaction

## Summary

Phase 5.2 upgrades Visual Workspace into a unified visual composition engine on branch `phase-5.2/visual-composition`, delivering Milestone 0 (Unified Line & Connector Architecture on `Board` v4) and Milestones A–G (grouping, containment, effective locks/visibility, band-scoped stacking, alignment/distribution/size matching, multi-algorithm layout, bounded visual quality diagnostics, and interactive composition UI).

Key commits:
- Milestone 0 (Unified Line & Connector Engine, `Board` v4, schemas & Playwright tests): `3fc744a`
- Milestones A–E (Composition Domain, Grouping, Containment, Layout Engine, Diagnostics): `560d422`
- Milestone F (Composition UI, `LayersPanel`, Group Editing, Container Drop & Layout, `grouped-architecture.json`, E2E tests): `80c03e8`

## Architecture Decisions

1. **Canonical `Board` v4 & Unified Connector Engine (`src/entities.ts`, `src/connector.ts`, `src/domain.ts`)**
   - `LineEntity` represents free and single-attached connectors (`start`/`end: ConnectorEndpoint`), while dual-attached connectors promote automatically to canonical `Connection` (`kind: 'relation'`) records with identical stable IDs.
   - Detaching either endpoint of a `Connection` demotes back to a `LineEntity` while preserving ID, `parentId`, `notes`, `openNotes`, labels, category, semantics, and rebased geometry (`control`, `waypoints`, `label`, `note`).
   - All lines and connections share endpoint resolution, shape-aware perimeter anchoring (`getConnectionAnchor`, container border-only snapping), routing, SVG rendering (`EdgeLayer`), and spatial hit/culling bounds.
   - Ordinary Line-tool creation uses `{ type: 'visual-connector', direction: 'undirected' }` so visual markers remain decoupled from semantic directionality.

2. **First-Class Visual Composition (`src/composition.ts`, `src/entities.ts`)**
   - `GroupEntity` (`kind: 'group'`) participates in `VisualEntity` alongside `ContainerEntity` (`kind: 'container'` with `padding` and `layout` preferences).
   - Every `VisualEntity` and `Link` supports `parentId`, `locked`, and `hidden` (`compositionMemberFields`), keeping structural mindmap hierarchy, semantic connections, and visual composition strictly independent.
   - Iterative `indexComposition()` computes parent/child adjacency, preorder tree, depth, and cycle safety without recursion.
   - `deduplicateTransformIds()` ensures moving or transforming a parent and selected descendants moves each descendant exactly once.
   - Strict effective locking (`isEffectiveLocked()`) and visibility (`isEffectiveHidden()`) inherit down composition trees; attaching a new connector to a locked shape remains permitted without mutating the locked shape.

3. **Three-Band Layer Stacking (`src/canvas-model.ts`, `src/commands.ts`)**
   - Band 1: Containers and Groups (`zIndex = min(990, depth + 1)`), strictly below Band 2 SVG edges (`1000`).
   - Band 2: Shared `EdgeLayer` (`zIndex: 1000`), labels (`2502`), and endpoint grips (`2510`).
   - Band 3: Freehand ink (`2001`) and foreground shapes/mindmap/text/sticky/icon entities (`2002`).
   - `reorderEntities` (`bring-forward`, `send-backward`, `bring-to-front`, `send-to-back`) operates within the entity's Band / sibling scope without claiming arbitrary cross-band z-stacking.

4. **General Composition Layout & Bounded Diagnostics (`src/composition-layout.ts`, `src/diagnostics.ts`)**
   - `computeCompositionLayout()` supports `hierarchy`, `layered` (ELK layered, directional `forward`/`reverse` edges only, ignoring undirected connectors), `grid`, `linear-horizontal`, and `linear-vertical` across `all`, `selection`, and `container` scopes, keeping `isEffectiveLocked` entities as fixed anchors and supporting `AbortSignal` cancellation + deterministic fallback.
   - `analyzeBoardVisualQuality()` reports bounded diagnostics (`overlapping_entities`, `clipped_child`, `unlabeled_connector`, `excessive_density`) capped at `DEFAULT_MAX_DIAGNOSTICS = 50`.

5. **Interactive Composition UI (`src/composition-ui.tsx`, `src/workspace.tsx`, `src/context-bar.tsx`, `src/inspector.tsx`)**
   - `LayersPanel` (toggled from the top bar `Layers` button) displays the indented composition hierarchy + `Check` diagnostics tab, lock/hide toggles, band-scoped reorder actions, and enter/exit group controls.
   - Group editing (`double-click` outer group or `Enter` button -> `.active-group-banner` -> `Esc` / `Done`), container drag-drop reparenting with `.drop-target` highlight (`Alt` suppresses drop), drag-out detach, and multi-selection align/distribute/group actions in `ContextBar`.

## Production Benchmarks (100 / 1,000 / 5,000 Entities)

Measured on production `vite preview` build (1280×720 Chromium, `zoom: 0.7`) and Node.js 22.23.3:

| Entities | Node `validateBoard` | Node `indexComposition` | Node `analyzeBoardVisualQuality` | Node Container `grid` Layout (24 items) | Browser Load | Mounted `.react-flow__node` | DOM Elements |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 100 | 9.92 ms | 0.47 ms | 1.47 ms (20/20) | 1.50 ms | 345.2 ms | 75 | 898 |
| 1,000 | 29.03 ms | 1.06 ms | 4.67 ms (50/200) | 1.58 ms | 467.2 ms | 165 | 1,810 |
| 5,000 | 57.11 ms | 9.30 ms | 15.92 ms (50/1,000) | 6.06 ms | 823.5 ms | 165 | 1,810 |

Mounted node count and total DOM elements remain flat (`165` mounted nodes / `1,810` DOM elements) between 1,000 and 5,000 entities, confirming Phase 4.2 viewport culling remains intact alongside Band 1/2/3 composition rendering.

## Browser Evidence

- [Attached Line & Shape Connector](evidence/phase-5.2/line-connector-attached.png)
- [Nested Containers, Groups & Connectors](evidence/phase-5.2/nested-composition-groups.png)
- [Layers Panel & Composition Tree](evidence/phase-5.2/layered-flow-layers-diagnostics.png)

## Verification Results

- `npm run typecheck`: Passed (`tsc --noEmit`)
- `npm run lint`: Passed (`eslint src tests playwright.config.ts`)
- `npm run schemas:check`: Passed (synchronized `document`, `exchange`, `context`, `patch` JSON Schemas)
- `npm test`: Passed (63/63 Node tests covering `domain`, `connector`, `composition`, `commands`, `transactions`, `exchange`, `patch`, `layout`, `viewport`)
- `npm run build`: Passed (`vite build`)
- `npm run test:browser`: Passed (49/49 Chromium Playwright tests including `tests/connector.spec.ts` and `tests/composition.spec.ts`)

## Known Non-Blocking Scope Boundaries

- Cross-band arbitrary z-stacking (placing a foreground shape below a background container or placing an entity behind Band 2 edges) is unsupported by design of the 3-band SVG rendering model.
- Global diagram-wide label routing optimization across unrelated edges remains outside the local multi-label collision resolver.
- MCP server and live remote canvas bridge remain deferred to Phase 7.3.
