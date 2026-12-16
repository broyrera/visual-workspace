# Agent instructions

Visual Workspace is a general-purpose, AI-editable visual thinking canvas, not a repository-specific mindmapping application.

Read [docs/PRD.md](docs/PRD.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/DESIGN.md](docs/DESIGN.md), [docs/ROADMAP.md](docs/ROADMAP.md), and the latest phase documentation before making changes. Follow the agreed roadmap order and implement one phase at a time without implementing later phases prematurely:

1. Phase 7.1 — Interoperability Foundation
2. Phase 7.2 — Unified Commands and Atomic Transactions
3. Phase 5.1 — General-Purpose Visual Primitives
4. Phase 5.2 — Visual Composition Engine
5. Phase 7.3 — MCP and Live Canvas Interaction
6. Phase 7.4 — Visual Reasoning Agent Skill
7. Phase 7.5 — Visual Inspection and Feedback
8. Phase 6 — Workspace Management
9. Phase 8 — Personal Release

Use TypeScript strict mode, small modules, pure domain functions, and stable IDs. Keep canonical document data independent of React Flow. Preserve the Phase 4.2 geometry-aware viewport culling, shared SVG edge rendering, and IndexedDB revision-safe persistence. Do not introduce a backend, authentication, paid SDK, collaboration, or cloud sync without approval. Verify dependency licenses and pin versions. Avoid unnecessary abstractions and duplicate state. Never delete or overwrite user data on failed imports, conflicts, or migrations.

For each change: inspect existing code, describe scope, implement incrementally, run typecheck/lint/unit tests/browser tests/build, and report failures or environment limits honestly. Add regression tests for hierarchy, visibility, focus, persistence, interoperability, and undo. Do not claim browser interactions work unless tested. Preserve unrelated changes. Never commit secrets. Keep `README.md` setup commands current. Use a dark muted design with no glow, decorative gradients, or unnecessary animation.
