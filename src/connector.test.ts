import assert from 'node:assert/strict'
import { test } from 'node:test'
import { executeCommand } from './commands.ts'
import { getConnector, isEffectiveHidden, isEffectiveLocked, lineToConnectorSnapshot, routeConnectorSnapshot } from './connector.ts'
import {
  createDefaultEntity, createMetadata, decode, defaultVisualConnectorSemantics, migrateBoard, validateBoard,
  type Board, type ShapeEntity, type VisualEntity,
} from './domain.ts'
import { createEditor } from './editor-state.ts'
import { computeBoardFingerprint, exportDocument, prepareImport } from './exchange.ts'
import { evaluateAttachmentCandidate, getConnectionAnchor, getEntityBounds, pickBestAttachmentCandidate } from './geometry.ts'
import { preparePatchTransaction } from './patch.ts'
import { commitTransaction } from './transactions.ts'
import { routeConnector } from './routing.ts'

function ctx(prefix = 't') {
  let i = 0
  return { actor: 'human' as const, nextId: () => `${prefix}-${++i}`, now: () => '2026-12-16T10:00:00.000Z' }
}

function emptyBoard(): Board {
  return { version: 4, entities: [], connections: [], collapsed: [], openNotes: [] }
}

test('createConnector handles all four endpoint configurations and promotes only dual-attached lines', () => {
  const s1 = createDefaultEntity('shape', 's1', { x: 100, y: 100 }, { shape: 'rectangle' })
  const s2 = createDefaultEntity('shape', 's2', { x: 420, y: 120 }, { shape: 'ellipse' })
  let state = { board: { ...emptyBoard(), entities: [s1, s2] }, metadata: createMetadata('Four Configs') }

  // 1. Free to free -> LineEntity
  const freeFree = executeCommand(state, {
    type: 'createConnector',
    id: 'conn-ff',
    start: { kind: 'free', point: { x: 10, y: 20 } },
    end: { kind: 'free', point: { x: 180, y: 90 } },
  }, ctx())
  assert.equal(freeFree.ok, true)
  if (!freeFree.ok) return
  state = freeFree.nextState
  const ff = getConnector(state.board, 'conn-ff')
  assert.equal(ff?.representation, 'line')
  assert.equal((ff?.semantics ?? defaultVisualConnectorSemantics).direction, 'undirected')

  // 2. Attached to free -> LineEntity
  const attFree = executeCommand(state, {
    type: 'createConnector',
    id: 'conn-af',
    start: { kind: 'entity', entityId: 's1', anchor: { mode: 'perimeter', nx: 1, ny: 0.5 } },
    end: { kind: 'free', point: { x: 350, y: 260 } },
    style: { endMarker: 'filled-arrow' },
  }, ctx())
  assert.equal(attFree.ok, true)
  if (!attFree.ok) return
  state = attFree.nextState
  const af = getConnector(state.board, 'conn-af')
  assert.equal(af?.representation, 'line')
  assert.equal(af?.style.endMarker, 'filled-arrow')
  assert.deepEqual(af?.semantics ?? defaultVisualConnectorSemantics, defaultVisualConnectorSemantics)

  // 3. Free to attached -> LineEntity
  const freeAtt = executeCommand(state, {
    type: 'createConnector',
    id: 'conn-fa',
    start: { kind: 'free', point: { x: 20, y: 300 } },
    end: { kind: 'entity', entityId: 's2', anchor: { mode: 'auto' } },
  }, ctx())
  assert.equal(freeAtt.ok, true)
  if (!freeAtt.ok) return
  state = freeAtt.nextState
  assert.equal(getConnector(state.board, 'conn-fa')?.representation, 'line')

  // 4. Attached to attached -> promoted Connection in board.connections with identical ID and no LineEntity duplicate
  const attAtt = executeCommand(state, {
    type: 'createConnector',
    id: 'conn-aa',
    start: { kind: 'entity', entityId: 's1', anchor: { mode: 'perimeter', nx: 1, ny: 0.5 } },
    end: { kind: 'entity', entityId: 's2', anchor: { mode: 'perimeter', nx: 0, ny: 0.5 } },
  }, ctx())
  assert.equal(attAtt.ok, true)
  if (!attAtt.ok) return
  state = attAtt.nextState
  assert.equal(state.board.entities.some(e => e.id === 'conn-aa'), false)
  const promoted = state.board.connections.find(c => c.id === 'conn-aa')
  assert.ok(promoted)
  assert.equal(promoted.kind, 'relation')
  assert.deepEqual(promoted.semantics, defaultVisualConnectorSemantics)
  assert.equal(validateBoard(state.board).ok, true)
})

test('shape-aware perimeter anchors and container border-only snapping work across shapes', () => {
  const ellipse: ShapeEntity = { ...(createDefaultEntity('shape', 'el', { x: 0, y: 0 }, { shape: 'ellipse' }) as ShapeEntity), size: { width: 200, height: 100 } }
  const diamond: ShapeEntity = { ...(createDefaultEntity('shape', 'dm', { x: 300, y: 0 }, { shape: 'diamond' }) as ShapeEntity), size: { width: 160, height: 120 } }
  const cylinder: ShapeEntity = { ...(createDefaultEntity('shape', 'cy', { x: 600, y: 0 }, { shape: 'cylinder' }) as ShapeEntity), size: { width: 140, height: 110 } }
  const container: Extract<VisualEntity, { kind: 'container' }> = {
    ...(createDefaultEntity('container', 'box', { x: 0, y: 240 }) as Extract<VisualEntity, { kind: 'container' }>),
    size: { width: 320, height: 220 },
  }

  for (const entity of [ellipse, diamond, cylinder, container]) {
    const box = getEntityBounds(entity)
    const pt = getConnectionAnchor(entity, box, { x: box.x + box.width + 100, y: box.y + box.height / 2 }, { mode: 'perimeter', nx: 1, ny: 0.5 })
    assert.ok(Math.abs(pt.x - (box.x + box.width)) < 0.01)
    assert.ok(Math.abs(pt.y - (box.y + box.height / 2)) < 0.01)
  }

  // Containers only attach along their border band, leaving interior drawing/clicking unblocked.
  const cBox = getEntityBounds(container)
  assert.equal(evaluateAttachmentCandidate(container, cBox, { x: cBox.x + cBox.width / 2, y: cBox.y + cBox.height / 2 }, 1, 0), undefined)
  const borderSnap = evaluateAttachmentCandidate(container, cBox, { x: cBox.x + cBox.width + 4, y: cBox.y + 80 }, 1, 0)
  assert.ok(borderSnap)
  assert.equal(borderSnap.entity.id, 'box')

  // Deterministic ranking picks top-most entity (highest order) on equal distance
  const r1 = createDefaultEntity('shape', 'r1', { x: 0, y: 0 }, { shape: 'rounded-rectangle' })
  const r2 = createDefaultEntity('shape', 'r2', { x: 0, y: 0 }, { shape: 'rounded-rectangle' })
  const picked = pickBestAttachmentCandidate([
    evaluateAttachmentCandidate(r1, getEntityBounds(r1), { x: 168, y: 42 }, 1, 0)!,
    evaluateAttachmentCandidate(r2, getEntityBounds(r2), { x: 168, y: 42 }, 1, 5)!,
  ])
  assert.equal(picked?.entity.id, 'r2')
})

test('Line <-> Connection round-trips preserve metadata, parentId, notes, openNotes, and rebase geometry', () => {
  const frame: Extract<VisualEntity, { kind: 'container' }> = {
    ...(createDefaultEntity('container', 'frame-1', { x: 0, y: 0 }) as Extract<VisualEntity, { kind: 'container' }>),
    size: { width: 640, height: 360 },
  }
  const a: ShapeEntity = { ...(createDefaultEntity('shape', 'a', { x: 40, y: 80 }, { shape: 'rectangle' }) as ShapeEntity), parentId: 'frame-1' }
  const b: ShapeEntity = { ...(createDefaultEntity('shape', 'b', { x: 400, y: 80 }, { shape: 'rounded-rectangle' }) as ShapeEntity), parentId: 'frame-1' }
  const c = createDefaultEntity('shape', 'c', { x: 400, y: 220 }, { shape: 'diamond' })

  const initial: Board = {
    ...emptyBoard(),
    entities: [
      frame,
      a,
      b,
      c,
      {
        id: 'conn-rt',
        kind: 'line',
        parentId: 'frame-1',
        locked: false,
        hidden: false,
        start: { kind: 'entity', entityId: 'a', anchor: { mode: 'perimeter', nx: 1, ny: 0.5 } },
        end: { kind: 'free', point: { x: 380, y: 120 } },
        label: 'Data flow',
        notes: '**Important** payload',
        category: 'data',
        semantics: { type: 'flow', direction: 'forward', description: 'Carries tokens' },
        labels: [{ id: 'l1', role: 'sequence', text: '1', placement: { t: 0.25, offset: -12 } }],
        style: { pattern: 'dash-dot', routing: 'curve', color: '#7da5d4', width: 3, opacity: 0.85, startMarker: 'circle', endMarker: 'filled-arrow' },
        geometry: { control: { x: 10, y: -35 }, label: { x: 0, y: -12 }, note: { x: 5, y: 24 } },
      },
    ],
    openNotes: ['conn-rt'],
  }

  // Promote Line -> Connection by attaching end to shape b
  const attachRes = executeCommand(
    { board: initial, metadata: createMetadata('Roundtrip') },
    { type: 'setConnectorEndpoint', id: 'conn-rt', handle: 'end', endpoint: { kind: 'entity', entityId: 'b', anchor: { mode: 'perimeter', nx: 0, ny: 0.5 } } },
    ctx(),
  )
  assert.equal(attachRes.ok, true)
  if (!attachRes.ok) return
  assert.equal(attachRes.nextState.board.entities.some(e => e.id === 'conn-rt'), false)
  const promoted = attachRes.nextState.board.connections.find(link => link.id === 'conn-rt')
  assert.ok(promoted)
  assert.equal(promoted.parentId, 'frame-1')
  assert.equal(promoted.category, 'data')
  assert.equal(promoted.notes, '**Important** payload')
  assert.equal(promoted.semantics.description, 'Carries tokens')
  assert.equal(promoted.labels?.[0]?.text, '1')
  assert.deepEqual(attachRes.nextState.board.openNotes, ['conn-rt'])

  // Check world control point stayed close during promotion rebasing
  const beforeRoute = routeConnectorSnapshot(
    lineToConnectorSnapshot(initial.entities[4] as Extract<Board['entities'][number], { kind: 'line' }>),
    new Map(initial.entities.map(e => [e.id, e])),
  )
  const afterRoute = routeConnectorSnapshot(
    getConnector(attachRes.nextState.board, 'conn-rt')!,
    new Map(attachRes.nextState.board.entities.map(e => [e.id, e])),
  )
  assert.ok(Math.abs(beforeRoute.result.control.x - afterRoute.result.control.x) < 1)
  assert.ok(Math.abs(beforeRoute.result.control.y - afterRoute.result.control.y) < 1)

  // Demote Connection -> Line by detaching start
  const detachRes = executeCommand(
    attachRes.nextState,
    { type: 'setConnectorEndpoint', id: 'conn-rt', handle: 'start', endpoint: { kind: 'free', point: { x: 180, y: 120 } } },
    ctx(),
  )
  assert.equal(detachRes.ok, true)
  if (!detachRes.ok) return
  assert.equal(detachRes.nextState.board.connections.some(link => link.id === 'conn-rt'), false)
  const demoted = detachRes.nextState.board.entities.find(e => e.id === 'conn-rt')
  assert.ok(demoted && demoted.kind === 'line')
  assert.equal(demoted.parentId, 'frame-1')
  assert.equal(demoted.category, 'data')
  assert.equal(demoted.notes, '**Important** payload')
  assert.equal(demoted.semantics?.description, 'Carries tokens')
  assert.equal(demoted.labels?.[0]?.text, '1')
  assert.deepEqual(detachRes.nextState.board.openNotes, ['conn-rt'])

  // Re-attach to c -> promoted again as Connection
  const reattach = executeCommand(
    detachRes.nextState,
    { type: 'setConnectorEndpoint', id: 'conn-rt', handle: 'start', endpoint: { kind: 'entity', entityId: 'c' } },
    ctx(),
  )
  assert.equal(reattach.ok, true)
  if (!reattach.ok) return
  assert.ok(reattach.nextState.board.connections.find(link => link.id === 'conn-rt'))

  // Deleting container clears child parentId so no stale container membership can ever be restored
  const delFrame = executeCommand(
    reattach.nextState,
    { type: 'deleteEntities', ids: ['frame-1'], mode: 'keep-children' },
    ctx(),
  )
  assert.equal(delFrame.ok, true)
  if (!delFrame.ok) return
  assert.equal(delFrame.nextState.board.connections.find(link => link.id === 'conn-rt')?.parentId, undefined)
  const detachedAfterDelFrame = executeCommand(
    delFrame.nextState,
    { type: 'setConnectorEndpoint', id: 'conn-rt', handle: 'end', endpoint: { kind: 'free', point: { x: 400, y: 120 } } },
    ctx(),
  )
  assert.equal(detachedAfterDelFrame.ok, true)
  if (detachedAfterDelFrame.ok) {
    assert.equal(detachedAfterDelFrame.nextState.board.entities.find(e => e.id === 'conn-rt')?.parentId, undefined)
  }
})

test('zero-length and coincident endpoints route with finite coordinates and zero NaNs', () => {
  const zeroLine = routeConnector({
    id: 'z',
    source: { x: 120, y: 80, width: 0, height: 0 },
    target: { x: 120, y: 80, width: 0, height: 0 },
    style: { pattern: 'solid', routing: 'curve', color: '#7b8494', width: 2, opacity: 1, startMarker: 'none', endMarker: 'filled-arrow' },
    title: 'Zero',
    lane: 0,
    proxy: false,
    obstacles: [],
  })
  assert.ok(!zeroLine.path.includes('NaN'))
  assert.ok(Number.isFinite(zeroLine.label.x) && Number.isFinite(zeroLine.label.y))
  assert.ok(Number.isFinite(zeroLine.startPoint.x) && Number.isFinite(zeroLine.endPoint.y))
})

test('lock enforcement blocks connector edits and dependent entity deletion, while unlocked deletion detaches surviving line', () => {
  const s1 = createDefaultEntity('shape', 's1', { x: 0, y: 0 }, { shape: 'rectangle' })
  const s2 = createDefaultEntity('shape', 's2', { x: 300, y: 0 }, { shape: 'rectangle' })
  const lockedLine: Board['entities'][number] = {
    id: 'l-locked',
    kind: 'line',
    locked: true,
    start: { kind: 'entity', entityId: 's1' },
    end: { kind: 'free', point: { x: 250, y: 80 } },
    style: { pattern: 'solid', routing: 'straight', color: '#8ab8be', width: 2, opacity: 1, startMarker: 'none', endMarker: 'none' },
  }
  const boardLocked: Board = { ...emptyBoard(), entities: [s1, s2, lockedLine] }
  const stateLocked = { board: boardLocked, metadata: createMetadata('Locks') }

  // Direct edit to locked line fails with locked issue
  const moveLocked = executeCommand(stateLocked, { type: 'moveEntities', moves: [{ id: 'l-locked', delta: { x: 10, y: 10 } }] }, ctx())
  assert.equal(moveLocked.ok, false)
  if (!moveLocked.ok) assert.equal(moveLocked.issues[0].code, 'locked')

  // Deleting entity s1 while locked connector depends on it fails safely
  const deleteLockedDep = executeCommand(stateLocked, { type: 'deleteEntities', ids: ['s1'], mode: 'keep-children' }, ctx())
  assert.equal(deleteLockedDep.ok, false)
  if (!deleteLockedDep.ok) assert.equal(deleteLockedDep.issues[0].code, 'locked')

  // Attaching an unlocked line TO a locked target entity is permitted
  const lockedTarget: ShapeEntity = { ...(s2 as ShapeEntity), locked: true }
  const unlockedLine: Board['entities'][number] = { ...lockedLine, id: 'l-free', locked: false }
  const stateAttachToLocked = { board: { ...emptyBoard(), entities: [s1, lockedTarget, unlockedLine] }, metadata: createMetadata('Lock Target') }
  const attachOk = executeCommand(stateAttachToLocked, {
    type: 'setConnectorEndpoint',
    id: 'l-free',
    handle: 'end',
    endpoint: { kind: 'entity', entityId: 's2' },
  }, ctx())
  assert.equal(attachOk.ok, true)

  // Deleting unlocked entity s1 detaches surviving LineEntity endpoint to free point
  const stateDetachOnDel = { board: { ...emptyBoard(), entities: [s1, unlockedLine] }, metadata: createMetadata('Detach Delete') }
  const deletedS1 = executeCommand(stateDetachOnDel, { type: 'deleteEntities', ids: ['s1'], mode: 'keep-children' }, ctx())
  assert.equal(deletedS1.ok, true)
  if (!deletedS1.ok) return
  const surviving = deletedS1.nextState.board.entities.find(e => e.id === 'l-free')
  assert.ok(surviving && surviving.kind === 'line')
  assert.equal(surviving.start.kind, 'free')
  assert.equal(validateBoard(deletedS1.nextState.board).ok, true)
})

test('hidden and locked composition flags inherit across containers and Editor transient state tracks promotion/demotion', () => {
  const container: VisualEntity = { ...createDefaultEntity('container', 'c1', { x: 0, y: 0 }), locked: true, hidden: true }
  const childLine: VisualEntity = {
    id: 'l1',
    kind: 'line',
    parentId: 'c1',
    start: { kind: 'free', point: { x: 20, y: 20 } },
    end: { kind: 'free', point: { x: 100, y: 80 } },
    style: { pattern: 'solid', routing: 'straight', color: '#8ab8be', width: 2, opacity: 1, startMarker: 'none', endMarker: 'none' },
  }
  const map = new Map<string, VisualEntity>([[container.id, container], [childLine.id, childLine]])
  assert.equal(isEffectiveLocked('l1', map), true)
  assert.equal(isEffectiveHidden('l1', map), true)

  // Editor transient reconciliation preserves selection/focus across LineEntity <-> Connection transitions
  const a = createDefaultEntity('shape', 'a', { x: 0, y: 0 })
  const b = createDefaultEntity('shape', 'b', { x: 300, y: 0 })
  const freeLine: Board['entities'][number] = {
    id: 'conn-1',
    kind: 'line',
    start: { kind: 'entity', entityId: 'a' },
    end: { kind: 'free', point: { x: 260, y: 40 } },
    style: { pattern: 'solid', routing: 'straight', color: '#8ab8be', width: 2, opacity: 1, startMarker: 'none', endMarker: 'filled-arrow' },
  }
  const editor = createEditor({ ...emptyBoard(), entities: [a, b, freeLine] }, createMetadata('Transient'), { x: 0, y: 0, zoom: 1 })
  editor.setState({ selected: ['conn-1'] })
  const prom = editor.getState().dispatchCommand({
    type: 'setConnectorEndpoint',
    id: 'conn-1',
    handle: 'end',
    endpoint: { kind: 'entity', entityId: 'b' },
  })
  assert.equal(prom.ok, true)
  assert.deepEqual(editor.getState().focus, { kind: 'edge', id: 'conn-1' })
  assert.deepEqual(editor.getState().selected, [])

  // Undo demotes back to LineEntity and moves focus back to selected
  editor.getState().back()
  assert.deepEqual(editor.getState().selected, ['conn-1'])
  assert.equal(editor.getState().focus, null)
})

test('Board v3 migration, legacy v3 full export import, and Patch v1 legacy + v2 connector ops work safely', async () => {
  const legacyV3Board = {
    version: 3,
    entities: [
      { id: 'n1', kind: 'mindmap', position: { x: 10, y: 20 }, title: 'Node 1', tone: 'blue' },
      { id: 'n2', kind: 'mindmap', position: { x: 320, y: 20 }, title: 'Node 2', tone: 'green' },
      {
        id: 'l-old',
        kind: 'line',
        position: { x: 50, y: 120 },
        end: { x: 240, y: 180 },
        label: 'Old line',
        style: { pattern: 'dashed', color: '#8ab8be', width: 2, opacity: 0.9, startMarker: 'none', endMarker: 'filled-arrow' },
      },
    ],
    connections: [],
    collapsed: [],
    openNotes: [],
  }
  const migrated = migrateBoard(legacyV3Board)
  assert.equal(migrated.ok, true)
  if (!migrated.ok) return
  assert.equal(migrated.board.version, 4)
  const migratedLine = migrated.board.entities.find(e => e.id === 'l-old')
  assert.ok(migratedLine && migratedLine.kind === 'line')
  assert.deepEqual(migratedLine.start, { kind: 'free', point: { x: 50, y: 120 } })
  assert.deepEqual(migratedLine.end, { kind: 'free', point: { x: 240, y: 180 } })
  assert.equal(migratedLine.style.endMarker, 'filled-arrow')

  // Storage decode accepts v3 board cleanly
  const decoded = decode(JSON.stringify({ board: legacyV3Board, viewport: { x: 0, y: 0, zoom: 1 } }))
  assert.equal(decoded.board.version, 4)

  // Legacy v3 full document export imports without losing fingerprint verification
  const legacyDoc = {
    format: 'visual-workspace-document',
    version: 1,
    metadata: createMetadata('Legacy V3 Doc', '00000000-0000-4000-8000-000000000099', '2026-12-16T00:00:00.000Z'),
    fingerprint: await computeBoardFingerprint(legacyV3Board as unknown as Board),
    exportedAt: '2026-12-16T00:00:00.000Z',
    document: legacyV3Board,
    viewport: { x: 0, y: 0, zoom: 1 },
  }
  const prepImport = await prepareImport(JSON.stringify(legacyDoc), {
    mode: 'replace',
    current: { board: migrated.board, metadata: legacyDoc.metadata },
    baseEditorRevision: 'rev-0',
  })
  assert.equal(prepImport.ok, true)
  if (prepImport.ok) assert.equal(prepImport.prepared.warnings.length, 0)

  // Patch v1 with cryptographic legacy v3 baseFingerprint succeeds on v3-equivalent v4 board, rejects stale hash
  const v3Fp = legacyDoc.fingerprint
  const v1Meta = createMetadata('V3 Patchable', '00000000-0000-4000-8000-000000000088', '2026-12-16T00:00:00.000Z')
  const validLegacyPatch = await preparePatchTransaction({
    format: 'visual-workspace-patch',
    version: 1,
    documentId: v1Meta.id,
    baseFingerprint: v3Fp,
    operations: [{ op: 'node.move', id: 'n1', position: { x: 55, y: 66 } }],
  }, { metadata: v1Meta, board: migrated.board, viewport: { x: 0, y: 0, zoom: 1 }, editorRevision: 'rev-0' })
  assert.equal(validLegacyPatch.ok, true)

  const staleLegacyPatch = await preparePatchTransaction({
    format: 'visual-workspace-patch',
    version: 1,
    documentId: v1Meta.id,
    baseFingerprint: '0'.repeat(64),
    operations: [{ op: 'node.move', id: 'n1', position: { x: 55, y: 66 } }],
  }, { metadata: v1Meta, board: migrated.board, viewport: { x: 0, y: 0, zoom: 1 }, editorRevision: 'rev-0' })
  assert.equal(staleLegacyPatch.ok, false)
  if (!staleLegacyPatch.ok) assert.equal(staleLegacyPatch.issues[0].code, 'fingerprint_conflict')

  // Patch v2 supports connector.create & connector.setEndpoint
  const v4Fp = await computeBoardFingerprint(migrated.board)
  const v2Editor = createEditor(migrated.board, v1Meta, { x: 0, y: 0, zoom: 1 })
  const v2Patch = await preparePatchTransaction({
    format: 'visual-workspace-patch',
    version: 2,
    documentId: v1Meta.id,
    baseFingerprint: v4Fp,
    operations: [
      { op: 'connector.setEndpoint', id: 'l-old', handle: 'start', endpoint: { kind: 'entity', entityId: 'n1' } },
      { op: 'connector.setEndpoint', id: 'l-old', handle: 'end', endpoint: { kind: 'entity', entityId: 'n2' } },
    ],
  }, { metadata: v1Meta, board: v2Editor.getState().history.present.board, viewport: { x: 0, y: 0, zoom: 1 }, editorRevision: v2Editor.getState().editorRevision })
  assert.equal(v2Patch.ok, true)
  if (v2Patch.ok) {
    const committed = await commitTransaction(v2Patch.prepared, {
      getCurrent: () => ({
        documentId: v2Editor.getState().history.present.metadata.id,
        editorRevision: v2Editor.getState().editorRevision,
        activeInteraction: v2Editor.getState().activeInteraction,
        snapshot: { ...v2Editor.getState().history.present, viewport: v2Editor.getState().viewport },
      }),
      commit: v2Editor.getState().commitPreparedTransaction,
    })
    assert.equal(committed.ok, true)
    const finalBoard = v2Editor.getState().history.present.board
    assert.ok(finalBoard.connections.find(c => c.id === 'l-old'))
    const docExport = await exportDocument({ metadata: v1Meta, board: finalBoard, viewport: { x: 0, y: 0, zoom: 1 } })
    assert.equal(docExport.document.version, 4)
  }
})
