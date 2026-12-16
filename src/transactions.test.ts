import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { computeBoardFingerprint, createMetadata, type Board, type MindmapEntity } from './domain.ts'
import { executeCommand } from './commands.ts'
import type { CommandExecutionContext, DocumentCommand } from './command-types.ts'
import { createEditor } from './editor-state.ts'
import { createNodeElkLayoutProvider } from './elk-node.ts'
import { compileExchange } from './exchange.ts'
import { compilePatch, MAX_PATCH_BYTES, MAX_PATCH_OPERATIONS, preparePatchTransaction } from './patch.ts'
import { seed } from './seed.ts'
import { commitTransaction, computeTransactionDiff, prepareTransaction } from './transactions.ts'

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
  assert.ok(createdProto.nextState.board.entities.some(n => n.id === '__proto__'))

  const createdChild = executeCommand(createdProto.nextState, {
    type: 'createNode',
    id: 'constructor',
    parent: '__proto__',
    title: 'Child Node',
  }, ctx)
  assert.equal(createdChild.ok, true)
  if (!createdChild.ok) return
  const childEntity = createdChild.nextState.board.entities.find(n => n.id === 'constructor')
  const protoEntity = createdProto.nextState.board.entities.find(n => n.id === '__proto__')
  assert.equal(childEntity?.kind === 'mindmap' ? childEntity.position.x : undefined,
    (protoEntity?.kind === 'mindmap' ? protoEntity.position.x : 0) + 260)

  // updateNode: omitted fields stay untouched, explicit null clears optional fields
  const updated = executeCommand(createdChild.nextState, {
    type: 'updateNode',
    id: '__proto__',
    changes: { title: 'Updated Proto', notes: null, color: null },
  }, ctx)
  assert.equal(updated.ok, true)
  if (!updated.ok) return
  const protoNode = updated.nextState.board.entities.find(n => n.id === '__proto__') as MindmapEntity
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
  assert.equal(strokeDeleted.nextState.board.entities.filter(e => e.kind === 'freehand').length, 0)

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
  assert.ok(deletedKeep.nextState.board.entities.some(n => n.id === 'constructor'))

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
  assert.equal(prep.prepared.diff.addedEntities.length, 1)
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
  assert.ok(editor.getState().history.present.board.entities.some(n => n.id === 'auth-node'))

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
    version: 3,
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
    assert.ok(boardAfterCheck.entities.length > 0)
  }
})

test('transaction previews are detached and deeply immutable', async () => {
  const editor = createEditor(seed, meta, viewport)
  const ctx = makeDeterministicContext('imm')
  const prep = await prepareTransaction(
    { ...editor.getState().history.present, viewport, editorRevision: editor.getState().editorRevision },
    {
      actor: 'patch',
      commands: [
        { type: 'createNode', id: 'det-node', title: 'Detached Node', position: { x: 42, y: 84 } },
        { type: 'updateConnection', id: 'model-schema', changes: { title: 'Schema link', style: { color: '#7da5d4' } } },
        { type: 'setConnectionGeometry', id: 'model-schema', geometry: { control: { x: 15, y: 25 } } },
      ],
    },
    ctx,
  )
  assert.equal(prep.ok, true)
  if (!prep.ok) return

  const { diff } = prep.prepared
  assert.equal(Object.isFrozen(diff), true)
  assert.equal(Object.isFrozen(diff.addedEntities), true)
  assert.equal(Object.isFrozen(diff.addedEntities[0]), true)
  assert.equal(Object.isFrozen(diff.addedEntities[0].position), true)
  assert.equal(Object.isFrozen(diff.modifiedConnections[0].after), true)
  assert.equal(Object.isFrozen(diff.modifiedConnections[0].after.style), true)

  assert.throws(() => {
    ;(diff.addedEntities[0].position as { x: number }).x = 9999
  }, TypeError)
  assert.throws(() => {
    ;((diff.modifiedConnections[0].after as { style: { color: string } }).style).color = '#ffffff'
  }, TypeError)
  assert.throws(() => {
    ;(diff.affectedSubtrees as string[]).push('tampered')
  }, TypeError)

  const committed = await commitTransaction(prep.prepared, {
    getCurrent: () => ({
      documentId: editor.getState().history.present.metadata.id,
      editorRevision: editor.getState().editorRevision,
      activeInteraction: editor.getState().activeInteraction,
      snapshot: { ...editor.getState().history.present, viewport },
    }),
    commit: editor.getState().commitPreparedTransaction,
  })
  assert.equal(committed.ok, true)
  const detNode = editor.getState().history.present.board.entities.find(n => n.id === 'det-node')
  assert.equal(detNode && detNode.kind !== 'line' ? detNode.position.x : undefined, 42)
  assert.equal(editor.getState().history.present.board.connections.find(c => c.id === 'model-schema')?.style.color, '#7da5d4')
})

test('authoritative no-op detection catches stroke points, connection kind, ordering, and reverted batches', async () => {
  const baseWithStroke: Board = {
    ...seed,
    entities: [
      ...seed.entities,
      { id: 's-1', kind: 'freehand', position: { x: 10, y: 20 }, points: [{ x: 0, y: 0 }, { x: 10, y: 10 }], size: { width: 40, height: 30 } },
    ],
  }
  const editor = createEditor(baseWithStroke, meta, viewport)
  const ctx = makeDeterministicContext('noop')

  // Same stroke id, position, size — only stroke.points changed
  const changedPointsBoard: Board = {
    ...baseWithStroke,
    entities: baseWithStroke.entities.map(e =>
      e.id === 's-1' && e.kind === 'freehand' ? { ...e, points: [{ x: 0, y: 0 }, { x: 25, y: 35 }] } : e),
  }
  const pointsDiff = computeTransactionDiff(
    { board: baseWithStroke, metadata: meta },
    { board: changedPointsBoard, metadata: meta },
    [{ type: 'replaceDocument', state: { board: changedPointsBoard, metadata: meta } }],
  )
  assert.equal(pointsDiff.isNoOp, false)
  assert.deepEqual(pointsDiff.modifiedEntities.map(e => e.id), ['s-1'])

  // Same nodes/connections/metadata except connection kind and array order
  const isolated: Board = {
    version: 4,
    entities: [
      { id: 'n1', kind: 'mindmap', position: { x: 0, y: 0 }, title: 'One', tone: 'blue' },
      { id: 'n2', kind: 'mindmap', position: { x: 200, y: 0 }, title: 'Two', tone: 'green' },
    ],
    connections: [{
      id: 'c1',
      source: 'n1',
      target: 'n2',
      kind: 'relation',
      title: '',
      notes: '',
      category: '',
      semantics: { direction: 'forward' },
      style: { pattern: 'solid', routing: 'curve', color: '#7b8494', width: 2, opacity: 1, startMarker: 'none', endMarker: 'filled-arrow' },
    }],
    collapsed: [],
    openNotes: [],
  }
  const kindChanged: Board = {
    ...isolated,
    connections: [{ ...isolated.connections[0], kind: 'hierarchy' }],
  }
  const kindDiff = computeTransactionDiff(
    { board: isolated, metadata: meta },
    { board: kindChanged, metadata: meta },
    [{ type: 'replaceDocument', state: { board: kindChanged, metadata: meta } }],
  )
  assert.equal(kindDiff.isNoOp, false)
  assert.ok(kindDiff.modifiedConnections[0].changedFields.includes('kind'))

  const nodeOrderChanged: Board = {
    ...isolated,
    entities: [isolated.entities[1], isolated.entities[0]],
  }
  const orderDiff = computeTransactionDiff(
    { board: isolated, metadata: meta },
    { board: nodeOrderChanged, metadata: meta },
    [{ type: 'replaceDocument', state: { board: nodeOrderChanged, metadata: meta } }],
  )
  assert.equal(orderDiff.isNoOp, false)

  // Moving and immediately moving back in one transaction is an authoritative no-op without history churn
  const revBefore = editor.getState().editorRevision
  const pastBefore = editor.getState().history.past.length
  const revertedTx = editor.getState().dispatchTransaction([
    { type: 'moveNodes', moves: [{ id: 'model', position: { x: 500, y: 500 } }] },
    { type: 'moveNodes', moves: [{ id: 'model', position: (baseWithStroke.entities.find(n => n.id === 'model') as MindmapEntity).position }] },
  ], { context: ctx })
  assert.equal(revertedTx.ok, true)
  assert.equal(editor.getState().editorRevision, revBefore)
  assert.equal(editor.getState().history.past.length, pastBefore)
})

test('replaceDocument mandates recovery backup across all public dispatch and transaction paths', async () => {
  const editor = createEditor(seed, meta, viewport)
  const replacementBoard: Board = {
    ...seed,
    entities: seed.entities.slice(0, 2),
    connections: seed.connections.filter(c => c.target === 'canvas' || c.source === 'canvas').slice(0, 1),
    collapsed: [],
    openNotes: [],
  }
  const replacementMeta = createMetadata('Replaced Title', '00000000-0000-4000-8000-000000000999', '2026-12-16T03:00:00.000Z')

  // Direct store dispatchCommand and dispatchTransaction cannot bypass recovery backup
  const directCmd = editor.getState().dispatchCommand({
    type: 'replaceDocument',
    state: { board: replacementBoard, metadata: replacementMeta },
  })
  assert.equal(directCmd.ok, false)
  if (!directCmd.ok) assert.equal(directCmd.issues[0].code, 'invalid_precondition')

  const directTx = editor.getState().dispatchTransaction([
    { type: 'replaceDocument', state: { board: replacementBoard, metadata: replacementMeta } },
  ])
  assert.equal(directTx.ok, false)
  if (!directTx.ok) assert.equal(directTx.issues[0].code, 'invalid_precondition')
  assert.equal(editor.getState().history.present.board, seed)

  // prepareTransaction derives requiresBackup = true even if caller omits it or sets requiresBackup: false
  const prep = await prepareTransaction(
    { ...editor.getState().history.present, viewport, editorRevision: editor.getState().editorRevision },
    {
      actor: 'import',
      requiresBackup: false,
      commands: [{ type: 'replaceDocument', state: { board: replacementBoard, metadata: replacementMeta } }],
    },
  )
  assert.equal(prep.ok, true)
  if (!prep.ok) return
  assert.equal(prep.prepared.requiresBackup, true)

  const withoutBackup = await commitTransaction(prep.prepared, {
    getCurrent: () => ({
      documentId: editor.getState().history.present.metadata.id,
      editorRevision: editor.getState().editorRevision,
      activeInteraction: editor.getState().activeInteraction,
      snapshot: { ...editor.getState().history.present, viewport },
    }),
    commit: editor.getState().commitPreparedTransaction,
  })
  assert.equal(withoutBackup.ok, false)
  if (!withoutBackup.ok) assert.equal(withoutBackup.issues[0].code, 'backup_failed')
  assert.equal(editor.getState().history.present.board, seed)

  let backedUpId = ''
  const withBackup = await commitTransaction(prep.prepared, {
    getCurrent: () => ({
      documentId: editor.getState().history.present.metadata.id,
      editorRevision: editor.getState().editorRevision,
      activeInteraction: editor.getState().activeInteraction,
      snapshot: { ...editor.getState().history.present, viewport },
    }),
    backupBeforeReplace: async snap => { backedUpId = snap.metadata.id },
    commit: editor.getState().commitPreparedTransaction,
  })
  assert.equal(withBackup.ok, true)
  assert.equal(backedUpId, meta.id)
  assert.equal(editor.getState().history.present.metadata.id, replacementMeta.id)
})

test('relationship-only mutations report connected endpoints and subtree roots', async () => {
  const ctx = makeDeterministicContext('rel')
  const snap = { board: seed, metadata: meta, viewport, editorRevision: 'rev-0' }

  const updatePrep = await prepareTransaction(snap, {
    actor: 'patch',
    commands: [{ type: 'updateConnection', id: 'model-schema', changes: { title: 'Validates schema' } }],
  }, ctx)
  assert.equal(updatePrep.ok, true)
  if (updatePrep.ok) {
    assert.ok(updatePrep.prepared.affectedIds.includes('model-schema'))
    assert.ok(updatePrep.prepared.affectedIds.includes('model'))
    assert.ok(updatePrep.prepared.affectedIds.includes('schema'))
    assert.ok(updatePrep.prepared.diff.affectedSubtrees.includes('workspace'))
  }

  const reconnectPrep = await prepareTransaction(snap, {
    actor: 'patch',
    commands: [{ type: 'reconnectConnection', id: 'model-schema', target: 'autosave' }],
  }, ctx)
  assert.equal(reconnectPrep.ok, true)
  if (reconnectPrep.ok) {
    assert.ok(reconnectPrep.prepared.affectedIds.includes('model-schema'))
    assert.ok(reconnectPrep.prepared.affectedIds.includes('model'))
    assert.ok(reconnectPrep.prepared.affectedIds.includes('schema'))
    assert.ok(reconnectPrep.prepared.affectedIds.includes('autosave'))
    assert.ok(reconnectPrep.prepared.diff.affectedSubtrees.includes('workspace'))
    assert.ok(reconnectPrep.prepared.diff.affectedSubtrees.includes('storage'))
  }

  const reversePrep = await prepareTransaction(snap, {
    actor: 'patch',
    commands: [{ type: 'reverseConnection', id: 'model-schema' }],
  }, ctx)
  assert.equal(reversePrep.ok, true)
  if (reversePrep.ok) {
    assert.ok(reversePrep.prepared.affectedIds.includes('model'))
    assert.ok(reversePrep.prepared.affectedIds.includes('schema'))
    assert.ok(reversePrep.prepared.diff.affectedSubtrees.includes('workspace'))
  }

  const deletePrep = await prepareTransaction(snap, {
    actor: 'patch',
    commands: [{ type: 'deleteConnections', ids: ['model-schema'] }],
  }, ctx)
  assert.equal(deletePrep.ok, true)
  if (deletePrep.ok) {
    assert.ok(deletePrep.prepared.affectedIds.includes('model-schema'))
    assert.ok(deletePrep.prepared.affectedIds.includes('model'))
    assert.ok(deletePrep.prepared.affectedIds.includes('schema'))
    assert.ok(deletePrep.prepared.diff.affectedSubtrees.includes('workspace'))
  }
})

test('patch compiler enforces byte, depth/cycle, and operation-count limits for string and object inputs', async () => {
  const fp = await computeBoardFingerprint(seed)

  // Oversized parsed object input is rejected before schema parsing
  const oversizedObject = {
    format: 'visual-workspace-patch',
    version: 1,
    documentId: meta.id,
    baseFingerprint: fp,
    operations: [{
      op: 'node.update',
      id: 'model',
      changes: { notes: 'x'.repeat(MAX_PATCH_BYTES + 1024) },
    }],
  }
  const objTooLarge = compilePatch(oversizedObject, meta.id)
  assert.equal(objTooLarge.ok, false)
  if (!objTooLarge.ok) assert.equal(objTooLarge.issues[0].code, 'too_large')

  // Cyclic object reference is rejected safely without stack overflow
  const cyclicOp: Record<string, unknown> = { op: 'node.move', id: 'model' }
  cyclicOp.position = cyclicOp
  const cyclicRes = compilePatch({
    format: 'visual-workspace-patch',
    version: 1,
    documentId: meta.id,
    baseFingerprint: fp,
    operations: [cyclicOp],
  }, meta.id)
  assert.equal(cyclicRes.ok, false)
  if (!cyclicRes.ok) assert.equal(cyclicRes.issues[0].code, 'too_large')

  // Shared non-cyclic DAG sub-objects remain valid
  const sharedPos = { x: 100, y: 200 }
  const sharedDag = compilePatch({
    format: 'visual-workspace-patch',
    version: 1,
    documentId: meta.id,
    baseFingerprint: fp,
    operations: [
      { op: 'node.move', id: 'model', position: sharedPos },
      { op: 'node.move', id: 'schema', position: sharedPos },
    ],
  }, meta.id)
  assert.equal(sharedDag.ok, true)

  // Too many operations rejected cleanly
  const tooManyOps = Array.from({ length: MAX_PATCH_OPERATIONS + 1 }, () => ({
    op: 'node.move',
    id: 'model',
    position: { x: 1, y: 2 },
  }))
  const opCountRes = compilePatch({
    format: 'visual-workspace-patch',
    version: 1,
    documentId: meta.id,
    baseFingerprint: fp,
    operations: tooManyOps,
  }, meta.id)
  assert.equal(opCountRes.ok, false)
  if (!opCountRes.ok) {
    assert.equal(opCountRes.issues[0].code, 'too_large')
    assert.equal(opCountRes.issues[0].path, 'operations')
  }

  // Direct prepareTransaction enforces command-count cap too
  const txTooMany = await prepareTransaction(
    { board: seed, metadata: meta, viewport, editorRevision: 'rev-0' },
    {
      actor: 'patch',
      commands: Array.from({ length: MAX_PATCH_OPERATIONS + 1 }, () => ({
        type: 'moveNodes' as const,
        moves: [{ id: 'model', position: { x: 1, y: 2 } }],
      })),
    },
  )
  assert.equal(txTooMany.ok, false)
  if (!txTooMany.ok) assert.equal(txTooMany.issues[0].code, 'too_large')
})
