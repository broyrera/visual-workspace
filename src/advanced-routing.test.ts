import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getConnector, routeConnectorSnapshot } from './connector.ts'
import { createMetadata, defaultStyle, type Board } from './domain.ts'
import { createSemanticEntity } from './entities.ts'
import { createEditor } from './editor-state.ts'
import { compileExchange, exportCompactExchange, exportContext, exportDocument, prepareImport } from './exchange.ts'
import { moveRouteSegment, insertRouteBend, moveRouteCorner, normalizeRoute, routeConnector, routeFrame, routeSegments } from './routing.ts'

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
