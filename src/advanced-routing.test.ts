import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getConnector, routeConnectorSnapshot } from './connector.ts'
import { createMetadata, defaultStyle, type Board } from './domain.ts'
import { createSemanticEntity } from './entities.ts'
import { createEditor } from './editor-state.ts'
import { compileExchange, exportCompactExchange, exportContext, exportDocument, prepareImport } from './exchange.ts'
import { moveRouteSegment, insertRouteBend, moveRouteCorner, normalizeRoute, parallelLanes, reconcileConnectorLabels, routeConnector, routeFrame, routeSegments, segmentIntersectsBox } from './routing.ts'

test('orthogonal edits preserve endpoints and simplify successive detours', () => {
  const a = { x: 0, y: 0 }, b = { x: 200, y: 0 }
  const bent = moveRouteSegment([a, b], 0, { x: 100, y: -50 })
  assert.deepEqual(bent, [a, { x: 50, y: 0 }, { x: 50, y: -50 }, { x: 150, y: -50 }, { x: 150, y: 0 }, b])
  const shifted = moveRouteSegment(bent, 1, { x: 80, y: 200 })
  assert.deepEqual(shifted[1], { x: 80, y: 0 })
  const corner = moveRouteCorner(shifted, 3, { x: 140, y: -90 }, true)
  const second = insertRouteBend(corner, { x: 104, y: -150 }, true)
  assert.deepEqual(second[0], a)
  assert.deepEqual(second.at(-1), b)
  assert.ok(second.length > corner.length)
  assert.ok(routeSegments(second).every(segment => segment.orientation !== 'diagonal'))
  assert.deepEqual(normalizeRoute([a, a, { x: 100, y: 0 }, b], true), [a, b])
})

test('automatic orthogonal routing avoids obstacles deterministically and manual geometry ignores them', () => {
  const source = { x: 0, y: 0, width: 0, height: 0 }
  const target = { x: 300, y: 0, width: 0, height: 0 }
  const obstacles = [{ x: 100, y: -40, width: 100, height: 80 }]
  const input = { id: 'r', source, target, style: { ...defaultStyle, routing: 'orthogonal' as const }, title: '', lane: 0, proxy: false, obstacles }
  const route = routeConnector(input)
  assert.deepEqual(routeConnector(input).vertices, route.vertices)
  assert.ok(route.vertices!.some(point => Math.abs(point.y) >= 52))
  assert.ok(route.segments.every(segment => segment.orientation !== 'diagonal'))
  const routeGeometry = routeFrame(route, [{ x: 0, y: 0 }, { x: 300, y: 0 }])
  const manual = routeConnector({ ...input, geometry: { route: routeGeometry }, style: { ...input.style, routing: 'manual-orthogonal', cornerRadius: 0 } })
  assert.deepEqual(manual.vertices, routeGeometry.vertices)
})

test('manual routes retain ERD ports, semantics and geometry through moves, undo and exchange', async () => {
  const table = (id: string, x: number) => createSemanticEntity('erd-table', id, { x, y: 0 }, {
    name: id, columns: [{ id: 'key', name: 'id', dataType: 'uuid', nullable: false, primaryKey: true }],
  })
  const anchor = { mode: 'port', portId: 'key' } as const
  const board: Board = {
    version: 4, entities: [table('a', 0), table('b', 600)], connections: [], collapsed: [], openNotes: [],
  }
  const editor = createEditor(board, createMetadata('Routes', 'route-board'), { x: 0, y: 0, zoom: 1 })
  const { dispatchCommand, back, forward } = editor.getState()
  const state = () => editor.getState().history.present
  const snapshot = () => getConnector(state().board, 'relationship')!
  const visible = () => routeConnectorSnapshot(snapshot(), new Map(state().board.entities.map(entity => [entity.id, entity]))).result
  assert.equal(dispatchCommand({
    type: 'createConnection', id: 'relationship', source: 'a', target: 'b', kind: 'relation', sourceAnchor: anchor, targetAnchor: anchor,
    semantics: { type: 'foreign_key', databaseKind: 'foreign-key', cardinality: { source: 'one', target: 'zero-or-many' } },
    style: { routing: 'straight', pattern: 'dotted' },
  }).ok, true)
  const before = visible()
  const semantics = snapshot().semantics
  const vertices = moveRouteSegment([before.startPoint, before.endPoint], 0, { x: 350, y: -65 })
  assert.equal(dispatchCommand({
    type: 'setConnectorRouting', id: 'relationship', routing: 'manual-orthogonal', route: routeFrame(before, vertices),
  }).ok, true)
  assert.deepEqual(snapshot().semantics, semantics)
  assert.equal(snapshot().style.pattern, 'dotted')
  assert.deepEqual(visible().vertices, vertices)

  assert.equal(dispatchCommand({ type: 'moveEntities', moves: [{ id: 'a', delta: { x: 0, y: 100 } }] }).ok, true)
  const moved = visible()
  assert.equal(moved.startPoint.y, before.startPoint.y + 100)
  assert.deepEqual(moved.endPoint, before.endPoint)
  assert.ok(moved.vertices!.some(point => point.y === -65))
  assert.ok(moved.segments.every(segment => segment.orientation !== 'diagonal'))
  assert.deepEqual(snapshot().start, { kind: 'entity', entityId: 'a', anchor })
  back()
  assert.deepEqual(visible().vertices, vertices)
  forward()
  assert.deepEqual(visible().vertices, moved.vertices)
  assert.equal(dispatchCommand({ type: 'reverseConnection', id: 'relationship', representationOnly: true }).ok, true)
  assert.deepEqual(visible().vertices, [...moved.vertices!].reverse())

  const current = { ...state(), viewport: { x: 0, y: 0, zoom: 1 } }
  const full = await exportDocument(current)
  const imported = await prepareImport(JSON.stringify(full), { mode: 'replace', current, baseEditorRevision: 'routing' })
  assert.equal(imported.ok, true)
  if (imported.ok) assert.deepEqual(imported.prepared.nextState.board.connections[0].geometry, snapshot().geometry)
  const compact = exportCompactExchange(state().board, state().metadata, { includePositions: true })
  const compiled = await compileExchange(compact, { mode: 'replace' })
  assert.equal(compiled.ok, true)
  if (compiled.ok) assert.deepEqual(compiled.board.connections[0].geometry, snapshot().geometry)
  const context = await exportContext(state().board, state().metadata, { scope: 'board' })
  assert.deepEqual(context.relations[0].geometry, snapshot().geometry)
  assert.deepEqual(context.relations[0].resolvedRoute?.vertices, visible().vertices)
  const delta = { x: 30, y: -70 }
  assert.equal(dispatchCommand({ type: 'moveEntities', moves: [{ id: 'a', delta }, { id: 'b', delta }] }).ok, true)
  const translated = visible()
  assert.deepEqual(translated.vertices, [...moved.vertices!].reverse().map(point => ({ x: point.x + delta.x, y: point.y + delta.y })))
  assert.equal(dispatchCommand({ type: 'moveEntities', moves: [{ id: 'a', delta: { x: 0, y: 25 } }] }).ok, true)
  assert.ok(visible().vertices!.some(point => point.y === -65 + delta.y))
})

test('draw.io orthogonal routing uses symmetric face midpoints, clean L-bends, port wrap-around, and staggered obstacle corridors', () => {
  const orth = { ...defaultStyle, routing: 'orthogonal' as const }
  // 1. Overlapping Y row: exits East center, enters West center at exact midpoint regardless of ID
  const boxA = { x: 100, y: 100, width: 120, height: 60 }
  const boxB = { x: 320, y: 120, width: 120, height: 60 }
  const row1 = routeConnector({ id: 'edge-alpha', source: boxA, target: boxB, style: orth, title: '', lane: 0, proxy: false, obstacles: [] })
  const row2 = routeConnector({ id: 'edge-zeta-999', source: boxA, target: boxB, style: orth, title: '', lane: 0, proxy: false, obstacles: [] })
  assert.deepEqual(row1.vertices, [
    { x: 220, y: 130 },
    { x: 270, y: 130 },
    { x: 270, y: 150 },
    { x: 320, y: 150 },
  ])
  assert.deepEqual(row1.vertices, row2.vertices)

  // 2. Diagonal boxes with clear gaps produce a clean 1-bend L-route at cardinal midpoints
  const diagTarget = { x: 320, y: 240, width: 120, height: 60 }
  const diag = routeConnector({ id: 'diag', source: boxA, target: diagTarget, style: orth, title: '', lane: 0, proxy: false, obstacles: [] })
  assert.equal(diag.vertices?.length, 3)
  assert.deepEqual(diag.vertices, [
    { x: 220, y: 130 },
    { x: 380, y: 130 },
    { x: 380, y: 240 },
  ])

  // 3. Free point to vertically stacked boxes never grazes target borders
  const origin = { x: 50, y: 220, width: 0, height: 0 }
  const upper = { x: 220, y: 60, width: 120, height: 60 }
  const lower = { x: 190, y: 340, width: 120, height: 60 }
  const rUpper = routeConnector({ id: 'u1', source: origin, target: upper, style: orth, title: '', lane: 0, proxy: false, obstacles: [] })
  const rLower = routeConnector({ id: 'l2', source: origin, target: lower, style: orth, title: '', lane: 0, proxy: false, obstacles: [] })
  assert.deepEqual(rUpper.vertices, [{ x: 50, y: 220 }, { x: 50, y: 90 }, { x: 220, y: 90 }])
  assert.deepEqual(rLower.vertices, [{ x: 50, y: 220 }, { x: 50, y: 370 }, { x: 190, y: 370 }])

  // 4. Backward fixed port exits outward and wraps around sourceBox without slicing through it
  const sourceWithEastPort = createSemanticEntity('erd-table', 'src', { x: 240, y: 120 }, {
    name: 'src', columns: [{ id: 'c1', name: 'id', dataType: 'uuid', nullable: false, primaryKey: true }],
  })
  const portSourceEntity = {
    kind: 'shape' as const,
    shape: 'rectangle' as const,
    ports: [{ id: 'out-e', position: { mode: 'perimeter' as const, edge: 'right' as const, offset: 0.5 } }],
  }
  const behindTarget = { x: 40, y: 120, width: 120, height: 60 }
  const wrap = routeConnector({
    id: 'wrap',
    source: { x: 240, y: 120, width: 120, height: 60 },
    target: behindTarget,
    sourceEntity: portSourceEntity,
    sourceAnchor: { mode: 'port', portId: 'out-e' },
    style: orth,
    title: '',
    lane: 0,
    proxy: false,
    obstacles: [],
  })
  void sourceWithEastPort
  assert.ok(wrap.vertices && wrap.vertices.length >= 4)
  assert.ok(wrap.vertices[1].x > wrap.vertices[0].x, 'must leave East port rightward before wrapping')
  assert.ok(wrap.segments.slice(1).every(seg =>
    seg.end.x <= 240 || seg.start.x >= 360 || seg.start.y <= 120 || seg.start.y >= 180,
  ), 'interior segments must not cut through sourceBox')

  // 5. Staggered obstacles requiring multi-turn corridor search
  const s = { x: 0, y: 100, width: 60, height: 40 }
  const t = { x: 400, y: 100, width: 60, height: 40 }
  const obs1 = { x: 140, y: 40, width: 60, height: 140 }
  const obs2 = { x: 260, y: 100, width: 60, height: 160 }
  const multi = routeConnector({ id: 'multi', source: s, target: t, style: orth, title: '', lane: 0, proxy: false, obstacles: [obs1, obs2] })
  assert.ok(multi.vertices && multi.vertices.length >= 4)
  assert.ok(multi.segments.every(seg => seg.orientation !== 'diagonal'))
  for (const seg of multi.segments) {
    const minX = Math.min(seg.start.x, seg.end.x), maxX = Math.max(seg.start.x, seg.end.x)
    const minY = Math.min(seg.start.y, seg.end.y), maxY = Math.max(seg.start.y, seg.end.y)
    for (const obs of [obs1, obs2]) {
      const hits = maxX >= obs.x - 12 && minX <= obs.x + obs.width + 12 && maxY >= obs.y - 12 && minY <= obs.y + obs.height + 12
      assert.equal(hits, false, `segment (${seg.start.x},${seg.start.y})->(${seg.end.x},${seg.end.y}) hit padded obstacle`)
    }
  }
})

test('parallel vertically stacked ERD connections split sides and labels avoid crossing segments', () => {
  const users = createSemanticEntity('erd-table', 'users', { x: 120, y: 120 }, {
    name: 'users',
    columns: [{ id: 'id', name: 'id', dataType: 'uuid', nullable: false, primaryKey: true }],
  })
  const follows = createSemanticEntity('erd-table', 'follows', { x: 120, y: 420 }, {
    name: 'follows',
    columns: [
      { id: 'follower_id', name: 'follower_id', dataType: 'uuid', nullable: false },
      { id: 'following_id', name: 'following_id', dataType: 'uuid', nullable: false },
    ],
  })
  const lanes = parallelLanes([
    { id: 'c1', source: 'follows', target: 'users' },
    { id: 'c2', source: 'follows', target: 'users' },
  ])
  const orth = { ...defaultStyle, routing: 'orthogonal' as const }
  const srcBox = { x: 120, y: 420, width: 320, height: 100 }
  const dstBox = { x: 120, y: 120, width: 320, height: 68 }
  const r1 = routeConnector({
    id: 'c1', sourceId: 'follows', targetId: 'users', source: srcBox, target: dstBox,
    sourceEntity: follows, targetEntity: users,
    sourceAnchor: { mode: 'port', portId: 'follower_id' }, targetAnchor: { mode: 'port', portId: 'id' },
    style: orth, title: 'follower', lane: lanes.get('c1')!, proxy: false, obstacles: [],
  })
  const r2 = routeConnector({
    id: 'c2', sourceId: 'follows', targetId: 'users', source: srcBox, target: dstBox,
    sourceEntity: follows, targetEntity: users,
    sourceAnchor: { mode: 'port', portId: 'following_id' }, targetAnchor: { mode: 'port', portId: 'id' },
    style: orth, title: 'following', lane: lanes.get('c2')!, proxy: false, obstacles: [],
  })
  assert.notEqual(r1.startPoint.x, r2.startPoint.x, 'Parallel vertically stacked ERD links should exit opposite table edges')

  // Edge label reconciliation should move an edge label off another edge's vertical crossing segment
  const horiz = routeConnector({
    id: 'h', source: { x: 0, y: 90, width: 40, height: 40 }, target: { x: 240, y: 90, width: 40, height: 40 },
    style: orth, title: 'on post', lane: 0, proxy: false, obstacles: [],
  })
  const vert = routeConnector({
    id: 'v', source: { x: 120, y: 0, width: 40, height: 40 }, target: { x: 120, y: 180, width: 40, height: 40 },
    style: orth, title: '', lane: 0, proxy: false, obstacles: [],
  })
  reconcileConnectorLabels(
    [
      { id: 'h', title: 'on post', hasManualLabel: false, hasManualNote: false, result: horiz },
      { id: 'v', title: '', hasManualLabel: false, hasManualNote: false, result: vert },
    ],
    [{ x: 0, y: 90, width: 40, height: 40 }, { x: 240, y: 90, width: 40, height: 40 }],
  )
  assert.equal(
    vert.segments.some(seg => segmentIntersectsBox(seg.start, seg.end, horiz.labelBox)),
    false,
    'Reconciled primary label should step aside from crossing connector segments',
  )
})
