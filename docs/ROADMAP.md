# Development Roadmap

Visual Workspace is a general-purpose, AI-editable visual thinking canvas. Development follows the agreed dependency order below rather than numerical numbering.

| Order | Phase | Status | Summary |
|---:|---|---|---|
| — | Phase 4.2 — Rendering scalability | Complete | Geometry-aware viewport culling, shared SVG edge layer, semantic zoom, compact minimap, production benchmarks |
| 1 | Phase 7.1 — Interoperability foundation | Complete | Persistent document metadata, revisions/fingerprints, lossless & compact JSON exchange, compiler with injectable layout provider, scoped context export, JSON Schemas |
| 2 | Phase 7.2 — Unified commands and atomic transactions | Complete | Unified `DocumentCommand` union covering all UI & programmatic mutations, atomic transactions with opaque handles & diff preview, `DocumentPatch` v1 + schema, interaction sessions |
| 3 | Phase 5.1 — General-purpose visual primitives | Complete | Generalized entity model (`Board` v3 + `v1`/`v2` migration), shapes (`rectangle`, `rounded-rectangle`, `ellipse`, `diamond`, `cylinder`), `text`, `sticky`, `line`, `icon`, `container`, freehand, expressive connection vocabulary (presets, independent markers, patterns, opacity, semantics, multi-role labels, parallel edges, self-loops), shape-aware anchors, resize grips (`image` deferred to asset follow-up) |
| 3.5 | Phase 5.1-R — UI refinement & interaction design | Complete | Left vertical creation rail (`src/toolbar.tsx`), SVG visual primitive palette, contextual selection toolbar (`src/context-bar.tsx`), progressive right inspector with visual connection preset picker & pinning (`src/inspector.tsx`), dark design tokens (`src/tokens.css`), decoupled nav dock & safe-inset `fit()`, hidden default hierarchy pills, explicit `reverseConnection` contract, multi-label collision resolution, and marker/label culling bounds |
| 4 | Phase 5.2 — Visual composition engine | Complete | Unified line/connector endpoints (`Board` v4), first-class groups & nested containers, effective locks/visibility, band-scoped layer ordering (`LayersPanel`), alignment/distribution/size matching, multi-algorithm layout (`layered`, `grid`, `linear`, `hierarchy`), bounded visual quality diagnostics |
| 4.5 | Phase 5.2-R — Content-aware nodes & density | Complete | Visible Markdown `body`, `category`, `sizing` (`auto`/`fixed-width`/`manual`), `presentation` (`compact`/`standard`/`expanded`), typography controls, deterministic `src/text-layout.ts` with shape-aware bounds, resizable mindmap cards, readability-aware semantic zoom, mixed-density examples |
| 5 | Phase 7.3 — MCP and live canvas interaction | Next | Companion MCP server, authenticated local WebSocket bridge, paired browser sessions, permissions |
| 6 | Phase 7.4 — Visual reasoning agent skill | Planned | `visual-workspace` agent skill, representation selection & composition guides, validated examples |
| 7 | Phase 7.5 — Visual inspection and feedback | Planned | Scoped SVG/PNG render inspection (`get_canvas_render`) and bounded visual feedback loop |
| 8 | Phase 6 — Workspace management | Planned | Multiple boards, search, organization, board-level permissions, backup/restore |
| 9 | Phase 8 — Personal release | Planned | PWA packaging, offline shell, companion server distribution, accessibility & cross-browser release checks |

## Phase 7.4 Visual Reasoning Principles (Recorded in Phase 5.2-R)

- A node represents a coherent idea, not necessarily a single keyword.
- Essential explanations belong in visible `body` content; supplementary details belong in `notes`.
- Information density should follow the user's explanatory objective and audience; never oversimplify technical concepts merely to fit default card dimensions.
- Select shapes and dimensions (`auto`, `fixed-width`, `manual`) according to content, and mix compact and detailed nodes intentionally.
- Use semantic relationships to communicate dependencies, causality, flow, and structure, while preserving useful existing explanations during incremental revisions.
- Do not split coherent content into tiny nodes solely to satisfy an artificial text-length limit, and do not force every node to be verbose.
