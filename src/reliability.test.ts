import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decode, hierarchy, incidentIndex, project } from './domain.ts'
import { makeLink, reparent } from './commands.ts'
import { BoxIndex } from './spatial.ts'
import { seed } from './seed.ts'

test('indexes a deep chain iteratively and restores proxy endpoints after reparent and expansion', () => {
  const count = 8000
  const entities = Array.from({ length: count }, (_, index) => ({ ...seed.entities[0], id: 'chain-' + index }))
  const connections = entities.slice(1, -1).map((node, index) => ({
    ...seed.connections[0], id: 'tree-' + index, source: entities[index].id, target: node.id,
  }))
  const leaf = entities[count - 2].id
  const detachedRoot = entities.at(-1)!.id
  const relation = makeLink(leaf, detachedRoot, 'relation')
  connections.push(relation)
  const board = decode(JSON.stringify({
    board: { ...seed, entities, connections, collapsed: ['chain-2'] },
    viewport: { x: 0, y: 0, zoom: 1 },
  })).board
  const index = hierarchy(board)
  assert.equal(index.totals.get('chain-0'), count - 2)
  assert.equal(index.representative(leaf), 'chain-2')
  assert.equal(incidentIndex(project(board)).get('chain-2')?.find(link => link.id === relation.id)?.source, 'chain-2')
  const moved = reparent(board, 'chain-2', detachedRoot)
  assert.equal(hierarchy(moved).totals.get(detachedRoot), count - 3)
  assert.equal(hierarchy(moved).totals.get('chain-0'), 1)
  assert.equal(moved.connections.find(link => link.id === relation.id), board.connections.find(link => link.id === relation.id))
  assert.equal(project({ ...moved, collapsed: [] }).find(link => link.id === relation.id)?.source, leaf)
})

test('spatial lookup covers negative cells, large drawings and endpoint exclusions', () => {
  const index = new BoxIndex()
  const card = { x: -260, y: -145, width: 178, height: 48 }
  index.add(card)
  index.add({ x: 0, y: 0, width: 12000, height: 12000 })
  assert.equal(index.intersects({ x: -250, y: -105, width: 0, height: 0 }), true)
  assert.equal(index.intersects({ x: -250, y: -105, width: 0, height: 0 }, 3, box => box === card), false)
  assert.equal(index.intersects({ x: 11000, y: 11000, width: 1, height: 1 }), true)
})
