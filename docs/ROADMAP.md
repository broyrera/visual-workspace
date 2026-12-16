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
| 5 | Phase 7.3 — MCP and live canvas interaction | Next | Companion MCP server, authenticated local WebSocket bridge, paired browser sessions, permissions |
| 6 | Phase 7.4 — Visual reasoning agent skill | Planned | `visual-workspace` agent skill, representation selection & composition guides, validated examples |
| 7 | Phase 7.5 — Visual inspection and feedback | Planned | Scoped SVG/PNG render inspection (`get_canvas_render`) and bounded visual feedback loop |
| 8 | Phase 6 — Workspace management | Planned | Multiple boards, search, organization, board-level permissions, backup/restore |
| 9 | Phase 8 — Personal release | Planned | PWA packaging, offline shell, companion server distribution, accessibility & cross-browser release checks |
