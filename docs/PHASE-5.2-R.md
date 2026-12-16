# Phase 5.2-R — Content-Aware Nodes and Information Density

Status: **Implemented & Verified** on branch `phase-5.2r/content-aware-nodes`.

## 1. Problem & Objective

Prior to Phase 5.2-R, mindmap cards were fixed at `178×48` with CSS single-line ellipsis truncation (`.card-title`), and shapes/containers lacked a structured visible explanatory body. This encouraged keyword-only diagrams unsuitable for detailed technical, conceptual, and AI-assisted visual reasoning.

Phase 5.2-R enables compact keyword nodes, explanatory paragraphs, Markdown lists, fenced code blocks, and API contracts to coexist on the same canvas while preserving all Phase 5.2 composition, connector, and viewport culling invariants.

## 2. Canonical Content, Sizing & Presentation Model (`Board` v4)

All additions to `src/entities.ts` are **optional** on `Board` v4 so existing documents remain valid and legacy node geometry is preserved unless sizing or content is modified:

- **Content fields** (on `mindmap`, `shape`, `sticky`, `container`, and `contentFormat` on `text`/`sticky`):
  - `title` / `text` / `content`: primary heading (multiline-capable).
  - `body?: string`: visible explanatory Markdown content rendered directly on the canvas.
  - `category?: string`: optional classification badge.
  - `notes?: string`: preserved as supplementary on-demand detail (`NotesDialog`).
- **Sizing contract** (`sizingSpecSchema`):
  - `mode: 'auto' | 'fixed-width' | 'manual'`
  - Optional `minWidth` (`48..2000`) and `maxWidth` (`80..2400`) constraints.
  - Mindmap nodes are now genuinely resizable (`CAPABILITIES.mindmap.resizable = true`); horizontal `e`/`w` grips resize into `'fixed-width'` mode with automatic height, while corner grips resize into `'manual'` mode.
- **Presentation contract** (`presentationModeSchema`):
  - `'compact'`: title and category only (hides body without deleting canonical `body`).
  - `'standard'` (default): title, category, and complete visible `body`.
  - `'expanded'`: title, category, `body`, and supplementary `notes`.
  - Independent from structural descendant collapse (`board.collapsed`).
- **Typography**:
  - `shapeStyleSchema`, `textStyleSchema`, `stickyStyleSchema` gain optional `lineHeight` and `padding`.
  - `mindmapEntitySchema` gains optional `textStyle` (`nodeTypographySchema`).

## 3. Deterministic Text Layout & Measurement (`src/text-layout.ts`)

`src/text-layout.ts` provides a pure, DOM-free, single authoritative `resolveEntitySize()` / `measureEntityContent()` used across:
- React Flow projection (`src/canvas-model.ts`)
- Geometry & anchors (`src/geometry.ts`)
- Group bounds & container fit (`src/composition.ts`)
- ELK / composition layout (`src/layout.ts`, `src/composition-layout.ts`)
- Visual diagnostics (`src/diagnostics.ts` — including `content_overflow` and `getContainerHeaderReserve`)
- Context export (`src/exchange.ts`)

### Measurement Strategy & Documented Limitations
- Parses Markdown blocks (headings, bullet/numbered lists, inline code, fenced code blocks, explicit `\n`, long unbroken URLs, Unicode/CJK wide characters) and estimates wrapped line counts via character-advance factors by `fontFamily` (`sans`, `serif`, `mono`) and `fontWeight`.
- Applies shape-aware interior factors (`ellipse`: `0.72×0.72`, `diamond`: `0.56×0.56`, `cylinder`: `0.92×0.76` with top cap offset) so text stays inside non-rectangular perimeters.
- Uses a bounded LRU cache (`MAX_TEXT_MEASURE_CACHE = 2000`) so pan/zoom/drag frames never re-measure unchanged text or touch the DOM.
- **Limitation**: Headless character-advance metrics approximate browser font shaping with ~4–8 px safety padding rather than exact sub-pixel glyph shaping; CSS `overflow-wrap: anywhere` ensures zero horizontal clipping in Chromium.

## 4. Semantic Zoom & Safe Rendering

- `renderNotes()` (`src/renderers.tsx`) uses `Marked` with raw HTML escaping (`renderer.html`) and inert link/image rendering.
- `shouldShowBody(zoom, fontSize, presentation, selected, focused)` hides non-selected/non-expanded bodies when effective screen-space font size (`fontSize * zoom`) drops below `5.5px`, keeping large explanatory nodes readable longer without mutating canonical geometry or triggering layout.

## 5. Verification & Benchmarks

- **Unit tests**: 68/68 passed (`npm test`, including `src/text-layout.test.ts`).
- **Browser tests**: 51/51 passed (`npm run test:browser`, including `tests/content-nodes.spec.ts`).
- **Typecheck / Lint / Schemas / Build**: All passed.
- **Evidence**: `docs/evidence/phase-5.2r/mixed-density-jwt.png`, `docs/evidence/phase-5.2r/api-contract-code.png`.
