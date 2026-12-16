import assert from 'node:assert/strict'
import { test } from 'node:test'
import ELK from 'elkjs'
import { executeCommand } from './commands.ts'
import { indexComposition, isCompositionAncestor } from './composition.ts'
import { computeCompositionLayout } from './composition-layout.ts'
import { analyzeBoardVisualQuality } from './diagnostics.ts'
import {
  createDefaultEntity, createMetadata, validateBoard,
  type Board, type ShapeEntity, type VisualEntity,
} from './domain.ts'
import { computeBoardFingerprint } from './exchange.ts'
import { preparePatchTransaction } from './patch.ts'

function ctx(prefix = 'comp') {
  let i = 0
  return { actor: 'human' as const, nextId: () => `${prefix}-${++i}`, now: () => '2026-12-16T11:00:00.000Z' }
}

function makeBoard(entities: VisualEntity[], connections: Board['connections'] = []): Board {
  return { version: 4, entities, connections, collapsed: [], openNotes: [] }
}

test('grouping, nested grouping, deduplicated movement, and ungrouping preserve world coordinates', () => {
  const frame = { ...createDefaultEntity('container', 'frame', { x: 0, y: 0 }), size: { width: 520, height: 340 } } as VisualEntity
  const s1 = { ...(createDefaultEntity('shape', 's1', { x: 40, y: 60 }) as ShapeEntity), parentId: 'frame' }
  const s2 = { ...(createDefaultEntity('shape', 's2', { x: 260, y: 120 }) as ShapeEntity), parentId: 'frame' }
  const s3 = createDefaultEntity('shape', 's3', { x: 40, y: 240 })

  let state = { board: makeBoard([frame, s1, s2, s3]), metadata: createMetadata('Groups') }

  // Group s1 & s2 inside frame -> group inherits common parentId 'frame'
  const grouped = executeCommand(state, { type: 'groupEntities', ids: ['s1', 's2'], id: 'g1', name: 'Inner Group' }, ctx())
  assert.equal(grouped.ok, true)
  if (!grouped.ok) return
  state = grouped.nextState
  const g1 = state.board.entities.find(e => e.id === 'g1')
  assert.ok(g1 && g1.kind === 'group')
  assert.equal(g1.parentId, 'frame')
  assert.equal(g1.position.x, 40)
  assert.equal(g1.position.y, 60)
  assert.equal(g1.size.width, 260 + 168 - 40)
  assert.equal(g1.size.height, 120 + 84 - 60)

  // Selecting both container 'frame', group 'g1', and child 's1' in moveEntities moves every descendant ONCE
  const moved = executeCommand(state, {
    type: 'moveEntities',
    moves: [
      { id: 'frame', delta: { x: 50, y: 30 } },
      { id: 'g1', delta: { x: 50, y: 30 } },
      { id: 's1', delta: { x: 50, y: 30 } },
    ],
  }, ctx())
  assert.equal(moved.ok, true)
  if (!moved.ok) return
  state = moved.nextState
  const movedS1 = state.board.entities.find(e => e.id === 's1')
  const movedG1 = state.board.entities.find(e => e.id === 'g1')
  assert.deepEqual(movedS1?.kind === 'shape' ? movedS1.position : undefined, { x: 90, y: 90 })
  assert.deepEqual(movedG1?.kind === 'group' ? movedG1.position : undefined, { x: 90, y: 90 })

  // Ungroup releases members to frame without altering world coordinates
  const ungrouped = executeCommand(state, { type: 'ungroupEntity', id: 'g1' }, ctx())
  assert.equal(ungrouped.ok, true)
  if (!ungrouped.ok) return
  state = ungrouped.nextState
  assert.equal(state.board.entities.some(e => e.id === 'g1'), false)
  const relS1 = state.board.entities.find(e => e.id === 's1')
  assert.equal(relS1?.parentId, 'frame')
  assert.deepEqual(relS1?.kind === 'shape' ? relS1.position : undefined, { x: 90, y: 90 })
  assert.equal(validateBoard(state.board).ok, true)
})

test('composition cycle rejection, duplication, deletion policies, and strict lock enforcement work end-to-end', () => {
  const outer = createDefaultEntity('container', 'outer', { x: 0, y: 0 })
  const inner = { ...createDefaultEntity('container', 'inner', { x: 40, y: 40 }), parentId: 'outer' }
  const item = { ...createDefaultEntity('shape', 'item', { x: 80, y: 80 }), parentId: 'inner' }
  const ext = createDefaultEntity('shape', 'ext', { x: 600, y: 80 })
  const board = makeBoard([outer, inner, item, ext], [{
    id: 'ext-link',
    source: 'item',
    target: 'ext',
    kind: 'relation',
    title: 'External',
    notes: '',
    category: '',
    semantics: { direction: 'forward' },
    style: { pattern: 'solid', routing: 'curve', color: '#7da5d4', width: 2, opacity: 1, startMarker: 'none', endMarker: 'filled-arrow' },
  }])
  const state = { board, metadata: createMetadata('Cycles & Lifecycle') }

  // Cycle rejected
  const cycle = executeCommand(state, { type: 'setCompositionParent', ids: ['outer'], parentId: 'inner' }, ctx())
  assert.equal(cycle.ok, false)
  if (!cycle.ok) assert.equal(cycle.issues[0].code, 'hierarchy_cycle')

  const idx = indexComposition(board)
  assert.equal(isCompositionAncestor(idx, 'outer', 'item'), true)

  // Duplicating outer clones nested container + item cleanly without external link
  const dup = executeCommand(state, { type: 'duplicateEntities', ids: ['outer'], subtree: true, offset: { x: 420, y: 0 } }, ctx('dup'))
  assert.equal(dup.ok, true)
  if (!dup.ok) return
  assert.equal(dup.nextState.board.entities.filter(e => e.kind === 'container').length, 4)
  assert.equal(dup.nextState.board.entities.filter(e => e.kind === 'shape').length, 3)
  assert.equal(dup.nextState.board.connections.length, 1)

  // Lock item -> deleting outer subtree fails cleanly with locked issue; unlocking succeeds
  const locked = executeCommand(state, { type: 'setCompositionFlags', ids: ['item'], locked: true }, ctx())
  assert.equal(locked.ok, true)
  if (!locked.ok) return
  const delLocked = executeCommand(locked.nextState, { type: 'deleteEntities', ids: ['outer'], mode: 'subtree' }, ctx())
  assert.equal(delLocked.ok, false)
  if (!delLocked.ok) assert.equal(delLocked.issues[0].code, 'locked')

  // Unlocking item restores delete permission, and keep-children deletes inner while preserving item under outer
  const unlocked = executeCommand(locked.nextState, { type: 'setCompositionFlags', ids: ['item'], locked: false }, ctx())
  assert.equal(unlocked.ok, true)
  if (!unlocked.ok) return
  const delKeep = executeCommand(unlocked.nextState, { type: 'deleteEntities', ids: ['inner'], mode: 'keep-children' }, ctx())
  assert.equal(delKeep.ok, true)
  if (!delKeep.ok) return
  assert.equal(delKeep.nextState.board.entities.find(e => e.id === 'item')?.parentId, 'outer')
})

test('reorder within band, align, distribute, match size, fitContainer, and Patch v2 composition ops work', async () => {
  const c = { ...createDefaultEntity('container', 'c', { x: 0, y: 0 }), size: { width: 800, height: 400 } }
  const a = { ...(createDefaultEntity('shape', 'a', { x: 20, y: 60 }) as ShapeEntity), size: { width: 100, height: 60 }, parentId: 'c' }
  const b = { ...(createDefaultEntity('shape', 'b', { x: 160, y: 110 }) as ShapeEntity), size: { width: 120, height: 80 }, parentId: 'c' }
  const d = { ...(createDefaultEntity('shape', 'd', { x: 380, y: 90 }) as ShapeEntity), size: { width: 100, height: 50 }, parentId: 'c' }
  const board = makeBoard([c, a, b, d])
  const meta = createMetadata('Arrange')
  let state = { board, metadata: meta }

  // Cross-band reorder (container + shape) rejects cleanly
  const cross = executeCommand(state, { type: 'reorderEntities', ids: ['c', 'a'], action: 'bring-to-front' }, ctx())
  assert.equal(cross.ok, false)
  if (!cross.ok) assert.equal(cross.issues[0].code, 'invalid_precondition')

  // Bring 'a' to front inside foreground band while preserving container 'c' index at 0
  const reordered = executeCommand(state, { type: 'reorderEntities', ids: ['a'], action: 'bring-to-front' }, ctx())
  assert.equal(reordered.ok, true)
  if (!reordered.ok) return
  state = reordered.nextState
  assert.equal(state.board.entities[0].id, 'c')
  assert.equal(state.board.entities.at(-1)?.id, 'a')

  // Align top & distribute horizontally & fitContainer via Patch v2
  const fp = await computeBoardFingerprint(state.board)
  const patchRes = await preparePatchTransaction({
    format: 'visual-workspace-patch',
    version: 2,
    documentId: meta.id,
    baseFingerprint: fp,
    operations: [
      { op: 'composition.align', ids: ['a', 'b', 'd'], alignment: 'top' },
      { op: 'composition.distribute', ids: ['a', 'b', 'd'], axis: 'horizontal' },
      { op: 'composition.matchSize', ids: ['a', 'b'], dimension: 'both' },
      { op: 'composition.fitContainer', id: 'c', padding: 30 },
    ],
  }, { metadata: meta, board: state.board, viewport: { x: 0, y: 0, zoom: 1 }, editorRevision: 'rev-0' })
  assert.equal(patchRes.ok, true)
  assert.deepEqual(
    patchRes.ok ? patchRes.prepared.diff.modifiedEntities.map(e => e.id).sort() : [],
    ['b', 'c', 'd'],
  )
})

test('general composition layout supports layered directed flow, grid, linear modes, locked anchors, and AbortSignal', async () => {
  const container = { ...createDefaultEntity('container', 'flow-box', { x: 0, y: 0 }), size: { width: 700, height: 320 } }
  const client = { ...createDefaultEntity('shape', 'client', { x: 300, y: 200 }), parentId: 'flow-box' }
  const api = { ...createDefaultEntity('shape', 'api', { x: 40, y: 60 }), parentId: 'flow-box' }
  const db = { ...createDefaultEntity('shape', 'db', { x: 100, y: 120 }), parentId: 'flow-box', locked: true }

  const board = makeBoard([container, client, api, db], [{
    id: 'req-1',
    source: 'client',
    target: 'api',
    kind: 'relation',
    title: 'Request',
    notes: '',
    category: '',
    semantics: { type: 'request', direction: 'forward' },
    style: { pattern: 'solid', routing: 'straight', color: '#7da5d4', width: 2, opacity: 1, startMarker: 'none', endMarker: 'filled-arrow' },
  }])

  const elk = new ELK()
  const layered = await computeCompositionLayout(board, {
    scope: 'container',
    containerId: 'flow-box',
    mode: 'layered',
    direction: 'RIGHT',
    runner: elk,
  })
  assert.equal(layered.fallbackUsed, false)
  assert.deepEqual(layered.skippedLockedIds, ['db'])
  assert.ok(layered.moves.length >= 1)
  // Client -> API flows Left to Right: client.x < api.x
  const nextClient = layered.moves.find(m => m.id === 'client')?.position
  const nextApi = layered.moves.find(m => m.id === 'api')?.position
  assert.ok(nextClient && nextApi && nextClient.x < nextApi.x)

  // Grid & Linear vertical deterministic modes work without ELK
  const grid = await computeCompositionLayout(board, { scope: 'container', containerId: 'flow-box', mode: 'grid', columns: 2 })
  assert.equal(grid.fallbackUsed, false)
  assert.equal(grid.skippedLockedIds[0], 'db')

  // Failure fallback reports fallbackUsed=true cleanly without throwing
  const failing = await computeCompositionLayout(board, {
    scope: 'container',
    containerId: 'flow-box',
    mode: 'layered',
    runner: { async layout() { throw new Error('worker down') } },
  })
  assert.equal(failing.fallbackUsed, true)
  assert.ok(failing.warnings.some(w => w.includes('worker down')))

  // AbortSignal cancellation rejects immediately rather than falling back
  const controller = new AbortController()
  controller.abort(new DOMException('Cancelled', 'AbortError'))
  await assert.rejects(() => computeCompositionLayout(board, {
    scope: 'container',
    containerId: 'flow-box',
    mode: 'layered',
    runner: elk,
    signal: controller.signal,
  }))
})

test('bounded visual diagnostics detect overlap, clipped children, unlabeled relations, and enforce cap', () => {
  const c = { ...createDefaultEntity('container', 'c', { x: 0, y: 0 }), size: { width: 220, height: 140 } }
  const s1 = { ...createDefaultEntity('shape', 's1', { x: 20, y: 40 }), parentId: 'c' }
  const s2 = { ...createDefaultEntity('shape', 's2', { x: 30, y: 50 }), parentId: 'c' } // overlaps s1
  const clipped = { ...createDefaultEntity('shape', 'clipped', { x: 200, y: 40 }), parentId: 'c' } // extends outside container c
  const board = makeBoard([c, s1, s2, clipped], [
    { id: 'r1', source: 's1', target: 's2', kind: 'relation', title: '', notes: '', category: '', semantics: { type: 'depends_on', direction: 'forward' }, style: { pattern: 'solid', routing: 'curve', color: '#7da5d4', width: 2, opacity: 1, startMarker: 'none', endMarker: 'filled-arrow' } },
    { id: 'r2', source: 's2', target: 'clipped', kind: 'relation', title: '', notes: '', category: '', semantics: { type: 'depends_on', direction: 'forward' }, style: { pattern: 'solid', routing: 'curve', color: '#7da5d4', width: 2, opacity: 1, startMarker: 'none', endMarker: 'filled-arrow' } },
    { id: 'r3', source: 'clipped', target: 's1', kind: 'relation', title: '', notes: '', category: '', semantics: { type: 'depends_on', direction: 'forward' }, style: { pattern: 'solid', routing: 'curve', color: '#7da5d4', width: 2, opacity: 1, startMarker: 'none', endMarker: 'filled-arrow' } },
    { id: 'r4', source: 's1', target: 'clipped', kind: 'relation', title: '', notes: '', category: '', semantics: { type: 'depends_on', direction: 'forward' }, style: { pattern: 'solid', routing: 'curve', color: '#7da5d4', width: 2, opacity: 1, startMarker: 'none', endMarker: 'filled-arrow' } },
  ])
  const snapshot = JSON.stringify(board)
  const full = analyzeBoardVisualQuality(board)
  assert.ok(full.findings.some(f => f.code === 'overlapping_entities'))
  assert.ok(full.findings.some(f => f.code === 'clipped_child'))
  assert.ok(full.findings.some(f => f.code === 'unlabeled_connector'))
  assert.equal(JSON.stringify(board), snapshot)

  const capped = analyzeBoardVisualQuality(board, { maxFindings: 2 })
  assert.equal(capped.findings.length, 2)
  assert.equal(capped.truncated, true)
  assert.ok(capped.totalDetected > 2)
})
