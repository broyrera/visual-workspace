# Phase 6.1–6.2 — Shared document engine and worker foundation

Use Node.js 24, npm, and Go 1.24 or newer on the current branch. See [Phase 6.3](PHASE-6.3.md) to enable hosted persistence. From the repository root run `npm ci` and `npm run api`. The API defaults to `127.0.0.1:8080`.

```sh
curl http://127.0.0.1:8080/healthz
curl http://127.0.0.1:8080/readyz
```

Readiness returns HTTP 503 until the supervised child completes a compatible handshake. With the database URL unset, the API exposes health and readiness. Set `VISUAL_WORKSPACE_API_ADDR` or `VISUAL_WORKSPACE_NODE` to override the listen address or Node executable. When starting the compiled Go binary from a different working directory, set `VISUAL_WORKSPACE_ENGINE_ENTRY` to the absolute path of `apps/engine-worker/src/main.ts`. The worker runs the checked-in TypeScript with Node’s type stripping.

The independent browser workflow still uses `npm run dev`, `npm run mcp`, and `npm run setup:antigravity`. Rendering, capture, editor state and IndexedDB remain in the browser. The shared workspace package provides document and semantic schemas, geometry, commands, evaluation, exchange, layout contracts and diagnostics. The browser continues to prepare and commit through its existing local transaction API.

## Internal worker protocol

For a manual handshake from the repository root, use:

```sh
echo '{"protocolVersion":1,"correlationId":"local-check","operation":"handshake","documentId":null,"baseRevision":null}' | npm run --silent engine:worker
```

Requests and responses use one UTF-8 JSON message per line. Responses echo the protocol version, correlation ID, operation, document ID and base revision. Base revisions are canonical nonnegative PostgreSQL bigint values encoded as strings. For document operations the caller supplies the authoritative Board v4 and metadata under `snapshot`, with the matching identity in the envelope. Document validation separately accepts legacy boards and returns their validated canonical form.

| Operation | Additional fields and result |
| --- | --- |
| `handshake` | Use null document ID and base revision. Returns the worker build, canonical Board versions and supported operations. |
| `validate_document` | Supply `board`. Returns a validated and migrated board. |
| `fingerprint` | Returns the snapshot’s canonical board fingerprint. |
| `evaluate_commands` | Supply `commands` and optional `baseFingerprint` and `baseMetadataTitle`. |
| `evaluate_patch` | Supply `patch`. The existing patch compiler checks its document identity, fingerprint and title preconditions. |
| `compile_exchange` | Supply `exchange` and `mode` of `append` or `replace`. Returns a candidate with import ID mapping and layout fallback information. |
| `export_context` | Supply a context `scope` and optional `entityIds`, `includeNotes` and `includeGeometry`. |
| `layout` | Supply `layout` with algorithm `mindmap` or `composition` and the relevant scope and options. Returns proposed positions. |
| `visual_diagnostics` | Returns the bounded document diagnostics report. |

Each mutation operation takes `execution: { timestamp, idSeed }`. Use a trusted timestamp and an operation-specific seed. Reuse that pair when evaluating the same attempt. A candidate includes the board, metadata, fingerprint, diff, affected and created IDs, warnings, no-op status and backup requirement. The worker holds no document state and returns no commit handle. The hosted persistence layer checks the expected revision and commits the candidate and any required backup atomically.

The supervisor runs one request at a time with an eight-entry queue, a ten-second request deadline including queue time, and a five-second startup deadline. It rejects mismatched replies and restarts the child after timeouts, pipe failures, or malformed replies. Frames are capped at 32 MiB, and the engine applies the existing 10 MiB document and patch limits. Invalid domain mutations return issues and leave the worker available.
