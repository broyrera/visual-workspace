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
| 5 | Phase 7.3 — MCP and live canvas interaction | Local MVP complete | Stdio companion, authenticated WebSocket pairing, local revision and confirmation guards. Remote MCP follows hosted workspace authentication and persistence. |
| 6 | Phase 7.4 — Visual reasoning agent skill | MVP complete | `visual-workspace` agent skill, representation selection & composition guides, validated examples |
| 6.5 | [Phase 5.3 — Structured semantic nodes](PHASE-5.3.md) | Implemented | Product and technical objects, Markdown documents, ERD column ports and cardinalities, reusable custom templates, and Live Canvas schemas |
| 7 | [Phase 7.5 — Visual inspection and feedback](PHASE-7.5.md) | MVP complete | Scoped browser PNG capture through `get_canvas_render` and a bounded visual feedback workflow |
| 7.5 | [Phases 6.1–6.2 — Shared engine and worker foundation](PHASE-6.1-6.2.md) | Complete | Shared TypeScript engine, stateless Node worker, Go supervisor, health and readiness |
| 8 | [Phase 6.3 — Hosted Workspace MVP](PHASE-6.3.md) | Implemented | Accounts, workspace library, PostgreSQL-backed visual documents, revision-checked hosted editing, and draft recovery |
| 8.5 | [Phase 6.4 — Hosted collaboration](PHASE-6.4.md) | Implemented | Workspace invitations, member management, authenticated revision notifications, presence, and reconnect |
| 8.75 | [Phase 7.6 — Remote MCP and hosted AI collaboration](PHASE-7.6.md) | Implemented | Scoped agent tokens, Streamable HTTP, headless hosted editing, and live agent attribution |
| 9 | Phase 8 — Hosted release and final stabilization | In progress | Production baseline implemented in Phases 8.1–8.2; remaining stabilization follows the fully hosted decision below. |
| 10 | [Fully hosted transition](FULLY-HOSTED-TRANSITION.md) | Implemented | Hosted-only entry point, one-way local data migration, removal of browser document persistence and local MCP, and self-hosted deployment verification. A public tunnel needs deployment-specific checks. |

## Product direction after Phase 8.1–8.2

The product now targets a fully hosted architecture, including self-hosted installations. Follow the [fully hosted transition strategy](FULLY-HOSTED-TRANSITION.md) for the next work. Earlier local-first and offline-cache descriptions below are historical rollout context, not the target architecture.

## Hosted workspace rollout

Phase 7.5 builds on the local Live Canvas. Phase 6 introduces hosted workspaces incrementally under the [backend architecture decision](ARCHITECTURE.md#backend-decision-for-hosted-workspaces). Each milestone keeps the local editor and stdio companion usable on their current path.

1. **Extract the shared engine.** Package the TypeScript domain, command, validation and transaction logic. Keep browser state, rendering and persistence in the editor. Gate the move on browser/Node fixture parity and the existing editor, IndexedDB and Live Canvas tests.
2. **Prove the worker contract.** Build the supervised Node.js adapter with a versioned request/reply protocol. Exercise schema mismatches, timeouts, worker exit and restart, malformed replies, and large-board latency. Validate commands, patch/import compilation, no-ops and destructive diffs against existing fixtures.
3. **Ship hosted persistence and access control.** Add the Go modular monolith with Chi, pgx, sqlc and Goose. Implement authenticated workspaces and board permissions, PostgreSQL snapshots and revisions, transactional recovery and idempotent writes through the worker. Introduce explicit local-board import and the IndexedDB hosted cache. Require PostgreSQL integration coverage for competing writers, permission revocation during validation, repeated requests, and failed commit or backup. Verify local boards and drafts survive failed imports and conflicts.
4. **Add hosted collaboration sessions.** Add authenticated WebSocket subscriptions, revision notifications and reconnect/resync. Test two browser clients editing from the same revision, optimistic rollback and draft recovery, missed notifications, and revoked access. Keep presence ephemeral and use the same PostgreSQL commit path for every edit.

Phase 7.6 adds Remote MCP over the hosted access-control and mutation path. Scoped agent credentials support revision-checked editing, previews, and headless diagnostics alongside the local stdio workflow.

## Phase 7.4 Visual Reasoning Principles (Recorded in Phase 5.2-R)

- A node represents a coherent idea, not necessarily a single keyword.
- Essential explanations belong in visible `body` content; supplementary details belong in `notes`.
- Information density should follow the user's explanatory objective and audience; never oversimplify technical concepts merely to fit default card dimensions.
- Select shapes and dimensions (`auto`, `fixed-width`, `manual`) according to content, and mix compact and detailed nodes intentionally.
- Use semantic relationships to communicate dependencies, causality, flow, and structure, while preserving useful existing explanations during incremental revisions.
- Do not split coherent content into tiny nodes solely to satisfy an artificial text-length limit, and do not force every node to be verbose.

## Phase 5.4 — Advanced connector routing

Phase 5.4 follows the production-readiness baseline and extends the existing line and relationship editor. See [Phase 5.4](PHASE-5.4.md).

Phase 5.4-R refines direct connector editing and adds persistent connection ports. See [Phase 5.4-R](PHASE-5.4-R.md).
