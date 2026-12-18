import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  CONNECTION_PRESETS,
  MIN_ENTITY_SIZES,
  createDefaultEntity,
  createMetadata,
  decode,
  defaultHierarchySemantics,
  defaultHierarchyStyle,
  defaultRelationSemantics,
  defaultRelationStyle,
  migrateBoard,
  validateBoard,
  type Board,
  type Link,
} from './domain.ts'
import { executeCommand } from './commands.ts'
import { createEditor } from './editor-state.ts'
import { createNodeElkLayoutProvider } from './elk-node.ts'
import { compileExchange, exportContext } from './exchange.ts'
import { clampResize, getConnectionAnchor, getEntityBounds, hitTestEntity } from './geometry.ts'
import { createSemanticEntity } from './entities.ts'
import { preparePatchTransaction } from './patch.ts'
import { parallelLanes, routeRelationship } from './routing.ts'
import { renderBoardSvg } from '../packages/document-engine/src/render/svg-render.ts'
import { seed } from './seed.ts'
import { commitTransaction } from './transactions.ts'

test('geometry anchors land cleanly on ellipse, diamond, rounded-rectangle, cylinder, and degenerate center rays', () => {
  const box = { x: 100, y: 100, width: 200, height: 100 }
  const middle = { x: 200, y: 150 }

  // Ellipse diagonal ray: (x-200)^2 / 100^2 + (y-150)^2 / 50^2 === 1
  const ellipseAnchor = getConnectionAnchor({ kind: 'shape', shape: 'ellipse' }, box, { x: 400, y: 300 })
  const ellipseErr = ((ellipseAnchor.x - middle.x) / 100) ** 2 + ((ellipseAnchor.y - middle.y) / 50) ** 2
  assert.ok(Math.abs(ellipseErr - 1) < 1e-6)

  // Diamond diagonal ray: |dx|/rx + |dy|/ry === 1
  const diamondAnchor = getConnectionAnchor({ kind: 'shape', shape: 'diamond' }, box, { x: 350, y: 250 })
  const diamondErr = Math.abs(diamondAnchor.x - middle.x) / 100 + Math.abs(diamondAnchor.y - middle.y) / 50
  assert.ok(Math.abs(diamondErr - 1) < 1e-6)

  // Rounded-rectangle corner ray hits corner arc instead of sharp corner vertex
  const roundedAnchor = getConnectionAnchor(
    { kind: 'shape', shape: 'rounded-rectangle', style: { cornerRadius: 20 } },
    box,
    { x: 300, y: 200 },
  )
  assert.ok(roundedAnchor.x < 300 && roundedAnchor.y < 200)

  // Cylinder top cap curve stays at or inside cap ellipse
  const cylAnchor = getConnectionAnchor({ kind: 'shape', shape: 'cylinder' }, box, { x: 240, y: 0 })
  assert.ok(cylAnchor.y >= 100 && cylAnchor.y <= 150)

  // Coincident toward point falls back cleanly to right perimeter without NaN
  const same = getConnectionAnchor({ kind: 'shape', shape: 'ellipse' }, box, middle)
  assert.deepEqual(same, { x: 300, y: 150 })
})

test('hitTestEntity and clampResize respect shape boundaries, lines, and minimum entity sizes', () => {
  const diamond = createDefaultEntity('shape', 'dia', { x: 0, y: 0 }, { shape: 'diamond' })
  // Corner of bounding box (0, 0) is outside the diamond perimeter
  assert.equal(hitTestEntity(diamond, { x: 2, y: 2 }), false)
  assert.equal(hitTestEntity(diamond, { x: 75, y: 50 }), true)

  const line = createDefaultEntity('line', 'ln', { x: 0, y: 0 }, { end: { x: 100, y: 0 } })
  assert.equal(hitTestEntity(line, { x: 50, y: 4 }), true)
  assert.equal(hitTestEntity(line, { x: 50, y: 40 }), false)
  const bounds = getEntityBounds(line)
  assert.equal(bounds.width, 116)

  assert.deepEqual(clampResize('shape', { width: 10, height: 10 }), MIN_ENTITY_SIZES.shape)
  assert.deepEqual(clampResize('icon', { width: 140, height: 90 }, true), { width: 140, height: 140 })
})

test('legacy v1/v2 migration converts arrow direction to markers, semantics, and Board v4 entities', () => {
  const legacyV2 = {
    version: 2,
    nodes: [
      { id: 'a', position: { x: 10, y: 20 }, title: 'Service A', notes: 'API', tone: 'blue' },
      { id: 'b', position: { x: 300, y: 20 }, title: 'Service B', tone: 'purple', color: '#7da5d4' },
    ],
    connections: [
      {
        id: 'c1',
        kind: 'hierarchy',
        source: 'a',
        target: 'b',
        title: '',
        notes: '',
        category: '',
        style: { pattern: 'solid', routing: 'curve', color: '#535b68', width: 1.5, arrows: 'none' },
      },
      {
        id: 'c2',
        kind: 'relation',
        source: 'b',
        target: 'a',
        title: 'Calls',
        notes: 'Sync RPC',
        category: 'api',
        style: { pattern: 'dashed', arrows: 'both', color: '#86b5a0', routing: 'curve', width: 2 },
        geometry: { control: { x: 160, y: 90 } },
      },
    ],
    collapsed: ['a'],
    openNotes: ['c2'],
    strokes: [
      { id: 's1', position: { x: 5, y: 6 }, width: 40, height: 30, points: [{ x: 0, y: 0 }, { x: 20, y: 15 }] },
    ],
  }

  const migrated = migrateBoard(legacyV2)
  assert.equal(migrated.ok, true)
  if (!migrated.ok) return
  assert.equal(migrated.board.version, 4)
  assert.equal(migrated.board.entities.length, 3)
  assert.equal(migrated.board.entities[2]?.kind, 'freehand')
  const rel = migrated.board.connections.find(c => c.id === 'c2')
  assert.ok(rel)
  assert.equal(rel.style.pattern, 'dashed')
  assert.equal(rel.style.startMarker, 'filled-arrow')
  assert.equal(rel.style.endMarker, 'filled-arrow')
  assert.equal(rel.semantics.direction, 'bidirectional')
  assert.deepEqual(rel.geometry, { control: { x: 160, y: 90 } })
  assert.deepEqual(migrated.board.collapsed, ['a'])
  assert.deepEqual(migrated.board.openNotes, ['c2'])

  // Storage decode accepts legacy payload and migrates cleanly
  const decoded = decode(JSON.stringify({ board: legacyV2, viewport: { x: 0, y: 0, zoom: 1 } }))
  assert.equal(decoded.board.version, 4)
})

test('entity commands enforce kind immutability, resizable checks, duplication, and hierarchy boundaries', () => {
  const metadata = createMetadata('Primitives Board', undefined, '2026-01-01T00:00:00.000Z')
  let state = { board: seed, metadata }

  const shape = createDefaultEntity('shape', 'svc', { x: 520, y: 120 }, { shape: 'cylinder', title: 'Postgres' })
  const sticky = createDefaultEntity('sticky', 'note-1', { x: 800, y: 120 }, { title: 'Review SLA' })
  const container = createDefaultEntity('container', 'grp', { x: 490, y: 80 }, { title: 'Data Tier' })

  for (const entity of [shape, sticky, container]) {
    const res = executeCommand(state, { type: 'createEntity', entity })
    assert.equal(res.ok, true)
    if (!res.ok) return
    state = res.nextState
  }

  // Discriminant mismatch rejected
  const wrongUpdate = executeCommand(state, {
    type: 'updateEntity',
    id: 'svc',
    changes: { kind: 'sticky', content: 'oops' },
  })
  assert.equal(wrongUpdate.ok, false)

  // Resizing shape clamps to minimum size and resizing mindmap fails
  const resized = executeCommand(state, {
    type: 'resizeEntity',
    id: 'svc',
    size: { width: 20, height: 15 },
  })
  assert.equal(resized.ok, true)
  if (!resized.ok) return
  state = resized.nextState
  const svcEntity = state.board.entities.find(e => e.id === 'svc')
  assert.ok(svcEntity && svcEntity.kind === 'shape')
  assert.deepEqual(svcEntity.size, MIN_ENTITY_SIZES.shape)

  const mindmapResize = executeCommand(state, {
    type: 'resizeEntity',
    id: 'workspace',
    size: { width: 300, height: 120 },
  })
  assert.equal(mindmapResize.ok, true)

  const lineResize = executeCommand(state, {
    type: 'resizeEntity',
    id: 'line-1',
    size: { width: 100, height: 100 },
  })
  assert.equal(lineResize.ok, false)

  // Non-mindmap entities cannot join structural hierarchy
  const badHierarchy = executeCommand(state, {
    type: 'createConnection',
    id: 'bad-hier',
    kind: 'hierarchy',
    source: 'svc',
    target: 'note-1',
    title: '',
    notes: '',
    category: '',
    semantics: defaultHierarchySemantics,
    style: defaultHierarchyStyle,
    labels: [],
  })
  assert.equal(badHierarchy.ok, false)

  // Semantic connection with preset markers & multi-role labels between shape and sticky works
  const preset = CONNECTION_PRESETS.find(p => p.id === 'composition')
  assert.ok(preset)
  assert.equal(CONNECTION_PRESETS.length, 17)
  const linked = executeCommand(state, {
    type: 'createConnection',
    id: 'svc-sticky',
    kind: 'relation',
    source: 'svc',
    target: 'note-1',
    title: 'Owns',
    notes: '',
    category: 'uml',
    semantics: { ...preset.semantics },
    style: { ...defaultRelationStyle, ...preset.style, pattern: 'dash-dot', opacity: 0.85 },
    labels: [
      { id: 'lbl-seq', role: 'sequence', text: '01', placement: { t: 0.2, offset: -12 } },
      { id: 'lbl-card', role: 'target', text: '1..*', placement: { t: 0.85, offset: 14 } },
    ],
  })
  assert.equal(linked.ok, true)
  if (!linked.ok) return
  state = linked.nextState

  // Reverse swaps source<->target while keeping markers attached to source/target (A -> B becomes B -> A)
  const reversed = executeCommand(state, { type: 'reverseConnection', id: 'svc-sticky' })
  assert.equal(reversed.ok, true)
  if (!reversed.ok) return
  const revConn = reversed.nextState.board.connections.find(c => c.id === 'svc-sticky')
  assert.ok(revConn)
  assert.equal(revConn.source, 'note-1')
  assert.equal(revConn.target, 'svc')
  assert.equal(revConn.style.startMarker, preset.style.startMarker)
  assert.equal(revConn.style.endMarker, preset.style.endMarker)
  assert.equal(revConn.semantics.direction, 'forward')
  assert.equal(revConn.labels?.[0]?.role, 'sequence')
  assert.equal(revConn.labels?.[0]?.placement.t, 0.2)
  assert.equal(revConn.labels?.[0]?.placement.offset, 12)

  // Duplicate arbitrary primitives translates & preserves internal connection
  let seq = 0
  const duped = executeCommand(
    reversed.nextState,
    { type: 'duplicateEntities', ids: ['svc', 'note-1'], subtree: true, offset: { x: 40, y: 50 } },
    { actor: 'human', now: () => '2026-01-01T00:00:00.000Z', nextId: () => `copy-${++seq}` },
  )
  assert.equal(duped.ok, true)
  if (!duped.ok) return
  assert.equal(duped.nextState.board.entities.filter(e => e.kind === 'shape').length, 2)
  assert.equal(validateBoard(duped.nextState.board).ok, true)
})

test('parallel connections and self-loops compute separated geometry and self-loop anchor offsets', () => {
  const board: Board = {
    version: 4,
    entities: [
      createDefaultEntity('shape', 'n1', { x: 100, y: 100 }, { shape: 'rounded-rectangle' }),
      createDefaultEntity('shape', 'n2', { x: 500, y: 100 }, { shape: 'diamond' }),
    ],
    connections: [
      {
        id: 'e1',
        kind: 'relation',
        source: 'n1',
        target: 'n2',
        title: 'Forward',
        notes: '',
        category: '',
        semantics: defaultRelationSemantics,
        style: defaultRelationStyle,
        labels: [],
      },
      {
        id: 'e2',
        kind: 'relation',
        source: 'n2',
        target: 'n1',
        title: 'Reverse',
        notes: '',
        category: '',
        semantics: defaultRelationSemantics,
        style: defaultRelationStyle,
        labels: [],
      },
      {
        id: 'loop',
        kind: 'relation',
        source: 'n1',
        target: 'n1',
        title: 'Retry',
        notes: '',
        category: '',
        semantics: { ...defaultRelationSemantics, type: 'retry' },
        style: { ...defaultRelationStyle, routing: 'elbow' },
        labels: [
          { id: 'seq', role: 'sequence', text: '3', placement: { t: 0.5, offset: -12 } },
        ],
      },
    ],
    collapsed: [],
    openNotes: [],
  }
  const byId = new Map(board.entities.map(e => [e.id, e] as const))
  const bounds = new Map(board.entities.map(e => [e.id, getEntityBounds(e)] as const))
  const lanes = parallelLanes(board.connections)
  const r1 = routeRelationship({
    link: board.connections[0],
    source: bounds.get('n1')!,
    target: bounds.get('n2')!,
    sourceEntity: byId.get('n1'),
    targetEntity: byId.get('n2'),
    lane: lanes.get('e1') ?? 0,
    proxy: false,
    obstacles: [],
  })
  const r2 = routeRelationship({
    link: board.connections[1],
    source: bounds.get('n2')!,
    target: bounds.get('n1')!,
    sourceEntity: byId.get('n2'),
    targetEntity: byId.get('n1'),
    lane: lanes.get('e2') ?? 0,
    proxy: false,
    obstacles: [],
  })
  const rLoop = routeRelationship({
    link: board.connections[2],
    source: bounds.get('n1')!,
    target: bounds.get('n1')!,
    sourceEntity: byId.get('n1'),
    targetEntity: byId.get('n1'),
    lane: lanes.get('loop') ?? 0,
    proxy: false,
    obstacles: [],
  })
  assert.notEqual(r1.path, r2.path)
  assert.ok(rLoop.samples.length >= 4)
  assert.equal(rLoop.extraLabels.length, 1)
  assert.notDeepEqual(rLoop.samples[0], rLoop.samples[rLoop.samples.length - 1])
})

test('compact exchange v2, patch compiler, and context export support general visual entities end-to-end', async () => {
  const compact = {
    format: 'visual-workspace' as const,
    version: 2 as const,
    title: 'Mixed Diagram',
    entities: [
      { id: 'auth-box', kind: 'container' as const, title: 'Auth Boundary', position: { x: 0, y: 0 }, size: { width: 520, height: 300 } },
      { id: 'client', kind: 'shape' as const, shape: 'rounded-rectangle' as const, text: 'Client', position: { x: 40, y: 80 } },
      { id: 'gateway', kind: 'shape' as const, shape: 'diamond' as const, text: 'Verify?', position: { x: 280, y: 80 } },
      { id: 'note', kind: 'sticky' as const, content: 'Short TTL', position: { x: 40, y: 200 } },
    ],
    relations: [
      {
        id: 'req',
        source: 'client',
        target: 'gateway',
        title: 'Bearer',
        semantics: { type: 'request', direction: 'forward' as const },
        style: { pattern: 'dash-dot' as const, endMarker: 'filled-arrow' as const, opacity: 0.9 },
        labels: [{ id: 'lbl-1', role: 'sequence' as const, text: '1', placement: { t: 0.25, offset: -12 } }],
      },
    ],
  }

  const compiled = await compileExchange(compact, {
    mode: 'replace',
    existingDocument: seed,
    layoutProvider: createNodeElkLayoutProvider(),
  })
  assert.equal(compiled.ok, true)
  if (!compiled.ok) return
  assert.equal(compiled.board.entities.length, 4)

  const metadata = createMetadata('Mixed', '00000000-0000-4000-8000-000000000099', '2026-01-01T00:00:00.000Z')
  const ctx = await exportContext(compiled.board, metadata, { scope: 'board' })
  assert.equal(ctx.entities.length, 4)
  assert.equal(ctx.relations?.[0]?.style?.pattern, 'dash-dot')
  assert.equal(ctx.relations?.[0]?.labels?.[0]?.role, 'sequence')

  // Store + Patch transaction covering entity.create / update / resize / move
  const store = createEditor(compiled.board, metadata, { x: 0, y: 0, zoom: 1 })
  const state = store.getState()
  const patchRes = await preparePatchTransaction(
    {
      format: 'visual-workspace-patch',
      version: 1,
      documentId: '00000000-0000-4000-8000-000000000099',
      baseFingerprint: ctx.fingerprint,
      operations: [
        { op: 'entity.create', entity: createDefaultEntity('icon', 'badge', { x: 420, y: 80 }, { icon: 'shield', title: 'JWT' }) },
        { op: 'entity.resize', id: 'auth-box', size: { width: 640, height: 340 } },
        { op: 'entity.update', id: 'gateway', changes: { kind: 'shape', text: 'Valid JWT?' } },
        { op: 'entity.move', id: 'note', position: { x: 60, y: 220 } },
      ],
    },
    { board: state.history.present.board, metadata: state.history.present.metadata, viewport: state.viewport, editorRevision: state.editorRevision },
  )
  assert.equal(patchRes.ok, true)
  if (!patchRes.ok) return
  const applied = await commitTransaction(patchRes.prepared, {
    getCurrent: () => ({
      documentId: store.getState().history.present.metadata.id,
      editorRevision: store.getState().editorRevision,
      activeInteraction: store.getState().activeInteraction,
      snapshot: { ...store.getState().history.present, viewport: store.getState().viewport },
    }),
    commit: store.getState().commitPreparedTransaction,
  })
  assert.equal(applied.ok, true)
  const latest = store.getState().history.present.board
  assert.equal(latest.entities.some(e => e.id === 'badge'), true)
  const box = latest.entities.find(e => e.id === 'auth-box')
  assert.ok(box && box.kind === 'container')
  assert.equal(box.size.width, 640)
})

test('reverseConnection distinguishes logical relationship flip vs representation-only reversal and preserves world route', () => {
  const metadata = createMetadata('Reverse Contract', undefined, '2026-01-01T00:00:00.000Z')
  const a = createDefaultEntity('shape', 'a', { x: 0, y: 0 })
  const b = createDefaultEntity('shape', 'b', { x: 400, y: 0 })
  const baseBoard: Board = {
    version: 4,
    entities: [a, b],
    connections: [
      {
        id: 'forward-edge',
        kind: 'relation',
        source: 'a',
        target: 'b',
        title: 'Calls',
        notes: '',
        category: '',
        semantics: { type: 'request', direction: 'forward' },
        style: { ...defaultRelationStyle, startMarker: 'none', endMarker: 'filled-arrow' },
        labels: [
          { id: 'ls', role: 'source', text: '1', placement: { t: 0.15, offset: -14 } },
          { id: 'lt', role: 'target', text: '0..*', placement: { t: 0.85, offset: 14 } },
        ],
        geometry: {
          control: { x: 0, y: -45 },
          waypoints: [{ x: -50, y: -30 }, { x: 60, y: -30 }],
        },
      },
      {
        id: 'self-loop',
        kind: 'relation',
        source: 'a',
        target: 'a',
        title: 'Retry',
        notes: '',
        category: '',
        semantics: { type: 'retry', direction: 'forward' },
        style: { ...defaultRelationStyle, startMarker: 'none', endMarker: 'filled-arrow' },
        labels: [
          { id: 'loop-lbl', role: 'sequence', text: '1', placement: { t: 0.25, offset: -12 } },
        ],
      },
    ],
    collapsed: [],
    openNotes: [],
  }

  // 1. Default logical + visual flip on forward edge (A -> B becomes B -> A)
  const logical = executeCommand({ board: baseBoard, metadata }, { type: 'reverseConnection', id: 'forward-edge' })
  assert.equal(logical.ok, true)
  if (!logical.ok) return
  const flipped = logical.nextState.board.connections.find(c => c.id === 'forward-edge')!
  assert.equal(flipped.source, 'b')
  assert.equal(flipped.target, 'a')
  assert.equal(flipped.style.startMarker, 'none')
  assert.equal(flipped.style.endMarker, 'filled-arrow')
  assert.equal(flipped.semantics.direction, 'forward')
  assert.equal(flipped.labels?.[0]?.role, 'source')
  assert.equal(flipped.labels?.[0]?.placement.t, 0.15)
  assert.equal(flipped.labels?.[0]?.placement.offset, 14)
  assert.deepEqual(flipped.geometry?.waypoints, [{ x: 60, y: -30 }, { x: -50, y: -30 }])
  assert.deepEqual(flipped.geometry?.control, { x: 0, y: -45 })

  // 2. Representation-only reversal keeps visual arrowhead pinned to B & semantic meaning unchanged
  const repOnly = executeCommand(
    { board: baseBoard, metadata },
    { type: 'reverseConnection', id: 'forward-edge', representationOnly: true },
  )
  assert.equal(repOnly.ok, true)
  if (!repOnly.ok) return
  const repEdge = repOnly.nextState.board.connections.find(c => c.id === 'forward-edge')!
  assert.equal(repEdge.source, 'b')
  assert.equal(repEdge.target, 'a')
  assert.equal(repEdge.style.startMarker, 'filled-arrow')
  assert.equal(repEdge.style.endMarker, 'none')
  assert.equal(repEdge.semantics.direction, 'reverse')
  assert.equal(repEdge.labels?.[0]?.role, 'target')
  assert.equal(repEdge.labels?.[0]?.placement.t, 0.85)
  assert.equal(repEdge.labels?.[0]?.placement.offset, 14)

  // 3. Self-loop reversal flips visual start/end markers and direction
  const loopRev = executeCommand({ board: baseBoard, metadata }, { type: 'reverseConnection', id: 'self-loop' })
  assert.equal(loopRev.ok, true)
  if (!loopRev.ok) return
  const loopEdge = loopRev.nextState.board.connections.find(c => c.id === 'self-loop')!
  assert.equal(loopEdge.style.startMarker, 'filled-arrow')
  assert.equal(loopEdge.style.endMarker, 'none')
  assert.equal(loopEdge.semantics.direction, 'reverse')
  assert.equal(loopEdge.labels?.[0]?.placement.t, 0.75)

  // 4. Reject representationOnly on hierarchy edges
  const rootHierEdge = seed.connections.find(c => c.kind === 'hierarchy' && c.source === 'workspace')!
  const nonRootHierEdge = seed.connections.find(c => c.kind === 'hierarchy' && c.source === 'canvas')!
  const hierBad = executeCommand({ board: seed, metadata }, {
    type: 'reverseConnection',
    id: rootHierEdge.id,
    representationOnly: true,
  })
  assert.equal(hierBad.ok, false)
  if (!hierBad.ok) assert.equal(hierBad.issues[0]?.code, 'schema_error')

  // 5. Structural hierarchy reversal succeeds only for root parent->child edges and rejects non-root edges
  const hierNonRoot = executeCommand({ board: seed, metadata }, {
    type: 'reverseConnection',
    id: nonRootHierEdge.id,
  })
  assert.equal(hierNonRoot.ok, false)
  if (!hierNonRoot.ok) assert.equal(hierNonRoot.issues[0]?.code, 'multiple_parents')

  const hierRoot = executeCommand({ board: seed, metadata }, {
    type: 'reverseConnection',
    id: rootHierEdge.id,
  })
  assert.equal(hierRoot.ok, true)
  if (hierRoot.ok) {
    const flippedHier = hierRoot.nextState.board.connections.find(c => c.id === rootHierEdge.id)!
    assert.equal(flippedHier.source, rootHierEdge.target)
    assert.equal(flippedHier.target, rootHierEdge.source)
    assert.equal(flippedHier.semantics.direction, 'forward')
    assert.equal(validateBoard(hierRoot.nextState.board).ok, true)
  }
})

test('local multi-label collision handling separates overlapping labels while keeping non-colliding offsets exact', () => {
  const n1 = createDefaultEntity('shape', 'n1', { x: 0, y: 100 }, { shape: 'rectangle' })
  const n2 = createDefaultEntity('shape', 'n2', { x: 460, y: 100 }, { shape: 'diamond' })
  const box1 = getEntityBounds(n1)
  const box2 = getEntityBounds(n2)
  const link: Link = {
    id: 'multi',
    kind: 'relation',
    source: 'n1',
    target: 'n2',
    title: 'Check Authorization',
    notes: '',
    category: '',
    semantics: { type: 'condition', direction: 'forward' },
    style: defaultRelationStyle,
    labels: [
      { id: 'c1', role: 'condition', text: 'Impact >= 1%', placement: { t: 0.5, offset: 0 } },
      { id: 's1', role: 'sequence', text: '01', placement: { t: 0.5, offset: 0 } },
      { id: 's2', role: 'target', text: '0..*', placement: { t: 0.85, offset: -22 } },
    ],
  }
  const routed = routeRelationship({
    link,
    source: box1,
    target: box2,
    sourceEntity: n1,
    targetEntity: n2,
    lane: 0,
    proxy: false,
    obstacles: [],
  })
  assert.equal(routed.extraLabels.length, 3)
  const boxes = [routed.labelBox, ...routed.extraLabels.map(item => item.box)]
  const overlaps = (a: typeof boxes[number], b: typeof boxes[number]) =>
    a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      assert.equal(overlaps(boxes[i], boxes[j]), false, `Label boxes ${i} and ${j} overlapped`)
    }
  }
})

test('circle shape enforces aspect-locked circle geometry and SVG render includes ERD crow-foot markers, FK badges, and cylinder top clearance', () => {
  const circle = createDefaultEntity('shape', 'c1', { x: 40, y: 60 }, { shape: 'circle', title: 'Node' })
  assert.equal(circle.kind, 'shape')
  if (circle.kind !== 'shape') return
  assert.deepEqual(circle.size, { width: 120, height: 120 })

  const circlePt = getConnectionAnchor(circle, getEntityBounds(circle), { x: 260, y: 220 })
  const center = { x: 100, y: 120 }
  assert.ok(Math.abs(Math.hypot(circlePt.x - center.x, circlePt.y - center.y) - 60) < 1e-6)
  assert.equal(hitTestEntity(circle, { x: 44, y: 64 }, undefined, 0), false)
  assert.equal(hitTestEntity(circle, { x: 100, y: 120 }, undefined, 0), true)

  const editor = createEditor({ version: 4, entities: [circle], connections: [], collapsed: [], openNotes: [] }, createMetadata('Circle test', 'circle-doc'), { x: 0, y: 0, zoom: 1 })
  assert.equal(editor.getState().dispatchCommand({ type: 'resizeEntity', id: 'c1', size: { width: 180, height: 90 } }).ok, true)
  const resized = editor.getState().history.present.board.entities[0]
  assert.equal(resized.kind, 'shape')
  if (resized.kind === 'shape') {
    assert.equal(resized.size.width, resized.size.height)
    assert.equal(resized.size.width, 180)
  }

  const cylinder = createDefaultEntity('shape', 'cyl1', { x: 260, y: 60 }, { shape: 'cylinder', title: 'Evaluasi' })
  const users = createSemanticEntity('erd-table', 'tbl-users', { x: 40, y: 240 }, {
    name: 'users',
    columns: [
      { id: 'id', name: 'id', dataType: 'uuid', nullable: false, primaryKey: true },
      { id: 'username', name: 'username', dataType: 'varchar(50)', nullable: false, unique: true },
    ],
  })
  const posts = createSemanticEntity('erd-table', 'tbl-posts', { x: 440, y: 240 }, {
    name: 'posts',
    columns: [
      { id: 'id', name: 'id', dataType: 'uuid', nullable: false, primaryKey: true },
      { id: 'user_id', name: 'user_id', dataType: 'uuid', nullable: false },
    ],
  })
  const board: Board = {
    version: 4,
    entities: [circle, cylinder, users, posts],
    connections: [{
      id: 'rel-fk',
      kind: 'relation',
      source: 'tbl-posts',
      target: 'tbl-users',
      sourceAnchor: { mode: 'port', portId: 'user_id' },
      targetAnchor: { mode: 'port', portId: 'id' },
      title: 'writes',
      notes: '',
      category: '',
      semantics: {
        type: 'foreign_key',
        databaseKind: 'foreign-key',
        direction: 'forward',
        cardinality: { source: 'zero-or-many', target: 'one' },
      },
      style: { ...defaultRelationStyle, startMarker: 'erd-zero-many', endMarker: 'erd-one' },
    }],
    collapsed: [],
    openNotes: [],
  }
  const { svg } = renderBoardSvg(board)
  assert.ok(svg.includes('<circle cx="100" cy="120" r="60"'))
  assert.ok(svg.includes('id="m-erd-zero-many-'))
  assert.ok(svg.includes('id="m-erd-one-'))
  assert.ok(svg.includes('>PK<') || svg.includes('>PK</text>'))
  assert.ok(svg.includes('>FK</text>'))
  assert.ok(svg.includes('>UQ</text>'))
  // Cylinder text must sit below the top ellipse bottom curve (y=60 + 2*16 = 92)
  const evalMatch = svg.match(/<text[^>]*\by="([^"]+)"[^>]*>Evaluasi<\/text>/)
  assert.ok(evalMatch)
  assert.ok(Number(evalMatch[1]) > 92, `Expected cylinder text below top cap (y>92), got y=${evalMatch[1]}`)
})

