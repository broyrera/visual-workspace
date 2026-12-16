import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decode, hierarchy, neighborhood, project, record, redo, undo } from './domain.ts'
import { seed } from './seed.ts'

const viewport = { x: 80, y: -30, zoom: 0.7 }

test('counts include hidden descendants and nested collapse survives expansion', () => {
  const board = { ...seed, collapsed: ['workspace', 'canvas'] }
  const graph = hierarchy(board)
  assert.equal(graph.children.get('workspace')?.length, 3)
  assert.equal(graph.descendants('workspace').size, 5)
  assert.equal(graph.representative('navigation'), 'workspace')
  assert.equal(hierarchy({ ...board, collapsed: ['canvas'] }).representative('navigation'), 'canvas')
})

test('a hidden endpoint projects to its visible ancestor without changing the link', () => {
  const links = project({ ...seed, collapsed: ['workspace'] })
  assert.equal(links.find(link => link.id === 'model-schema')?.source, 'workspace')
  assert.equal(links.find(link => link.id === 'model-schema')?.proxy, true)
  assert.equal(seed.connections.find(link => link.id === 'model-schema')?.source, 'model')
  assert.ok(!links.some(link => link.id === 'workspace-canvas'))
})

test('focus includes both link directions and excludes neighbors of neighbors', () => {
  const focus = neighborhood('model', project(seed))
  assert.deepEqual(focus.nodes, new Set(['model', 'workspace', 'schema']))
  assert.deepEqual(neighborhood('schema', project(seed)).nodes, new Set(['schema', 'storage', 'model']))
})

test('validated storage round trip preserves collapse, notes, strokes and viewport', () => {
  const board = {
    ...seed,
    collapsed: ['canvas'],
    openNotes: ['model-schema'],
    entities: [
      ...seed.entities,
      { id: 'ink', kind: 'freehand' as const, position: { x: -13, y: 38 }, size: { width: 8, height: 8 }, points: [{ x: 4, y: 4 }] },
    ],
  }
  assert.deepEqual(decode(JSON.stringify({ board, viewport })), { board, viewport })
  assert.throws(() => decode(JSON.stringify({ board: { ...board, version: 4 }, viewport })))
})

test('rejects structural cycles and multiple parents', () => {
  const edge = seed.connections[0]
  const invalid = (source: string, target: string) => decode(JSON.stringify({
    board: { ...seed, connections: [...seed.connections, { ...edge, id: 'invalid', source, target }] }, viewport,
  }))
  assert.throws(() => invalid('navigation', 'workspace'), /cycle/)
  assert.throws(() => invalid('storage', 'canvas'), /Multiple parents/)
})

test('undo and redo preserve document snapshots and new edits clear redo', () => {
  const initial = { present: seed, past: [], future: [] }
  const edited = record(initial, { ...seed, collapsed: ['canvas'] })
  assert.equal(undo(edited).present, seed)
  assert.equal(redo(undo(edited)).present, edited.present)
  assert.deepEqual(record(undo(edited), { ...seed, collapsed: ['workspace'] }).future, [])
})
