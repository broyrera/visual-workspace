import { defaultStyle, hierarchy, type Board, type Link, type Point } from './domain.ts'

export function makeLink(source: string, target: string, kind: Link['kind']): Link {
  return { id: crypto.randomUUID(), source, target, kind, title: kind === 'relation' ? 'Relationship' : '',
    notes: '', category: '', style: defaultStyle }
}

export function insertNode(board: Board, id: string, position: Point, parent?: string, sibling?: { id: string; before: boolean }): Board {
  const owner = board.nodes.find(node => node.id === parent)
  if (parent && !owner) return board
  const connections = [...board.connections]
  if (parent) {
    const link = makeLink(parent, id, 'hierarchy')
    const index = sibling ? connections.findIndex(edge =>
      edge.kind === 'hierarchy' && edge.source === parent && edge.target === sibling.id) : -1
    connections.splice(index < 0 ? connections.length : index + (sibling?.before ? 0 : 1), 0, link)
  }
  return {
    ...board, nodes: [...board.nodes, { id, position, title: 'New node', tone: owner?.tone ?? 'blue', color: owner?.color }],
    connections,
    collapsed: parent ? board.collapsed.filter(id => id !== parent) : board.collapsed,
  }
}

export function canReparent(board: Board, id: string, parent?: string) {
  const graph = hierarchy(board)
  return board.nodes.some(node => node.id === id) && graph.parents.get(id) !== parent &&
    (!parent || (parent !== id && board.nodes.some(node => node.id === parent) && !graph.descendants(id).has(parent)))
}

export function reparent(board: Board, id: string, parent?: string): Board {
  if (!canReparent(board, id, parent)) return board
  const old = board.connections.find(edge => edge.kind === 'hierarchy' && edge.target === id)
  const connections = board.connections.filter(edge => edge !== old)
  if (parent) connections.push(old ? { ...old, source: parent } : makeLink(parent, id, 'hierarchy'))
  return { ...board, connections }
}

export function reorderSibling(board: Board, id: string, direction: -1 | 1): Board {
  const connections = [...board.connections]
  const index = connections.findIndex(edge => edge.kind === 'hierarchy' && edge.target === id)
  if (index < 0) return board
  const edge = connections[index]
  for (let next = index + direction; next >= 0 && next < connections.length; next += direction) {
    if (connections[next].kind !== 'hierarchy' || connections[next].source !== edge.source) continue
    ;[connections[index], connections[next]] = [connections[next], connections[index]]
    return { ...board, connections }
  }
  return board
}

export function remove(board: Board, ids: string[], mode: 'subtree' | 'keep-children'): Board {
  const deleted = new Set(ids)
  const graph = hierarchy(board)
  if (mode === 'subtree') ids.forEach(id => graph.descendants(id).forEach(child => deleted.add(child)))
  const connections = board.connections.flatMap(edge => {
    if (deleted.has(edge.id) || deleted.has(edge.target)) return []
    if (!deleted.has(edge.source)) return [edge]
    if (edge.kind !== 'hierarchy' || mode !== 'keep-children') return []
    let source = graph.parents.get(edge.source)
    while (source && deleted.has(source)) source = graph.parents.get(source)
    return source ? [{ ...edge, source }] : []
  })
  const retained = new Set(connections.map(edge => edge.id))
  return { ...board, connections, nodes: board.nodes.filter(node => !deleted.has(node.id)),
    strokes: board.strokes.filter(stroke => !deleted.has(stroke.id)),
    collapsed: board.collapsed.filter(id => !deleted.has(id)), openNotes: board.openNotes.filter(id => retained.has(id)) }
}

export function fragment(board: Board, ids: string[], subtree = false, keepParent = false): Board {
  const chosen = new Set(ids)
  const graph = hierarchy(board)
  if (subtree) ids.forEach(id => graph.descendants(id).forEach(child => chosen.add(child)))
  return { ...board, nodes: board.nodes.filter(node => chosen.has(node.id)),
    strokes: board.strokes.filter(item => chosen.has(item.id)),
    connections: board.connections.filter(edge => chosen.has(edge.target) &&
      (chosen.has(edge.source) || (keepParent && edge.kind === 'hierarchy'))),
    collapsed: board.collapsed.filter(id => chosen.has(id)),
    openNotes: board.openNotes.filter(id => board.connections.some(edge =>
      edge.id === id && chosen.has(edge.source) && chosen.has(edge.target))) }
}

export function paste(board: Board, copy: Board, at?: Point) {
  const items = [...copy.nodes, ...copy.strokes]
  if (!items.length) return { board, ids: [] }
  const ids = new Map(items.map(item => [item.id, crypto.randomUUID()]))
  const delta = at ? { x: at.x - Math.min(...items.map(item => item.position.x)),
    y: at.y - Math.min(...items.map(item => item.position.y)) } : { x: 30, y: 65 }
  const move = <T extends { id: string; position: Point }>(item: T): T => ({
    ...item, id: ids.get(item.id)!, position: { x: item.position.x + delta.x, y: item.position.y + delta.y },
  })
  const links = copy.connections.flatMap(edge => {
    const source = ids.get(edge.source) ?? (edge.kind === 'hierarchy' && board.nodes.some(node => node.id === edge.source) ? edge.source : undefined)
    const target = ids.get(edge.target)
    if (!source || !target) return []
    return [{ ...edge, id: crypto.randomUUID(), source, target }]
  })
  return {
    ids: [...ids.values()],
    board: { ...board, nodes: [...board.nodes, ...copy.nodes.map(move)], strokes: [...board.strokes, ...copy.strokes.map(move)],
      connections: [...board.connections, ...links],
      collapsed: [...board.collapsed, ...copy.collapsed.map(id => ids.get(id)!)],
      openNotes: [...board.openNotes, ...links.filter(link => copy.connections.some(edge =>
        copy.openNotes.includes(edge.id) && ids.get(edge.source) === link.source && ids.get(edge.target) === link.target)).map(link => link.id)] },
  }
}
