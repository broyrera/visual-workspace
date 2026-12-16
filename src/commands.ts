import {
  defaultStyle, hierarchy, mapZodIssues, validateBoard,
  type Board, type DocumentMetadata, type Geometry, type Link, type Point,
} from './domain.ts'
import {
  defaultCommandContext, documentCommandSchema,
  type CommandExecutionContext, type CommandIssue, type CommandResult, type DocumentCommand,
} from './command-types.ts'

export function makeLink(source: string, target: string, kind: Link['kind'], id: string = crypto.randomUUID()): Link {
  return {
    id, source, target, kind, title: kind === 'relation' ? 'Relationship' : '',
    notes: '', category: '', style: defaultStyle,
  }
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
    collapsed: parent ? board.collapsed.filter(item => item !== parent) : board.collapsed,
  }
}

export function canReparent(board: Board, id: string, parent?: string) {
  const graph = hierarchy(board)
  return board.nodes.some(node => node.id === id) && graph.parents.get(id) !== parent &&
    (!parent || (parent !== id && board.nodes.some(node => node.id === parent) && !graph.descendants(id).has(parent)))
}

export function reparent(board: Board, id: string, parent?: string, linkId?: string): Board {
  if (!canReparent(board, id, parent)) return board
  const old = board.connections.find(edge => edge.kind === 'hierarchy' && edge.target === id)
  const connections = board.connections.filter(edge => edge !== old)
  if (parent) connections.push(old ? { ...old, source: parent } : makeLink(parent, id, 'hierarchy', linkId))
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

export function paste(board: Board, copy: Board, at?: Point, nextId: () => string = () => crypto.randomUUID()) {
  const items = [...copy.nodes, ...copy.strokes]
  if (!items.length) return { board, ids: [] as string[], linkIds: [] as string[] }
  const ids = new Map(items.map(item => [item.id, nextId()]))
  const delta = at ? { x: at.x - Math.min(...items.map(item => item.position.x)),
    y: at.y - Math.min(...items.map(item => item.position.y)) } : { x: 30, y: 65 }
  const move = <T extends { id: string; position: Point }>(item: T): T => ({
    ...item, id: ids.get(item.id)!, position: { x: item.position.x + delta.x, y: item.position.y + delta.y },
  })
  const nodeIds = new Set(board.nodes.map(node => node.id))
  const links = copy.connections.flatMap(edge => {
    const source = ids.get(edge.source) ?? (edge.kind === 'hierarchy' && nodeIds.has(edge.source) ? edge.source : undefined)
    const target = ids.get(edge.target)
    if (!source || !target) return []
    return [{ ...edge, id: nextId(), source, target }]
  })
  const openNoteSet = new Set(copy.openNotes)
  return {
    ids: [...ids.values()],
    linkIds: links.map(link => link.id),
    board: { ...board, nodes: [...board.nodes, ...copy.nodes.map(move)], strokes: [...board.strokes, ...copy.strokes.map(move)],
      connections: [...board.connections, ...links],
      collapsed: [...board.collapsed, ...copy.collapsed.map(id => ids.get(id)!)],
      openNotes: [...board.openNotes, ...links.filter(link => copy.connections.some(edge =>
        openNoteSet.has(edge.id) && ids.get(edge.source) === link.source && ids.get(edge.target) === link.target)).map(link => link.id)] },
  }
}

function issue(
  code: CommandIssue['code'],
  path: string,
  message: string,
  entityId?: string,
): CommandIssue {
  return { code, path, ...(entityId !== undefined ? { entityId } : {}), message }
}

function uniqueIds(...ids: Array<string | undefined>): string[] {
  return [...new Set(ids.filter((id): id is string => Boolean(id)))]
}

function collectUsedIds(board: Board) {
  const used = new Set<string>()
  for (const node of board.nodes) used.add(node.id)
  for (const edge of board.connections) used.add(edge.id)
  for (const stroke of board.strokes) used.add(stroke.id)
  return used
}

function allocateUniqueId(used: Set<string>, nextId: () => string) {
  let candidate = nextId()
  while (used.has(candidate)) candidate = nextId()
  used.add(candidate)
  return candidate
}

function defaultNodePosition(board: Board, parentId?: string): Point {
  if (parentId) {
    const parent = board.nodes.find(node => node.id === parentId)!
    const childIds = new Set(
      board.connections
        .filter(edge => edge.kind === 'hierarchy' && edge.source === parentId)
        .map(edge => edge.target),
    )
    let maxY = parent.position.y
    for (const node of board.nodes) {
      if (childIds.has(node.id)) maxY = Math.max(maxY, node.position.y)
    }
    return {
      x: parent.position.x + 260,
      y: maxY + (childIds.size ? 75 : 0),
    }
  }
  if (!board.nodes.length && !board.strokes.length) return { x: 85, y: 120 }
  let minX = Infinity
  let maxY = -Infinity
  for (const node of board.nodes) {
    minX = Math.min(minX, node.position.x)
    maxY = Math.max(maxY, node.position.y + 48)
  }
  for (const stroke of board.strokes) {
    minX = Math.min(minX, stroke.position.x)
    maxY = Math.max(maxY, stroke.position.y + stroke.height)
  }
  return { x: Number.isFinite(minX) ? minX : 85, y: Number.isFinite(maxY) ? maxY + 80 : 120 }
}

function hasAncestor(parents: Map<string, string>, start: string, candidateAncestor: string) {
  let cur: string | undefined = start
  const seen = new Set<string>()
  while (cur !== undefined) {
    if (cur === candidateAncestor) return true
    if (seen.has(cur)) return false
    seen.add(cur)
    cur = parents.get(cur)
  }
  return false
}

function samePoint(a?: Point, b?: Point) {
  return a === b || (!!a && !!b && a.x === b.x && a.y === b.y)
}

function sameGeometry(a?: Geometry, b?: Geometry) {
  if (a === b) return true
  if (!a || !b) return false
  if (!samePoint(a.control, b.control) || !samePoint(a.label, b.label) || !samePoint(a.note, b.note)) return false
  const wa = a.waypoints ?? []
  const wb = b.waypoints ?? []
  return wa.length === wb.length && wa.every((p, i) => samePoint(p, wb[i]))
}

function commitState(
  prev: { board: Board; metadata: DocumentMetadata },
  nextBoard: Board,
  nextMetadata: DocumentMetadata | undefined,
  context: CommandExecutionContext,
  affectedIds: string[],
  createdIds: string[] = [],
): CommandResult {
  if (nextBoard === prev.board && (!nextMetadata || nextMetadata === prev.metadata)) {
    return { ok: true, nextState: prev, affectedIds: [], createdIds: [] }
  }
  const metadata = nextMetadata ?? { ...prev.metadata, updatedAt: context.now() }
  return {
    ok: true,
    nextState: { board: nextBoard, metadata },
    affectedIds,
    createdIds,
  }
}

export function executeCommand(
  state: { board: Board; metadata: DocumentMetadata },
  rawCommand: DocumentCommand,
  context: CommandExecutionContext = defaultCommandContext,
): CommandResult {
  const parsed = documentCommandSchema.safeParse(rawCommand)
  if (!parsed.success) {
    return {
      ok: false,
      issues: mapZodIssues(parsed.error.issues),
    }
  }
  const command = parsed.data
  const { board, metadata } = state

  switch (command.type) {
    case 'createNode': {
      const used = collectUsedIds(board)
      if (command.id && used.has(command.id)) {
        return { ok: false, issues: [issue('duplicate_id', 'id', `Duplicate ID "${command.id}"`, command.id)] }
      }
      const owner = command.parent ? board.nodes.find(node => node.id === command.parent) : undefined
      if (command.parent && !owner) {
        return { ok: false, issues: [issue('unknown_parent', 'parent', `Parent node "${command.parent}" does not exist`, command.parent)] }
      }
      if (command.sibling && !board.nodes.some(node => node.id === command.sibling!.id)) {
        return { ok: false, issues: [issue('missing_entity', 'sibling.id', `Sibling node "${command.sibling.id}" does not exist`, command.sibling.id)] }
      }
      const id = command.id ?? allocateUniqueId(used, context.nextId)
      used.add(id)
      const position = command.position ?? defaultNodePosition(board, command.parent)
      const connections = [...board.connections]
      const createdIds = [id]
      const affectedIds = [id]
      if (command.parent) {
        const linkId = allocateUniqueId(used, context.nextId)
        const link = makeLink(command.parent, id, 'hierarchy', linkId)
        const index = command.sibling
          ? connections.findIndex(edge =>
              edge.kind === 'hierarchy' && edge.source === command.parent && edge.target === command.sibling!.id)
          : -1
        connections.splice(index < 0 ? connections.length : index + (command.sibling?.before ? 0 : 1), 0, link)
        createdIds.push(linkId)
        affectedIds.push(linkId, command.parent)
      }
      const nextNode: Board['nodes'][number] = {
        id,
        position,
        title: command.title,
        tone: command.tone ?? owner?.tone ?? 'blue',
        ...(command.notes !== undefined ? { notes: command.notes } : {}),
        ...(command.color !== undefined ? { color: command.color } : owner?.color !== undefined ? { color: owner.color } : {}),
      }
      const nextBoard: Board = {
        ...board,
        nodes: [...board.nodes, nextNode],
        connections,
        collapsed: command.parent ? board.collapsed.filter(item => item !== command.parent) : board.collapsed,
      }
      return commitState(state, nextBoard, undefined, context, affectedIds, createdIds)
    }

    case 'updateNode': {
      const index = board.nodes.findIndex(node => node.id === command.id)
      if (index < 0) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Node "${command.id}" does not exist`, command.id)] }
      }
      const existing = board.nodes[index]
      const { title, notes, tone, color } = command.changes
      const nextTitle = title ?? existing.title
      const nextTone = tone ?? existing.tone
      const nextNotes = notes === null ? undefined : notes !== undefined ? notes : existing.notes
      const nextColor = color === null ? undefined : color !== undefined ? color : existing.color
      if (nextTitle === existing.title && nextTone === existing.tone &&
          nextNotes === existing.notes && nextColor === existing.color) {
        return commitState(state, board, undefined, context, [])
      }
      const nextNode: Board['nodes'][number] = {
        id: existing.id,
        position: existing.position,
        title: nextTitle,
        tone: nextTone,
        ...(nextNotes !== undefined ? { notes: nextNotes } : {}),
        ...(nextColor !== undefined ? { color: nextColor } : {}),
      }
      const nodes = [...board.nodes]
      nodes[index] = nextNode
      return commitState(state, { ...board, nodes }, undefined, context, [existing.id])
    }

    case 'moveNodes': {
      const moveMap = new Map<string, Point>()
      for (const move of command.moves) moveMap.set(move.id, move.position)
      const nodeSet = new Set(board.nodes.map(node => node.id))
      const missing = [...moveMap.keys()].find(id => !nodeSet.has(id))
      if (missing) {
        return { ok: false, issues: [issue('missing_entity', 'moves', `Node "${missing}" does not exist`, missing)] }
      }
      const movedIds: string[] = []
      const nodes = board.nodes.map(node => {
        const next = moveMap.get(node.id)
        if (!next || (next.x === node.position.x && next.y === node.position.y)) return node
        movedIds.push(node.id)
        return { ...node, position: next }
      })
      if (!movedIds.length) return commitState(state, board, undefined, context, [])
      return commitState(state, { ...board, nodes }, undefined, context, movedIds)
    }

    case 'deleteNodes': {
      const nodeSet = new Set(board.nodes.map(node => node.id))
      const missing = command.ids.find(id => !nodeSet.has(id))
      if (missing) {
        return { ok: false, issues: [issue('missing_entity', 'ids', `Node "${missing}" does not exist`, missing)] }
      }
      const graph = hierarchy(board)
      const deletedNodes = new Set(command.ids)
      if (command.mode === 'subtree') {
        for (const id of command.ids) {
          for (const desc of graph.descendants(id)) deletedNodes.add(desc)
        }
      }
      const affected = new Set<string>(deletedNodes)
      for (const edge of board.connections) {
        if (deletedNodes.has(edge.source) || deletedNodes.has(edge.target)) affected.add(edge.id)
      }
      const nextBoard = remove(board, command.ids, command.mode)
      return commitState(state, nextBoard, undefined, context, [...affected])
    }

    case 'reparentNode': {
      const nodeSet = new Set(board.nodes.map(node => node.id))
      if (!nodeSet.has(command.id)) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Node "${command.id}" does not exist`, command.id)] }
      }
      if (command.parent !== null) {
        if (!nodeSet.has(command.parent)) {
          return { ok: false, issues: [issue('unknown_parent', 'parent', `Parent node "${command.parent}" does not exist`, command.parent)] }
        }
        if (command.parent === command.id) {
          return { ok: false, issues: [issue('hierarchy_cycle', 'parent', `Node "${command.id}" cannot be its own parent`, command.id)] }
        }
      }
      const graph = hierarchy(board)
      const currentParent = graph.parents.get(command.id) ?? null
      if (currentParent === command.parent) {
        return commitState(state, board, undefined, context, [])
      }
      if (command.parent !== null && graph.descendants(command.id).has(command.parent)) {
        return {
          ok: false,
          issues: [issue('hierarchy_cycle', 'parent', `Cannot reparent "${command.id}" under its descendant "${command.parent}"`, command.id)],
        }
      }
      const used = collectUsedIds(board)
      if (command.linkId && used.has(command.linkId)) {
        return { ok: false, issues: [issue('duplicate_id', 'linkId', `Duplicate ID "${command.linkId}"`, command.linkId)] }
      }
      const old = board.connections.find(edge => edge.kind === 'hierarchy' && edge.target === command.id)
      const linkId = command.parent !== null ? (old?.id ?? command.linkId ?? allocateUniqueId(used, context.nextId)) : undefined
      const nextBoard = reparent(board, command.id, command.parent ?? undefined, linkId)
      const createdIds = !old && linkId ? [linkId] : []
      return commitState(
        state,
        nextBoard,
        undefined,
        context,
        uniqueIds(command.id, linkId, old?.id, old?.source, command.parent ?? undefined),
        createdIds,
      )
    }

    case 'reorderChild': {
      const nodeSet = new Set(board.nodes.map(node => node.id))
      if (!nodeSet.has(command.id)) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Node "${command.id}" does not exist`, command.id)] }
      }
      const hierarchyEdge = board.connections.find(edge => edge.kind === 'hierarchy' && edge.target === command.id)
      const nextBoard = reorderSibling(board, command.id, command.direction)
      if (nextBoard === board) return commitState(state, board, undefined, context, [])
      return commitState(state, nextBoard, undefined, context, uniqueIds(command.id, hierarchyEdge?.id, hierarchyEdge?.source))
    }

    case 'createConnection': {
      const used = collectUsedIds(board)
      if (command.id && used.has(command.id)) {
        return { ok: false, issues: [issue('duplicate_id', 'id', `Duplicate ID "${command.id}"`, command.id)] }
      }
      const nodeSet = new Set(board.nodes.map(node => node.id))
      if (!nodeSet.has(command.source)) {
        return { ok: false, issues: [issue('missing_endpoint', 'source', `Source node "${command.source}" does not exist`, command.source)] }
      }
      if (!nodeSet.has(command.target)) {
        return { ok: false, issues: [issue('missing_endpoint', 'target', `Target node "${command.target}" does not exist`, command.target)] }
      }
      if (command.kind === 'hierarchy') {
        if (command.source === command.target) {
          return { ok: false, issues: [issue('hierarchy_cycle', 'target', `Hierarchy connection cannot self-loop on "${command.source}"`, command.source)] }
        }
        const graph = hierarchy(board)
        if (graph.parents.has(command.target)) {
          return { ok: false, issues: [issue('multiple_parents', 'target', `Node "${command.target}" already has a structural parent`, command.target)] }
        }
        if (hasAncestor(graph.parents, command.source, command.target)) {
          return { ok: false, issues: [issue('hierarchy_cycle', 'target', `Hierarchy link "${command.source}" -> "${command.target}" would create a cycle`, command.target)] }
        }
      }
      const id = command.id ?? allocateUniqueId(used, context.nextId)
      const link: Link = {
        id,
        source: command.source,
        target: command.target,
        kind: command.kind,
        title: command.title ?? (command.kind === 'relation' ? 'Relationship' : ''),
        notes: command.notes ?? '',
        category: command.category ?? '',
        style: { ...defaultStyle, ...command.style },
        ...(command.geometry !== undefined ? { geometry: command.geometry } : {}),
      }
      return commitState(state, { ...board, connections: [...board.connections, link] }, undefined, context, [id, command.source, command.target], [id])
    }

    case 'updateConnection': {
      const index = board.connections.findIndex(edge => edge.id === command.id)
      if (index < 0) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Connection "${command.id}" does not exist`, command.id)] }
      }
      const existing = board.connections[index]
      const { title, notes, category, style } = command.changes
      const nextTitle = title ?? existing.title
      const nextNotes = notes === null ? '' : notes !== undefined ? notes : existing.notes
      const nextCategory = category ?? existing.category
      const nextStyle = style ? { ...existing.style, ...style } : existing.style
      const styleSame =
        nextStyle.pattern === existing.style.pattern &&
        nextStyle.routing === existing.style.routing &&
        nextStyle.color === existing.style.color &&
        nextStyle.width === existing.style.width &&
        nextStyle.arrows === existing.style.arrows
      if (nextTitle === existing.title && nextNotes === existing.notes && nextCategory === existing.category && styleSame) {
        return commitState(state, board, undefined, context, [])
      }
      const connections = [...board.connections]
      connections[index] = {
        ...existing,
        title: nextTitle,
        notes: nextNotes,
        category: nextCategory,
        style: nextStyle,
      }
      return commitState(
        state,
        { ...board, connections },
        undefined,
        context,
        uniqueIds(existing.id, existing.source, existing.target),
      )
    }

    case 'reconnectConnection': {
      const index = board.connections.findIndex(edge => edge.id === command.id)
      if (index < 0) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Connection "${command.id}" does not exist`, command.id)] }
      }
      const existing = board.connections[index]
      const nextSource = command.source ?? existing.source
      const nextTarget = command.target ?? existing.target
      const nodeSet = new Set(board.nodes.map(node => node.id))
      if (!nodeSet.has(nextSource)) {
        return { ok: false, issues: [issue('missing_endpoint', 'source', `Source node "${nextSource}" does not exist`, nextSource)] }
      }
      if (!nodeSet.has(nextTarget)) {
        return { ok: false, issues: [issue('missing_endpoint', 'target', `Target node "${nextTarget}" does not exist`, nextTarget)] }
      }
      if (nextSource === existing.source && nextTarget === existing.target) {
        return commitState(state, board, undefined, context, [])
      }
      if (existing.kind === 'hierarchy') {
        if (nextSource === nextTarget) {
          return { ok: false, issues: [issue('hierarchy_cycle', 'target', `Hierarchy connection cannot self-loop on "${nextSource}"`, existing.id)] }
        }
        const remainingHierarchy = board.connections.filter(edge => edge.kind === 'hierarchy' && edge.id !== existing.id)
        if (remainingHierarchy.some(edge => edge.target === nextTarget)) {
          return { ok: false, issues: [issue('multiple_parents', 'target', `Node "${nextTarget}" already has a structural parent`, nextTarget)] }
        }
        const parents = new Map(remainingHierarchy.map(edge => [edge.target, edge.source]))
        if (hasAncestor(parents, nextSource, nextTarget)) {
          return { ok: false, issues: [issue('hierarchy_cycle', 'target', `Reconnecting "${existing.id}" would create a hierarchy cycle`, existing.id)] }
        }
      }
      const connections = [...board.connections]
      connections[index] = { ...existing, source: nextSource, target: nextTarget }
      return commitState(
        state,
        { ...board, connections },
        undefined,
        context,
        uniqueIds(existing.id, existing.source, existing.target, nextSource, nextTarget),
      )
    }

    case 'reverseConnection': {
      const index = board.connections.findIndex(edge => edge.id === command.id)
      if (index < 0) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Connection "${command.id}" does not exist`, command.id)] }
      }
      const existing = board.connections[index]
      if (existing.source === existing.target && !existing.geometry?.waypoints?.length) {
        return commitState(state, board, undefined, context, [])
      }
      if (existing.kind === 'hierarchy') {
        const remainingHierarchy = board.connections.filter(edge => edge.kind === 'hierarchy' && edge.id !== existing.id)
        if (remainingHierarchy.some(edge => edge.target === existing.source)) {
          return { ok: false, issues: [issue('multiple_parents', 'id', `Reversing "${existing.id}" would give "${existing.source}" multiple parents`, existing.source)] }
        }
      }
      const connections = [...board.connections]
      connections[index] = {
        ...existing,
        source: existing.target,
        target: existing.source,
        ...(existing.geometry ? {
          geometry: {
            ...existing.geometry,
            ...(existing.geometry.waypoints ? { waypoints: existing.geometry.waypoints.slice().reverse() } : {}),
          },
        } : {}),
      }
      return commitState(
        state,
        { ...board, connections },
        undefined,
        context,
        uniqueIds(existing.id, existing.source, existing.target),
      )
    }

    case 'setConnectionGeometry': {
      const index = board.connections.findIndex(edge => edge.id === command.id)
      if (index < 0) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Connection "${command.id}" does not exist`, command.id)] }
      }
      const existing = board.connections[index]
      let nextGeometry: Geometry | undefined
      if (command.geometry !== null) {
        const base = existing.geometry ?? {}
        const control = command.geometry.control === null ? undefined : command.geometry.control ?? base.control
        const waypoints = command.geometry.waypoints === null ? undefined : command.geometry.waypoints ?? base.waypoints
        const label = command.geometry.label === null ? undefined : command.geometry.label ?? base.label
        const note = command.geometry.note === null ? undefined : command.geometry.note ?? base.note
        const candidate: Geometry = {
          ...(control !== undefined ? { control } : {}),
          ...(waypoints !== undefined ? { waypoints } : {}),
          ...(label !== undefined ? { label } : {}),
          ...(note !== undefined ? { note } : {}),
        }
        nextGeometry = Object.keys(candidate).length ? candidate : undefined
      }
      if (sameGeometry(existing.geometry, nextGeometry)) {
        return commitState(state, board, undefined, context, [])
      }
      const connections = [...board.connections]
      connections[index] = nextGeometry === undefined
        ? (() => {
            const copy = { ...existing }
            delete copy.geometry
            return copy
          })()
        : { ...existing, geometry: nextGeometry }
      return commitState(
        state,
        { ...board, connections },
        undefined,
        context,
        uniqueIds(existing.id, existing.source, existing.target),
      )
    }

    case 'deleteConnections': {
      const idSet = new Set(command.ids)
      const existingIds = new Set(board.connections.map(edge => edge.id))
      const missing = command.ids.find(id => !existingIds.has(id))
      if (missing) {
        return { ok: false, issues: [issue('missing_entity', 'ids', `Connection "${missing}" does not exist`, missing)] }
      }
      const affected = new Set<string>(idSet)
      for (const edge of board.connections) {
        if (idSet.has(edge.id)) {
          affected.add(edge.source)
          affected.add(edge.target)
        }
      }
      const connections = board.connections.filter(edge => !idSet.has(edge.id))
      const openNotes = board.openNotes.filter(id => !idSet.has(id))
      return commitState(state, { ...board, connections, openNotes }, undefined, context, [...affected])
    }

    case 'createStroke': {
      const used = collectUsedIds(board)
      if (used.has(command.stroke.id)) {
        return { ok: false, issues: [issue('duplicate_id', 'stroke.id', `Duplicate ID "${command.stroke.id}"`, command.stroke.id)] }
      }
      return commitState(state, { ...board, strokes: [...board.strokes, command.stroke] }, undefined, context, [command.stroke.id], [command.stroke.id])
    }

    case 'moveStrokes': {
      const moveMap = new Map<string, Point>()
      for (const move of command.moves) moveMap.set(move.id, move.position)
      const strokeSet = new Set(board.strokes.map(stroke => stroke.id))
      const missing = [...moveMap.keys()].find(id => !strokeSet.has(id))
      if (missing) {
        return { ok: false, issues: [issue('missing_entity', 'moves', `Stroke "${missing}" does not exist`, missing)] }
      }
      const movedIds: string[] = []
      const strokes = board.strokes.map(stroke => {
        const next = moveMap.get(stroke.id)
        if (!next || (next.x === stroke.position.x && next.y === stroke.position.y)) return stroke
        movedIds.push(stroke.id)
        return { ...stroke, position: next }
      })
      if (!movedIds.length) return commitState(state, board, undefined, context, [])
      return commitState(state, { ...board, strokes }, undefined, context, movedIds)
    }

    case 'deleteStrokes': {
      const idSet = new Set(command.ids)
      const strokeSet = new Set(board.strokes.map(stroke => stroke.id))
      const missing = command.ids.find(id => !strokeSet.has(id))
      if (missing) {
        return { ok: false, issues: [issue('missing_entity', 'ids', `Stroke "${missing}" does not exist`, missing)] }
      }
      const strokes = board.strokes.filter(stroke => !idSet.has(stroke.id))
      return commitState(state, { ...board, strokes }, undefined, context, [...idSet])
    }

    case 'setCollapsed': {
      if (!board.nodes.some(node => node.id === command.id)) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Node "${command.id}" does not exist`, command.id)] }
      }
      const already = board.collapsed.includes(command.id)
      if (already === command.collapsed) return commitState(state, board, undefined, context, [])
      const collapsed = command.collapsed
        ? [...board.collapsed, command.id]
        : board.collapsed.filter(id => id !== command.id)
      return commitState(state, { ...board, collapsed }, undefined, context, [command.id])
    }

    case 'setNoteOpen': {
      const edge = board.connections.find(link => link.id === command.id)
      if (!edge) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Relationship "${command.id}" does not exist`, command.id)] }
      }
      if (edge.kind !== 'relation') {
        return { ok: false, issues: [issue('invalid_precondition', 'id', `Only semantic relationships support canvas note expansion`, command.id)] }
      }
      const already = board.openNotes.includes(command.id)
      if (already === command.open) return commitState(state, board, undefined, context, [])
      const openNotes = command.open
        ? [...board.openNotes, command.id]
        : board.openNotes.filter(id => id !== command.id)
      return commitState(state, { ...board, openNotes }, undefined, context, uniqueIds(command.id, edge.source, edge.target))
    }

    case 'applyLayoutPositions': {
      if (!command.positions.length) return commitState(state, board, undefined, context, [])
      const posMap = new Map<string, Point>()
      for (const entry of command.positions) posMap.set(entry.id, entry.position)
      const nodeSet = new Set(board.nodes.map(node => node.id))
      const missing = [...posMap.keys()].find(id => !nodeSet.has(id))
      if (missing) {
        return { ok: false, issues: [issue('missing_entity', 'positions', `Node "${missing}" does not exist`, missing)] }
      }
      const movedIds: string[] = []
      const nodes = board.nodes.map(node => {
        const next = posMap.get(node.id)
        if (!next || (next.x === node.position.x && next.y === node.position.y)) return node
        movedIds.push(node.id)
        return { ...node, position: next }
      })
      if (!movedIds.length) return commitState(state, board, undefined, context, [])
      return commitState(state, { ...board, nodes }, undefined, context, movedIds)
    }

    case 'pasteFragment': {
      const result = paste(board, command.fragment, command.at, context.nextId)
      if (!result.ids.length) return commitState(state, board, undefined, context, [])
      const valid = validateBoard(result.board)
      if (!valid.ok) return { ok: false, issues: valid.issues }
      const createdIds = [...result.ids, ...result.linkIds]
      return commitState(state, valid.board, undefined, context, createdIds, createdIds)
    }

    case 'renameDocument': {
      if (command.title === metadata.title) return commitState(state, board, undefined, context, [])
      const nextMetadata: DocumentMetadata = {
        ...metadata,
        title: command.title,
        updatedAt: context.now(),
      }
      return commitState(state, board, nextMetadata, context, [metadata.id])
    }

    case 'replaceDocument': {
      const valid = validateBoard(command.state.board, { prefix: 'state.board' })
      if (!valid.ok) return { ok: false, issues: valid.issues }
      const nextMetadata = { ...command.state.metadata }
      return {
        ok: true,
        nextState: { board: valid.board, metadata: nextMetadata },
        affectedIds: uniqueIds(
          nextMetadata.id,
          ...valid.board.nodes.map(n => n.id),
          ...valid.board.connections.map(e => e.id),
          ...valid.board.strokes.map(s => s.id),
        ),
        createdIds: [
          ...valid.board.nodes.map(n => n.id),
          ...valid.board.connections.map(e => e.id),
          ...valid.board.strokes.map(s => s.id),
        ],
      }
    }

    case 'appendDocument': {
      const { nodes, connections, strokes, collapsed, openNotes } = command.additions
      if (!nodes.length && !connections.length && !strokes.length) {
        return commitState(state, board, undefined, context, [])
      }
      const candidate: Board = {
        version: 2,
        nodes: [...board.nodes, ...nodes],
        connections: [...board.connections, ...connections],
        strokes: [...board.strokes, ...strokes],
        collapsed: [...board.collapsed, ...collapsed],
        openNotes: [...board.openNotes, ...openNotes],
      }
      const valid = validateBoard(candidate)
      if (!valid.ok) return { ok: false, issues: valid.issues }
      const addedIds = [
        ...nodes.map(node => node.id),
        ...connections.map(edge => edge.id),
        ...strokes.map(stroke => stroke.id),
      ]
      return commitState(state, valid.board, undefined, context, addedIds, addedIds)
    }
  }
}
