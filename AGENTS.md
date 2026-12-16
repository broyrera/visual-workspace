# Agent instructions
Read docs/PRD.md, docs/ARCHITECTURE.md and docs/DESIGN.md before implementation. Treat them as proposed v0.1 requirements. Report conflicts and unresolved decisions rather than silently inventing requirements.

Start with a small proof of concept, not the entire product. Validate subtree collapse, relational notes, one-hop focus, freehand drawing and shared viewport coordinates. Record results and tradeoffs in docs/POC.md. Stop for review before locking the canvas engine or expanding scope.

Use TypeScript strict mode, small modules, pure domain functions and stable IDs. Keep document data independent of React Flow. Do not introduce a backend, authentication, paid SDK, collaboration or cloud sync without approval. Verify dependency licenses and pin versions. Avoid unnecessary abstractions and duplicate state. Do not delete user data on failed imports or migrations.

For each change: inspect existing code, describe scope, implement, run lint/typecheck/tests/build, and report failures honestly. Add regression tests for hierarchy, visibility, focus, persistence and undo. Do not claim browser interactions work unless tested. Preserve unrelated changes. Never commit secrets. Keep README setup commands current. Use dark muted design; no glow, decorative gradients or unnecessary animation.

First task: initialize the Vite React TypeScript project if absent, implement the POC described in ARCHITECTURE.md, and provide run instructions, test results, screenshots if available, and open issues. Do not implement the full roadmap in one task.
