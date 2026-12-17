# Visual Reasoning Examples

See the ready-to-import JSON files under `examples/ai-explanations/`:

1. `examples/ai-explanations/technical-concept.json` — **Database Transaction Isolation Levels** (mixed density: compact actor/anomaly tags + multi-sentence explanatory cards + bulleted lists + containers + semantic connections).
2. `examples/ai-explanations/system-architecture.json` — **Event-Driven Order Processing** (multiple service containers + sync/async semantic connections).
3. `examples/ai-explanations/decision-flow.json` — **Production Incident Triage** (diamond decisions, branch conditions, and escalation paths).
4. `examples/ai-explanations/business-brainstorming.json` — **B2B SaaS Growth Strategy** (non-technical brainstorming with sticky notes, opportunity containers, and trade-off links).

## Incremental Follow-Up Walkthrough

Suppose the user already has `technical-concept.json` (Database Transaction Isolation Levels) on the canvas and asks:

> "Add PostgreSQL's MVCC note to Repeatable Read, and show how Serializable Snapshot Isolation (SSI) detects write skew."

1. Call `get_canvas_state` → get `documentId`, `editorRevision`, `contentFingerprint`.
2. Call `get_canvas_context` (`scope: "board"`) → find `iso-repeatable` and `iso-serializable`.
3. Call `apply_canvas_patch` with `expectedRevision` and two atomic operations:
   - `entity.update` on `iso-repeatable` appending the PostgreSQL snapshot detail to `body`.
   - `entity.create` adding a compact explanatory card `ssi-mechanism` ("SSI Conflict Detection") + `connection.create` linking `iso-serializable` → `ssi-mechanism` (`title: "Tracks rw-antidependencies"`).
4. Call `check_canvas` → confirm 0 overlaps or clipping.
5. Call `focus_canvas` (`entityIds: ["iso-repeatable", "iso-serializable", "ssi-mechanism"]`) so the user sees the exact update.
6. Reply concisely explaining the addition without dumping raw JSON.
