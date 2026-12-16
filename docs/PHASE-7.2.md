# Phase 7.2 — Unified Commands and Atomic Transactions

Phase 7.2 unifies all persistent document mutations behind a typed, Zod-validated command and atomic transaction engine consumed by both the React editor UI and the external `visual-workspace-patch` protocol.

## Command Architecture (`src/command-types.ts`, `src/commands.ts`)

`executeCommand(state, command, context)` executes a discriminated union (`DocumentCommand`) purely and deterministically (receiving injected `now` and `nextId` via `CommandExecutionContext`) without React, DOM, or IndexedDB dependencies:

| Family | Commands | Notes |
|---|---|---|
| Nodes | `createNode`, `updateNode`, `moveNodes`, `deleteNodes`, `pasteFragment` | `deleteNodes` requires explicit `mode: 'keep-children' \| 'subtree'`; `createNode` supports deterministic placement when `position` is omitted |
| Hierarchy | `reparentNode`, `reorderChild` | `reparentNode` accepts `parent: string \| null` (attach, reparent, detach) and rejects structural cycles |
| Connections | `createConnection`, `updateConnection`, `reconnectConnection`, `reverseConnection`, `setConnectionGeometry`, `deleteConnections` | Enforces single-parent and acyclicity for `hierarchy`, allows cycles for `relation`, cleans `openNotes` on delete |
| Drawing | `createStroke`, `moveStrokes`, `deleteStrokes` | Preserves stroke-local points and validates IDs |
| Presentation | `setCollapsed`, `setNoteOpen` | `setNoteOpen` validates target is a `relation` connection |
| Layout | `applyLayoutPositions` | Commits positions computed asynchronously by `LayoutProvider` |
| Document | `renameDocument`, `replaceDocument`, `appendDocument` | Atomic document-level metadata and import transitions |

### Field & Clearing Semantics

- All command and patch schemas use Zod `.strict()`, rejecting unknown fields and non-finite coordinates.
- **Omitted (`undefined`) fields** leave existing values untouched.
- **Explicit `null`** on nullable optional fields (`notes`, `color`, `parent`, `control`, `waypoints`, `label`, `note`, or `geometry: null`) clears that field (clearing `Link.notes` resets it to `""`; clearing `Node.notes`/`Node.color` removes the optional field). Passing `null` for non-nullable fields (`title`, `position`, `tone`, `style`, `collapsed`, `open`) fails schema validation.
- **No-op commands** preserve object identity (`nextState === state`) and do not advance `editorRevision` or append undo entries.

## Atomic Transactions & Opaque Handles (`src/transactions.ts`, `src/editor-state.ts`)

1. **`prepareTransaction(snapshot, request, context)`** validates `baseMetadataTitle` and `baseFingerprint` (when provided), executes `commands` sequentially against a temporary candidate `DocumentState` (allowing later commands to reference entities created by earlier commands), runs final `validateBoard()`, computes a before-and-after `TransactionDiff`, and returns a frozen `PreparedTransaction` handle backed by a module-private `WeakMap` (preventing external callers from tampering with candidate state).
2. **`commitTransaction(prepared, deps)`** verifies single-use handle validity, checks `activeInteraction`, verifies `documentId` and `editorRevision`, runs `backupBeforeReplace` when `requiresBackup` is set (aborting cleanly on backup failure), and commits synchronously inside Zustand's `commitPreparedTransaction()` (which rechecks `activeInteraction`, `documentId`, and `editorRevision` inside the atomic state update).
3. **Unrestricted mutation escape hatches removed**: `change()`, `editPresent()`, `renameDocument()`, and `commitImport()` on the editor store have been replaced by `dispatchCommand()`, `dispatchTransaction()`, and `commitPreparedTransaction()`.

## Interaction Sessions & History Coalescing

- **Pointer drags (`drag`)**: Visual drag previews remain in React `drag` state (`workspace.tsx`) and route-grip `draft` state (`renderers.tsx`) without full-board hashing or validation per frame. Dropping commits one `moveNodes`/`moveStrokes`/`setConnectionGeometry` transaction.
- **Text editing (`text`)**: `Inspector` title/category edits start an interaction session (`beginInteraction('text')`), coalesce subsequent keystrokes (`dispatchCommand(..., { coalesce: true })`) into one undo entry, and clear the session on blur (`endInteraction()`).
- **Conflict policy**: While `activeInteraction` (`'drag' | 'text' | 'route'`) is non-null, external/patch `commitTransaction()` calls fail with `interaction_active` rather than overwriting an active human gesture.

## External Patch Protocol (`src/patch.ts`, `schemas/patch.schema.json`)

```json
{
  "format": "visual-workspace-patch",
  "version": 1,
  "documentId": "<uuid>",
  "baseFingerprint": "<sha256-hex>",
  "baseMetadata": { "title": "<optional-expected-title>" },
  "operations": []
}
```

- Supported `op` values: `node.create`, `node.update`, `node.move`, `nodes.move`, `node.delete`, `nodes.delete`, `node.reparent`, `node.reorder`, `connection.create`, `connection.update`, `connection.reconnect`, `connection.reverse`, `connection.geometry`, `connection.delete`, `hierarchy.setCollapsed`, `note.setOpen`, `document.rename`.
- **Conflict semantics**:
  - `baseFingerprint` checks canonical `Board` SHA-256 (`computeBoardFingerprint`, matching `ContextExport.fingerprint`).
  - `baseMetadata.title` checks `metadata.title`; `document.rename` requires `baseMetadata.title` so metadata mutations cannot bypass conflict detection.
  - Live UI transactions additionally check `editorRevision` (`rev-N`), which is session-local and never used as a portable patch token.
- **Patch review UI (`src/exchange-ui.tsx`)**: The `Patch` tab supports file upload, JSON paste, non-mutating validation/diff preview (including before/after changes and destructive operation callouts), stale-revision detection with refresh, and atomic apply/cancel.
- Validated patch examples: [examples/incremental-explanation.json](file:///home/broy/temp/learning/visual-workspace/examples/incremental-explanation.json) and [examples/flow-correction.json](file:///home/broy/temp/learning/visual-workspace/examples/flow-correction.json).

## Future MCP Adapter Boundary (Phase 7.3)

Future MCP tools will integrate directly with the React-free domain boundary:

1. Discover context via `exportContext()` (`src/exchange.ts`).
2. Prepare and validate via `preparePatchTransaction()` (`src/patch.ts`) or `prepareTransaction()` (`src/transactions.ts`).
3. Inspect `PreparedTransaction.diff` / structured `CommandIssue[]`.
4. Commit via `commitTransaction()` (`src/transactions.ts`) wired to `editor.getState().commitPreparedTransaction` and `saveRecoveryBackup` (`src/storage.ts`), receiving `{ transactionId, documentId, previousEditorRevision, editorRevision, affectedIds, createdIds, diff }`.

## Verification and Benchmarks

- `npm run typecheck`, `npm run lint`, `npm run schemas:check`, `npm test` (42 unit tests), `npm run build`, and `npm run test:browser` (33 Chromium Playwright tests, including `tests/patch.spec.ts`) all passed.
- Transaction benchmark ([benchmarks/transactions.mjs](file:///home/broy/temp/learning/visual-workspace/benchmarks/transactions.mjs), seed `410`):

| Metric | 100 / 30 | 1,000 / 300 | 5,000 / 1,500 |
|---|---:|---:|---:|
| Single-node update, ms | 0.21 | 0.42 | 1.39 |
| Batch create (50 nodes), ms | 14.24 | 27.64 | 78.57 |
| Batch move (100 nodes), ms | 0.88 | 0.54 | 2.41 |
| Prepare + SHA-256 (150 ops), ms | 12.53 | 34.33 | 150.07 |
| Diff computation only, ms | 0.63 | 3.96 | 19.10 |
| Atomic commit, ms | 2.08 | 5.91 | 21.08 |
| Undo / Redo, ms | 0.05 / 0.11 | 0.24 / 0.27 | 1.51 / 1.45 |

- Production browser benchmark ([benchmarks/production.mjs](file:///home/broy/temp/learning/visual-workspace/benchmarks/production.mjs) against `vite preview` + headless Chromium `1440×900`, 1 trial):
  - **100 / 30**: `ready 289.9 ms`, `dom 539`, `nodes 34`, `selectToFrame 28.6 ms`, `focusToFrame 28.6 ms`, `drag frameP95 16.8 ms`.
  - **1,000 / 300**: `ready 387.5 ms`, `dom 756`, `nodes 50`, `edges 81`, `minimap 4`, `selectToFrame 30.1 ms`, `focusToFrame 31.5 ms`, `drag frameP95 16.8 ms`.

## Final Transaction Integrity Fixes

Following merge to `main`, a targeted integrity pass resolved five edge cases before Phase 5.1:

1. **Detached Deep-Frozen Previews ([src/transactions.ts](file:///home/broy/temp/learning/visual-workspace/src/transactions.ts))**: `computeTransactionDiff()` now returns a detached recursive clone frozen bottom-up (`cloneAndFreeze`), preventing external preview consumers from mutating live or candidate entity objects (`position`, `style`, `geometry`, arrays), and `prepareTransaction()` detaches `nextViewport`.
2. **Authoritative No-op Detection ([src/transactions.ts](file:///home/broy/temp/learning/visual-workspace/src/transactions.ts), [src/editor-state.ts](file:///home/broy/temp/learning/visual-workspace/src/editor-state.ts))**: `diff.isNoOp` and `dispatchTransaction()` no longer rely solely on summary diff arrays; both perform generic `canonicalDeepEqual` structural equality across canonical `Board` and relevant `DocumentMetadata` fields (catching stroke `points`, connection `kind`, array ordering, metadata changes, and future entity fields without per-frame hashing), while `computeTransactionDiff` also tracks stroke `points` and connection `kind`.
3. **Mandatory Replacement Backup ([src/transactions.ts](file:///home/broy/temp/learning/visual-workspace/src/transactions.ts), [src/editor-state.ts](file:///home/broy/temp/learning/visual-workspace/src/editor-state.ts))**: `prepareTransaction()` derives `requiresBackup` directly from any `replaceDocument` command regardless of caller flags, and synchronous `dispatchCommand()` / `dispatchTransaction()` reject `replaceDocument` so callers cannot bypass recovery backup.
4. **Relationship Region Reporting ([src/commands.ts](file:///home/broy/temp/learning/visual-workspace/src/commands.ts), [src/transactions.ts](file:///home/broy/temp/learning/visual-workspace/src/transactions.ts))**: Connection mutations (`updateConnection`, `reconnectConnection`, `reverseConnection`, `setConnectionGeometry`, `deleteConnections`, `setNoteOpen`, `reparentNode`, `reorderChild`) include relevant endpoint and parent IDs in `affectedIds`, and `computeTransactionDiff()` feeds surviving endpoints of added/modified/deleted connections into `affectedSubtrees`.
5. **Patch Resource Limits ([src/patch.ts](file:///home/broy/temp/learning/visual-workspace/src/patch.ts), [schemas/patch.schema.json](file:///home/broy/temp/learning/visual-workspace/schemas/patch.schema.json))**: Enforces `MAX_PATCH_BYTES` (10 MiB), `MAX_PATCH_NESTING_DEPTH` (64), cyclic-object rejection (preserving non-cyclic DAG reuse), and `MAX_PATCH_OPERATIONS` (10,000 ops/batch items) on both serialized JSON strings and already-parsed object inputs as well as direct `prepareTransaction` / `dispatchTransaction` requests.

## Known Limitations

- Patch review uses an all-or-nothing preview/apply workflow (selective per-operation acceptance is not exposed in the UI).
- General-purpose visual primitives (shapes, containers, text items) and graph composition layout remain deferred to Phases 5.1 and 5.2; MCP server connectivity remains deferred to Phase 7.3.
- Firefox and mobile viewports were outside this verification run.
