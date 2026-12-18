import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDefaultEntity, createMetadata, type Board } from './domain.ts'
import { createSemanticEntity, type CustomConnectionPort } from './entities.ts'
import { createEditor } from './editor-state.ts'
import { getConnector, routeConnectorSnapshot } from './connector.ts'
import { evaluateAttachmentCandidate, getConnectionAnchor, getEntityBounds } from './geometry.ts'
import { compileExchange, exportCompactExchange, exportContext } from './exchange.ts'
import { moveRouteSegment, removeRouteBend, routeSegments, snapRouteHandle } from './routing.ts'

test('removing or snapping a selected corner reduces the detour without diagonals', () => {
  const start = { x: 0, y: 0 }, end = { x: 200, y: 0 }
  const detour = moveRouteSegment([start, end], 0, { x: 100, y: -60 })
  assert.deepEqual(removeRouteBend(detour, 2, true), [start, end])
  const snapped = snapRouteHandle(detour, 2, { x: 100, y: -4 }, 6)
  const collapsed = moveRouteSegment(detour, 2, snapped)
  assert.deepEqual(collapsed, [start, end])
  assert.equal(routeSegments(collapsed).some(segment => segment.orientation === 'diagonal'), false)
})

test('custom ports follow shape geometry, preserve stable attachment, and reassign atomically', async () => {
  const shape = createDefaultEntity('shape', 'shape', { x: 40, y: 30 }, { shape: 'ellipse' })
  const board: Board = { version: 4, entities: [shape], connections: [], collapsed: [], openNotes: [] }
  const editor = createEditor(board, createMetadata('Ports', 'port-test'), { x: 0, y: 0, zoom: 1 })
  const { dispatchCommand, back, forward } = editor.getState()
  const current = () => editor.getState().history.present
  const input: CustomConnectionPort = { id: 'in', name: 'Input', direction: 'input', position: { mode: 'perimeter', edge: 'left', offset: 0.2 } }
  const second: CustomConnectionPort = { ...input, id: 'second', name: 'Second', position: { mode: 'perimeter', edge: 'bottom', offset: 0.5 } }
  assert.ok(dispatchCommand({ type: 'upsertPort', entityId: shape.id, port: input }).ok)
  assert.ok(dispatchCommand({ type: 'upsertPort', entityId: shape.id, port: second }).ok)

  const attached = () => ({ kind: 'entity' as const, entityId: shape.id, anchor: { mode: 'port' as const, portId: input.id } })
  const entity = current().board.entities[0]
  const box = getEntityBounds(entity)
  const portPoint = getConnectionAnchor(entity, box, { x: -100, y: 200 }, attached().anchor)
  const normalized = ((portPoint.x - (box.x + box.width / 2)) / (box.width / 2)) ** 2 +
    ((portPoint.y - (box.y + box.height / 2)) / (box.height / 2)) ** 2
  assert.ok(Math.abs(normalized - 1) < 1e-9)
  assert.deepEqual(evaluateAttachmentCandidate(entity, box, portPoint, 1, 0)?.anchor, attached().anchor)
  assert.ok(dispatchCommand({ type: 'createConnector', id: 'link', start: attached(),
    end: { kind: 'free', point: { x: 450, y: 30 } } }).ok)
  const connector = () => getConnector(current().board, 'link')!
  const route = () => routeConnectorSnapshot(connector(), new Map(current().board.entities.map(node => [node.id, node]))).result
  assert.deepEqual(route().startPoint, portPoint)
  assert.ok(dispatchCommand({ type: 'updateEntity', id: shape.id, changes: { kind: 'shape', text: 'Updated shape' } }).ok)
  assert.ok(dispatchCommand({ type: 'upsertPort', entityId: shape.id, port: { ...input, name: 'Renamed' } }).ok)
  assert.deepEqual(connector().start, attached())
  assert.ok(dispatchCommand({ type: 'resizeEntity', id: shape.id, size: { width: 300, height: 160 } }).ok)
  assert.ok(dispatchCommand({ type: 'moveEntities', moves: [{ id: shape.id, delta: { x: 42, y: 58 } }] }).ok)
  assert.notDeepEqual(route().startPoint, portPoint)
  assert.equal(dispatchCommand({ type: 'deletePort', entityId: shape.id, portId: input.id }).ok, false)
  assert.ok(dispatchCommand({ type: 'deletePort', entityId: shape.id, portId: input.id,
    replacement: { mode: 'port', portId: second.id } }).ok)
  assert.deepEqual(connector().start, { ...attached(), anchor: { mode: 'port', portId: second.id } })
  back()
  assert.deepEqual(connector().start, attached())
  forward()
  const context = await exportContext(current().board, current().metadata, { scope: 'board' })
  assert.deepEqual(context.entities.find(node => node.id === shape.id)?.ports, [second])
  const compiled = await compileExchange(exportCompactExchange(current().board, current().metadata), { mode: 'replace' })
  assert.ok(compiled.ok)
  assert.deepEqual(getConnector(compiled.board, 'link')?.start, connector().start)
})

test('ERD column IDs cannot collide with custom ports or be replaced with custom ports on foreign keys', () => {
  const table = createSemanticEntity('erd-table', 'table', { x: 0, y: 0 }, {
    name: 'Table', columns: [{ id: 'key', name: 'id', dataType: 'uuid', nullable: false, primaryKey: true }],
  })
  const editor = createEditor({ version: 4, entities: [table], connections: [], collapsed: [], openNotes: [] },
    createMetadata('ERD'), { x: 0, y: 0, zoom: 1 })
  const { dispatchCommand } = editor.getState()
  const port: CustomConnectionPort = { id: 'key', position: { mode: 'perimeter', edge: 'top', offset: 0.5 } }
  assert.equal(dispatchCommand({ type: 'upsertPort', entityId: table.id, port }).ok, false)
  assert.ok(dispatchCommand({ type: 'upsertPort', entityId: table.id, port: { ...port, id: 'service' } }).ok)
  assert.equal(dispatchCommand({ type: 'createConnection', kind: 'relation', source: table.id, target: table.id,
    sourceAnchor: { mode: 'port', portId: 'key' }, targetAnchor: { mode: 'port', portId: 'service' },
    semantics: { databaseKind: 'foreign-key' } }).ok, false)
})
