import assert from 'node:assert/strict'
import { test } from 'node:test'
import { seed } from './seed.ts'
import { boardMindmapNodes, decode, hierarchy, project, record, redo, undo } from './domain.ts'
import { fragment, insertNode, makeLink, paste, remove, reparent, reorderSibling } from './commands.ts'
import { parallelLanes, routeRelationship, waypointOffsets } from './routing.ts'

test('create root, child and sibling and preserve cross-links when moving or detaching branches', () => {
  const root = insertNode(seed, 'root', { x: 10, y: 20 })
  const child = insertNode(root, 'child', { x: 30, y: 50 }, 'root')
  const sibling = insertNode(child, 'sibling', { x: 30, y: 90 }, 'root')
  const moved = reparent({ ...sibling, collapsed: ['canvas'] }, 'workspace', 'root')
  assert.deepEqual(hierarchy(moved).children.get('root'), ['child', 'sibling', 'workspace'])
  assert.equal(hierarchy(moved).descendants('root').size, 8)
  assert.deepEqual(project(moved).filter(edge => edge.kind === 'relation'), project(seed).filter(edge => edge.kind === 'relation'))
  assert.deepEqual(moved.collapsed, ['canvas'])
  assert.equal(reparent(moved, 'workspace', 'coordinates'), moved)
  assert.equal(reparent(moved, 'workspace', 'workspace'), moved)
  assert.equal(hierarchy(reparent(moved, 'workspace')).parents.has('workspace'), false)
  assert.deepEqual(hierarchy(reorderSibling(moved, 'sibling', -1)).children.get('root'), ['sibling', 'child', 'workspace'])
})

test('deletion preserves children when requested and undo restores the deleted tree and links', () => {
  const kept = remove(seed, ['canvas'], 'keep-children')
  assert.equal(hierarchy(kept).parents.get('navigation'), 'workspace')
  const removed = remove(seed, ['workspace'], 'subtree')
  assert.equal(boardMindmapNodes(removed).length, 3)
  assert.equal(removed.connections.some(link => link.id === 'model-schema'), false)
  const transaction = record({ present: seed, past: [], future: [] }, removed)
  assert.equal(undo(transaction).present, seed)
  assert.equal(redo(undo(transaction)).present, removed)
})

test('duplicate subtree remaps IDs, keeps its parent, and preserves nested collapse', () => {
  const board = { ...seed, collapsed: ['canvas'] }
  const copy = fragment(board, ['canvas'], true, true)
  const result = paste(board, copy)
  assert.equal(result.ids.length, 3)
  const id = result.ids[0]
  assert.equal(hierarchy(result.board).parents.get(id), 'workspace')
  assert.equal(hierarchy(result.board).descendants(id).size, 2)
  assert.ok(result.board.collapsed.includes(id))
})

test('manual route offsets follow moved endpoints, parallel paths separate, and proxies ignore manual geometry', () => {
  const source = { x: 10, y: 30, width: 120, height: 42 }
  const target = { ...source, x: 470 }
  const one = makeLink('a', 'b', 'relation'), two = makeLink('b', 'a', 'relation')
  const lanes = parallelLanes([one, two])
  const base = { source, target, obstacles: [], proxy: false }
  const first = routeRelationship({ ...base, link: one, lane: lanes.get(one.id)! })
  const second = routeRelationship({ ...base, source: target, target: source, link: two, lane: lanes.get(two.id)! })
  assert.notEqual(first.label.y, second.label.y)
  const way = { x: 260, y: 158 }
  const link = { ...one, geometry: { waypoints: waypointOffsets([way], source, target) } }
  assert.deepEqual(routeRelationship({ ...base, lane: 0, link }).waypoints, [way])
  assert.deepEqual(routeRelationship({ ...base, lane: 0, link, target: { ...target, y: 50 } }).waypoints, [{ ...way, y: 168 }])
  assert.deepEqual(routeRelationship({ ...base, lane: 0, link, proxy: true }).waypoints, [])
  const loop = routeRelationship({ ...base, target: source, lane: 0, link: makeLink('a', 'a', 'relation') })
  assert.match(loop.path, / C /)
})

test('POC migration keeps established data and rejects unsupported versions', () => {
  const viewport = { x: 50, y: 10, zoom: 0.8 }
  const legacyV1 = {
    version: 1,
    nodes: boardMindmapNodes(seed).map(({ id, position, title, notes, tone, color }) => ({
      id, position, title, tone, ...(notes ? { notes } : {}), ...(color ? { color } : {}),
    })),
    connections: seed.connections.map(({ id, source, target, kind, title, notes, category }) => ({
      id, source, target, kind, title, notes, category,
      style: { pattern: 'dashed' as const, routing: 'curve' as const, color: '#b4a0ce', width: 2, arrows: 'end' as const },
    })),
    strokes: [],
    collapsed: ['canvas'],
    openNotes: [],
  }
  const migrated = decode(JSON.stringify({ board: legacyV1, viewport }))
  assert.equal(migrated.board.version, 3)
  assert.deepEqual(migrated.board.collapsed, ['canvas'])
  assert.deepEqual(migrated.viewport, viewport)
  assert.equal(migrated.board.entities.length, seed.entities.length)
  assert.throws(() => decode(JSON.stringify({ board: { ...seed, version: 4 }, viewport })))
})

test('automatic routing steers a same-column relationship around intervening nodes', () => {
  const source = { x: 0, y: 0, width: 178, height: 48 }
  const target = { ...source, y: 350 }
  const obstacle = { ...source, y: 150 }
  const route = routeRelationship({
    source, target, obstacles: [obstacle], lane: 0,
    link: makeLink('a', 'b', 'relation'), proxy: false,
  })
  assert.ok(route.samples.every(point => point.y < obstacle.y || point.y > obstacle.y + obstacle.height ||
    point.x < obstacle.x || point.x > obstacle.x + obstacle.width))
})
