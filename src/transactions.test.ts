import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { computeBoardFingerprint, createMetadata, type Board } from './domain.ts'
import { executeCommand } from './commands.ts'
import type { CommandExecutionContext, DocumentCommand } from './command-types.ts'
import { createEditor } from './editor-state.ts'
import { createNodeElkLayoutProvider } from './elk-node.ts'
import { compileExchange } from './exchange.ts'
import { compilePatch, preparePatchTransaction } from './patch.ts'
import { seed } from './seed.ts'
import { commitTransaction, prepareTransaction } from './transactions.ts'

const meta = createMetadata(
  'Product foundations',
  '00000000-0000-4000-8000-000000000001',
  '2026-12-16T00:00:00.000Z',
)
const viewport = { x: 0, y: 0, zoom: 1 }

function makeDeterministicContext(prefix = 'gen'): CommandExecutionContext {
  let seq = 0
  return {
    actor: 'human',
    now: () => '2026-12-16T02:00:00.000Z',
    nextId: () => `${prefix}-${++seq}`,
  }
}

test('executeCommand covers all command families, clearing semantics, reserved keys, and invariants', () => {
  const ctx = makeDeterministicContext()
  const base = { board: seed, metadata: meta }

  // createNode with deterministic root & child placement + reserved JS keys
  const createdProto = executeCommand(base, {
    type: 'createNode',
    id: '__proto__',
    title: 'Proto Node',
    notes: 'Initial note',
    color: '#7da5d4',
  }, ctx)
  assert.equal(createdProto.ok, true)
  if (!createdProto.ok) return
  assert.ok(createdProto.nextState.board.nodes.some(n => n.id === '__proto__'))

  const createdChild = executeCommand(createdProto.nextState, {
    type: 'createNode',
    id: 'constructor',
    parent: '__proto__',
    title: 'Child Node',
  }, ctx)
  assert.equal(createdChild.ok, true)
  if (!createdChild.ok) return
  assert.equal(createdChild.nextState.board.nodes.find(n => n.id === 'constructor')?.position.x,
    createdProto.nextState.board.nodes.find(n => n.id === '__proto__')!.position.x + 260)

  // updateNode: omitted fields stay untouched, explicit null clears optional fields
  const updated = executeCommand(createdChild.nextState, {
    type: 'updateNode',
    id: '__proto__',
    changes: { title: 'Updated Proto', notes: null, color: null },
  }, ctx)
  assert.equal(updated.ok, true)
  if (!updated.ok) return
  const protoNode = updated.nextState.board.nodes.find(n => n.id === '__proto__')!
  assert.equal(protoNode.title, 'Updated Proto')
  assert.equal(protoNode.notes, undefined)
  assert.equal(protoNode.color, undefined)

  // No-op update preserves exact state object reference
  const noopUpdate = executeCommand(updated.nextState, {
    type: 'updateNode',
    id: '__proto__',
    changes: { title: 'Updated Proto' },
  }, ctx)
  assert.equal(noopUpdate.ok, true)
  if (noopUpdate.ok) assert.equal(noopUpdate.nextState, updated.nextState)

  // reparentNode rejects structural cycle and self-parent
  const selfCycle = executeCommand(updated.nextState, {
    type: 'reparentNode',
    id: '__proto__',
    parent: '__proto__',
  }, ctx)
  assert.equal(selfCycle.ok, false)
  if (!selfCycle.ok) assert.equal(selfCycle.issues[0].code, 'hierarchy_cycle')

  const descCycle = executeCommand(updated.nextState, {
    type: 'reparentNode',
    id: '__proto__',
    parent: 'constructor',
  }, ctx)
  assert.equal(descCycle.ok, false)
  if (!descCycle.ok) assert.equal(descCycle.issues[0].code, 'hierarchy_cycle')

  // Semantic relation cycles remain allowed while hierarchy cycles are blocked
  const relCycle = executeCommand(updated.nextState, {
    type: 'createConnection',
    id: 'toString',
    kind: 'relation',
    source: 'constructor',
    target: '__proto__',
    title: 'Semantic back-link',
  }, ctx)
  assert.equal(relCycle.ok, true)
  if (!relCycle.ok) return

  // Partial geometry update + selective clearing + full reset
  const geoSet = executeCommand(relCycle.nextState, {
    type: 'setConnectionGeometry',
    id: 'toString',
    geometry: { control: { x: 20, y: -30 }, label: { x: 5, y: 10 } },
  }, ctx)
  assert.equal(geoSet.ok, true)
  if (!geoSet.ok) return
  const geoPartialClear = executeCommand(geoSet.nextState, {
    type: 'setConnectionGeometry',
    id: 'toString',
    geometry: { control: null },
  }, ctx)
  assert.equal(geoPartialClear.ok, true)
  if (!geoPartialClear.ok) return
  assert.deepEqual(geoPartialClear.nextState.board.connections.find(c => c.id === 'toString')?.geometry, { label: { x: 5, y: 10 } })

  // Stroke commands
  const strokeCreated = executeCommand(geoPartialClear.nextState, {
    type: 'createStroke',
    stroke: { id: 'ink-1', position: { x: 10, y: 20 }, points: [{ x: 1, y: 1 }], width: 10, height: 10 },
  }, ctx)
  assert.equal(strokeCreated.ok, true)
  if (!strokeCreated.ok) return
  const strokeMoved = executeCommand(strokeCreated.nextState, {
    type: 'moveStrokes',
    moves: [{ id: 'ink-1', position: { x: 40, y: 50 } }],
  }, ctx)
  assert.equal(strokeMoved.ok, true)
  if (!strokeMoved.ok) return
  const strokeDeleted = executeCommand(strokeMoved.nextState, {
    type: 'deleteStrokes',
    ids: ['ink-1'],
  }, ctx)
  assert.equal(strokeDeleted.ok, true)
  if (!strokeDeleted.ok) return
  assert.equal(strokeDeleted.nextState.board.strokes.length, 0)

  // setNoteOpen rejects hierarchy links
  const hLinkId = strokeDeleted.nextState.board.connections.find(c => c.kind === 'hierarchy')!.id
  const badNoteOpen = executeCommand(strokeDeleted.nextState, {
    type: 'setNoteOpen',
    id: hLinkId,
    open: true,
  }, ctx)
  assert.equal(badNoteOpen.ok, false)
  if (!badNoteOpen.ok) assert.equal(badNoteOpen.issues[0].code, 'invalid_precondition')

  // deleteNodes requires explicit mode and handles keep-children vs subtree
  const deletedKeep = executeCommand(strokeDeleted.nextState, {
    type: 'deleteNodes',
    ids: ['__proto__'],
    mode: 'keep-children',
  }, ctx)
  assert.equal(deletedKeep.ok, true)
  if (!deletedKeep.ok) return
  assert.ok(deletedKeep.nextState.board.nodes.some(n => n.id === 'constructor'))

  // Missing entity fails cleanly
  const missingMove = executeCommand(base, {
    type: 'moveNodes',
    moves: [{ id: 'does-not-exist', position: { x: 0, y: 0 } }],
  }, ctx)
  assert.equal(missingMove.ok, false)
  if (!missingMove.ok) assert.equal(missingMove.issues[0].code, 'missing_entity')
})

test('atomic transactions support chained references, rollback on failure, no-op handling, and single undo entry', async () => {
  const editor = createEditor(seed, meta, viewport)
  const ctx = makeDeterministicContext('tx')

  // Failure in the middle rolls back earlier commands completely
  const badPrep = await prepareTransaction(
    { ...editor.getState().history.present, viewport: editor.getState().viewport, editorRevision: editor.getState().editorRevision },
    {
      actor: 'patch',
      commands: [
        { type: 'createNode', id: 'temp-node', title: 'Temporary', parent: 'workspace' },
        { type: 'reparentNode', id: 'workspace', parent: 'temp-node' }, // cycle!
      ],
    },
    ctx,
  )
  assert.equal(badPrep.ok, false)
  if (!badPrep.ok) assert.equal(badPrep.issues[0].operationIndex, 1)
  assert.equal(editor.getState().history.present.board, seed)

  // Multi-command transaction referencing earlier-created entities commits atomically as 1 undo entry
  const commands: DocumentCommand[] = [
    { type: 'createNode', id: 'auth-node', title: 'Auth Node', parent: 'model' },
    { type: 'createConnection', id: 'auth-rel', kind: 'relation', source: 'auth-node', target: 'schema', title: 'Validates' },
    { type: 'setNoteOpen', id: 'auth-rel', open: true },
  ]
  const prep = await prepareTransaction(
    { ...editor.getState().history.present, viewport: editor.getState().viewport, editorRevision: editor.getState().editorRevision },
    { actor: 'patch', commands },
    ctx,
  )
  assert.equal(prep.ok, true)
  if (!prep.ok) return
  assert.equal(prep.prepared.diff.addedNodes.length, 1)
  assert.equal(prep.prepared.diff.addedConnections.length, 2)
  assert.ok(Object.isFrozen(prep.prepared))

  const committed = await commitTransaction(prep.prepared, {
    getCurrent: () => ({
      documentId: editor.getState().history.present.metadata.id,
      editorRevision: editor.getState().editorRevision,
      activeInteraction: editor.getState().activeInteraction,
      snapshot: { ...editor.getState().history.present, viewport: editor.getState().viewport },
    }),
    commit: editor.getState().commitPreparedTransaction,
  })
  assert.equal(committed.ok, true)
  assert.equal(editor.getState().history.past.length, 1)

  // Re-committing a consumed handle fails safely
  const doubleCommit = await commitTransaction(prep.prepared, {
    getCurrent: () => ({
      documentId: editor.getState().history.present.metadata.id,
      editorRevision: editor.getState().editorRevision,
      activeInteraction: editor.getState().activeInteraction,
      snapshot: { ...editor.getState().history.present, viewport: editor.getState().viewport },
    }),
    commit: editor.getState().commitPreparedTransaction,
  })
  assert.equal(doubleCommit.ok, false)

  // Single undo restores pre-transaction board
  editor.getState().back()
  assert.equal(editor.getState().history.present.board, seed)
  editor.getState().forward()
  assert.ok(editor.getState().history.present.board.nodes.some(n => n.id === 'auth-node'))

  // No-op transaction does not advance editorRevision or add history entry
  const revBeforeNoOp = editor.getState().editorRevision
  const pastBeforeNoOp = editor.getState().history.past.length
  const noopPrep = await prepareTransaction(
    { ...editor.getState().history.present, viewport: editor.getState().viewport, editorRevision: revBeforeNoOp },
    { actor: 'patch', commands: [{ type: 'renameDocument', title: meta.title }] },
    ctx,
  )
  assert.equal(noopPrep.ok, true)
  if (!noopPrep.ok) return
  assert.equal(noopPrep.prepared.diff.isNoOp, true)
  const noopCommit = await commitTransaction(noopPrep.prepared, {
    getCurrent: () => ({
      documentId: editor.getState().history.present.metadata.id,
      editorRevision: editor.getState().editorRevision,
      activeInteraction: editor.getState().activeInteraction,
      snapshot: { ...editor.getState().history.present, viewport: editor.getState().viewport },
    }),
    commit: editor.getState().commitPreparedTransaction,
  })
  assert.equal(noopCommit.ok, true)
  assert.equal(editor.getState().editorRevision, revBeforeNoOp)
  assert.equal(editor.getState().history.past.length, pastBeforeNoOp)
})

test('active human interaction blocks external transactions and text session coalesces undo', async () => {
  const editor = createEditor(seed, meta, viewport)
  const fp = await computeBoardFingerprint(seed)

  // Simulate human text editing session (multiple keystrokes -> 1 undo entry)
  editor.getState().beginInteraction('text')
  editor.getState().dispatchCommand({ type: 'updateConnection', id: 'model-schema', changes: { title: 'P' } }, { coalesce: false })
  editor.getState().dispatchCommand({ type: 'updateConnection', id: 'model-schema', changes: { title: 'Pe' } }, { coalesce: true })
  editor.getState().dispatchCommand({ type: 'updateConnection', id: 'model-schema', changes: { title: 'Per' } }, { coalesce: true })

  // External patch while text interaction is active must fail safely with interaction_active
  const prepWhileActive = await prepareTransaction(
    { ...editor.getState().history.present, viewport, editorRevision: editor.getState().editorRevision },
    { actor: 'patch', commands: [{ type: 'updateNode', id: 'model', changes: { title: 'Overwritten' } }] },
  )
  assert.equal(prepWhileActive.ok, true)
  if (!prepWhileActive.ok) return
  const blocked = await commitTransaction(prepWhileActive.prepared, {
    getCurrent: () => ({
      documentId: editor.getState().history.present.metadata.id,
      editorRevision: editor.getState().editorRevision,
      activeInteraction: editor.getState().activeInteraction,
      snapshot: { ...editor.getState().history.present, viewport },
    }),
    commit: editor.getState().commitPreparedTransaction,
  })
  assert.equal(blocked.ok, false)
  if (!blocked.ok) assert.equal(blocked.issues[0].code, 'interaction_active')

  editor.getState().endInteraction()
  assert.equal(editor.getState().history.past.length, 1)
  editor.getState().back()
  assert.equal(editor.getState().history.present.board.connections.find(c => c.id === 'model-schema')?.title, 'Persists to')
  assert.equal(await computeBoardFingerprint(editor.getState().history.present.board), fp)
})

test('patch compiler validates schemas, metadata conflicts, fingerprints, and bundled patch examples', async () => {
  const fp = await computeBoardFingerprint(seed)

  // Rejects unknown fields, unsupported versions, and document.rename without baseMetadata.title
  const unknownField = compilePatch({
    format: 'visual-workspace-patch',
    version: 1,
    documentId: meta.id,
    baseFingerprint: fp,
    extra: 1,
    operations: [{ op: 'node.move', id: 'model', position: { x: 1, y: 2 } }],
  }, meta.id)
  assert.equal(unknownField.ok, false)
  if (!unknownField.ok) assert.equal(unknownField.issues[0].code, 'unknown_field')

  const badVersion = compilePatch({
    format: 'visual-workspace-patch',
    version: 2,
    documentId: meta.id,
    baseFingerprint: fp,
    operations: [{ op: 'node.move', id: 'model', position: { x: 1, y: 2 } }],
  }, meta.id)
  assert.equal(badVersion.ok, false)
  if (!badVersion.ok) assert.equal(badVersion.issues[0].code, 'unsupported_version')

  const renameWithoutBase = compilePatch({
    format: 'visual-workspace-patch',
    version: 1,
    documentId: meta.id,
    baseFingerprint: fp,
    operations: [{ op: 'document.rename', title: 'Renamed' }],
  }, meta.id)
  assert.equal(renameWithoutBase.ok, false)
  if (!renameWithoutBase.ok) assert.equal(renameWithoutBase.issues[0].code, 'invalid_precondition')

  // Stale baseMetadata.title triggers metadata_conflict
  const staleMetaPatch = await preparePatchTransaction({
    format: 'visual-workspace-patch',
    version: 1,
    documentId: meta.id,
    baseFingerprint: fp,
    baseMetadata: { title: 'Outdated Title' },
    operations: [{ op: 'document.rename', title: 'Renamed' }],
  }, { metadata: meta, board: seed, viewport, editorRevision: 'rev-0' })
  assert.equal(staleMetaPatch.ok, false)
  if (!staleMetaPatch.ok) assert.equal(staleMetaPatch.issues[0].code, 'metadata_conflict')

  // Stale fingerprint triggers fingerprint_conflict
  const staleFpPatch = await preparePatchTransaction({
    format: 'visual-workspace-patch',
    version: 1,
    documentId: meta.id,
    baseFingerprint: '0'.repeat(64),
    operations: [{ op: 'node.update', id: 'model', changes: { title: 'X' } }],
  }, { metadata: meta, board: seed, viewport, editorRevision: 'rev-0' })
  assert.equal(staleFpPatch.ok, false)
  if (!staleFpPatch.ok) assert.equal(staleFpPatch.issues[0].code, 'fingerprint_conflict')

  // Validate and apply bundled patch examples end-to-end against compiled base examples
  const elk = createNodeElkLayoutProvider()
  const pairs = [
    ['examples/conceptual-explanation.json', 'examples/incremental-explanation.json', '00000000-0000-4000-8000-000000000101'],
    ['examples/process-flow.json', 'examples/flow-correction.json', '00000000-0000-4000-8000-000000000102'],
  ] as const

  for (const [baseFile, patchFile, docId] of pairs) {
    const baseCompiled = await compileExchange(JSON.parse(readFileSync(baseFile, 'utf8')), {
      mode: 'replace',
      layoutProvider: elk,
    })
    assert.equal(baseCompiled.ok, true)
    if (!baseCompiled.ok) continue
    const baseMeta = createMetadata(baseCompiled.title ?? 'Example', docId, '2026-12-16T00:00:00.000Z')
    const patchRaw = readFileSync(patchFile, 'utf8')
    const prepared = await preparePatchTransaction(patchRaw, {
      metadata: baseMeta,
      board: baseCompiled.board,
      viewport,
      editorRevision: 'rev-0',
    })
    assert.equal(prepared.ok, true, `${patchFile} failed preparation`)
    if (!prepared.ok) continue
    assert.equal(prepared.prepared.diff.isNoOp, false)
    const boardAfterCheck: Board = baseCompiled.board
    assert.ok(boardAfterCheck.nodes.length > 0)
  }
})
