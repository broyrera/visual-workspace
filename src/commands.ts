import {
  DEFAULT_LINE_STYLE,
  MINDMAP_CARD_SIZE,
  createDefaultEntity,
  defaultHierarchySemantics,
  defaultHierarchyStyle,
  defaultRelationSemantics,
  defaultStyle,
  defaultVisualConnectorSemantics,
  getConnectionPreset,
  getEntityCapabilities,
  hierarchy,
  isConnectableEntity,
  isHierarchyParticipant,
  isResizableEntity,
  mapZodIssues,
  validateBoard,
  visualEntitySchema,
  type Board,
  type ConnectionLabel,
  type ConnectionSemantics,
  type ConnectorEndpoint,
  type DocumentMetadata,
  type Geometry,
  type LineEntity,
  type Link,
  type Point,
  type VisualEntity,
} from './domain.ts'
import {
  connectionToConnectorSnapshot,
  connectionToLine,
  isEffectiveLocked,
  lineToConnection,
  lineToConnectorSnapshot,
  rebaseConnectorGeometry,
  routeConnectorSnapshot,
} from './connector.ts'
import { clampResize, getEntityBounds, resolveEndpointPoint, type Box } from './geometry.ts'
import {
  defaultCommandContext,
  documentCommandSchema,
  type CommandExecutionContext,
  type CommandIssue,
  type CommandResult,
  type DocumentCommand,
  type EntityPatch,
} from './command-types.ts'

export function makeLink(source: string, target: string, kind: Link['kind'], id: string = crypto.randomUUID()): Link {
  return {
    id,
    source,
    target,
    kind,
    title: kind === 'relation' ? 'Relationship' : '',
    notes: '',
    category: '',
    semantics: kind === 'hierarchy' ? { ...defaultHierarchySemantics } : { ...defaultRelationSemantics },
    style: kind === 'hierarchy' ? { ...defaultHierarchyStyle } : { ...defaultStyle },
  }
}

export function insertNode(board: Board, id: string, position: Point, parent?: string, sibling?: { id: string; before: boolean }): Board {
  const owner = board.entities.find(entity => entity.id === parent)
  if (parent && (!owner || !isHierarchyParticipant(owner))) return board
  const connections = [...board.connections]
  if (parent) {
    const link = makeLink(parent, id, 'hierarchy')
    const index = sibling ? connections.findIndex(edge =>
      edge.kind === 'hierarchy' && edge.source === parent && edge.target === sibling.id) : -1
    connections.splice(index < 0 ? connections.length : index + (sibling?.before ? 0 : 1), 0, link)
  }
  const newNode = createDefaultEntity('mindmap', id, position, {
    title: 'New node',
    tone: owner && owner.kind === 'mindmap' ? owner.tone : 'blue',
    color: owner && owner.kind === 'mindmap' ? owner.color : undefined,
  })
  return {
    ...board,
    entities: [...board.entities, newNode],
    connections,
    collapsed: parent ? board.collapsed.filter(item => item !== parent) : board.collapsed,
  }
}

export function canReparent(board: Board, id: string, parent?: string) {
  const graph = hierarchy(board)
  const target = graph.entities.get(id)
  if (!target || !isHierarchyParticipant(target)) return false
  if (graph.parents.get(id) === parent) return false
  if (!parent) return true
  const parentEntity = graph.entities.get(parent)
  return !!parentEntity && isHierarchyParticipant(parentEntity) && parent !== id && !graph.descendants(id).has(parent)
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

function buildEntityBoxLookup(board: Board): Map<string, Box> {
  const map = new Map<string, Box>()
  for (const entity of board.entities) {
    if (entity.kind !== 'line') {
      map.set(entity.id, getEntityBounds(entity))
    }
  }
  return map
}

function resolveLineEndpointsWorld(
  board: Board,
  line: LineEntity,
): { start: Point; end: Point } {
  const entityMap = new Map(board.entities.map(entity => [entity.id, entity]))
  const graph = hierarchy(board)
  const routed = routeConnectorSnapshot(lineToConnectorSnapshot(line), entityMap, {
    representative: graph.representative,
  })
  return {
    start: routed.result.startPoint,
    end: routed.result.endPoint,
  }
}

export function remove(board: Board, ids: string[], mode: 'subtree' | 'keep-children'): Board {
  const deleted = new Set(ids)
  const graph = hierarchy(board)
  if (mode === 'subtree') ids.forEach(id => graph.descendants(id).forEach(child => deleted.add(child)))
  const connections = board.connections.flatMap(edge => {
    if (deleted.has(edge.id) || deleted.has(edge.target)) return []
    if (!deleted.has(edge.source)) {
      if (edge.parentId && deleted.has(edge.parentId)) {
        const copy = { ...edge }
        delete copy.parentId
        return [copy]
      }
      return [edge]
    }
    if (edge.kind !== 'hierarchy' || mode !== 'keep-children') return []
    let source = graph.parents.get(edge.source)
    while (source && deleted.has(source)) source = graph.parents.get(source)
    return source ? [{ ...edge, source }] : []
  })
  const entities = board.entities.flatMap((entity): VisualEntity[] => {
    if (deleted.has(entity.id)) return []
    let next = entity
    if (entity.parentId && deleted.has(entity.parentId)) {
      const copy = { ...next }
      delete copy.parentId
      next = copy
    }
    if (next.kind === 'line') {
      const startDeleted = next.start.kind === 'entity' && deleted.has(next.start.entityId)
      const endDeleted = next.end.kind === 'entity' && deleted.has(next.end.entityId)
      if (startDeleted || endDeleted) {
        const world = resolveLineEndpointsWorld(board, next)
        const nextStart: ConnectorEndpoint = startDeleted ? { kind: 'free', point: world.start } : next.start
        const nextEnd: ConnectorEndpoint = endDeleted ? { kind: 'free', point: world.end } : next.end
        const rebased = rebaseConnectorGeometry(board, lineToConnectorSnapshot(next), nextStart, nextEnd)
        next = {
          ...next,
          start: nextStart,
          end: nextEnd,
          ...(rebased !== undefined ? { geometry: rebased } : {}),
        }
        if (rebased === undefined && next.geometry === undefined) delete next.geometry
      }
    }
    return [next]
  })
  const retained = new Set([
    ...connections.map(edge => edge.id),
    ...entities.filter(e => e.kind === 'line').map(e => e.id),
  ])
  return {
    ...board,
    entities,
    connections,
    collapsed: board.collapsed.filter(id => !deleted.has(id)),
    openNotes: board.openNotes.filter(id => retained.has(id)),
  }
}

export function fragment(board: Board, ids: string[], subtree = false, keepParent = false): Board {
  const chosen = new Set(ids)
  const graph = hierarchy(board)
  if (subtree) ids.forEach(id => graph.descendants(id).forEach(child => chosen.add(child)))
  const keptConnections = board.connections.filter(edge => chosen.has(edge.target) &&
    (chosen.has(edge.source) || (keepParent && edge.kind === 'hierarchy')))
  const keptConnIds = new Set(keptConnections.map(edge => edge.id))
  return {
    ...board,
    entities: board.entities.filter(entity => chosen.has(entity.id)).map(entity => {
      if (entity.parentId && !chosen.has(entity.parentId)) {
        const copy = { ...entity }
        delete copy.parentId
        return copy
      }
      return entity
    }),
    connections: keptConnections.map(edge => {
      if (edge.parentId && !chosen.has(edge.parentId)) {
        const copy = { ...edge }
        delete copy.parentId
        return copy
      }
      return edge
    }),
    collapsed: board.collapsed.filter(id => chosen.has(id)),
    openNotes: board.openNotes.filter(id => keptConnIds.has(id) || chosen.has(id)),
  }
}

function translateEndpoint(
  endpoint: ConnectorEndpoint,
  delta: Point,
  ids: Map<string, string>,
  boxes: ReadonlyMap<string, Box>,
): ConnectorEndpoint {
  if (endpoint.kind === 'free') {
    return { kind: 'free', point: { x: endpoint.point.x + delta.x, y: endpoint.point.y + delta.y } }
  }
  const mappedId = ids.get(endpoint.entityId)
  if (mappedId) {
    return { ...endpoint, entityId: mappedId }
  }
  const world = resolveEndpointPoint(endpoint, id => boxes.get(id))
  return { kind: 'free', point: { x: world.x + delta.x, y: world.y + delta.y } }
}

function translateEntity(
  entity: VisualEntity,
  id: string,
  delta: Point,
  ids: Map<string, string>,
  boxes: ReadonlyMap<string, Box>,
): VisualEntity {
  const nextParent = entity.parentId ? ids.get(entity.parentId) : undefined
  if (entity.kind === 'line') {
    const base: LineEntity = {
      ...entity,
      id,
      start: translateEndpoint(entity.start, delta, ids, boxes),
      end: translateEndpoint(entity.end, delta, ids, boxes),
    }
    if (nextParent) base.parentId = nextParent
    else delete base.parentId
    return base
  }
  const next: VisualEntity = {
    ...entity,
    id,
    position: { x: entity.position.x + delta.x, y: entity.position.y + delta.y },
  }
  if (nextParent) next.parentId = nextParent
  else delete next.parentId
  return next
}

export function paste(board: Board, copy: Board, at?: Point, nextId: () => string = () => crypto.randomUUID(), offset?: Point) {
  if (!copy.entities.length) return { board, ids: [] as string[], linkIds: [] as string[] }
  const ids = new Map(copy.entities.map(entity => [entity.id, nextId()]))
  const copyBoxes = buildEntityBoxLookup(copy)
  const boundsList = copy.entities.map(entity => getEntityBounds(entity, undefined, id => copyBoxes.get(id)))
  const delta = offset ?? (at
    ? {
        x: at.x - Math.min(...boundsList.map(box => box.x)),
        y: at.y - Math.min(...boundsList.map(box => box.y)),
      }
    : { x: 30, y: 65 })
  const hierarchyIds = new Set(board.entities.filter(isHierarchyParticipant).map(entity => entity.id))
  const links = copy.connections.flatMap(edge => {
    const source = ids.get(edge.source) ?? (edge.kind === 'hierarchy' && hierarchyIds.has(edge.source) ? edge.source : undefined)
    const target = ids.get(edge.target)
    if (!source || !target) return []
    const nextParent = edge.parentId ? ids.get(edge.parentId) : undefined
    const cloned: Link = { ...edge, id: nextId(), source, target }
    if (nextParent) cloned.parentId = nextParent
    else delete cloned.parentId
    return [cloned]
  })
  const openNoteSet = new Set(copy.openNotes)
  const lineOpenNotes = copy.entities
    .filter(entity => entity.kind === 'line' && openNoteSet.has(entity.id))
    .map(entity => ids.get(entity.id)!)
  return {
    ids: [...ids.values()],
    linkIds: links.map(link => link.id),
    board: {
      ...board,
      entities: [...board.entities, ...copy.entities.map(entity => translateEntity(entity, ids.get(entity.id)!, delta, ids, copyBoxes))],
      connections: [...board.connections, ...links],
      collapsed: [...board.collapsed, ...copy.collapsed.map(id => ids.get(id)!).filter(Boolean)],
      openNotes: [
        ...board.openNotes,
        ...lineOpenNotes,
        ...links.filter(link => copy.connections.some(edge =>
          openNoteSet.has(edge.id) && ids.get(edge.source) === link.source && ids.get(edge.target) === link.target))
          .map(link => link.id),
      ],
    },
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
  for (const entity of board.entities) used.add(entity.id)
  for (const edge of board.connections) used.add(edge.id)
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
    const parent = board.entities.find(entity => entity.id === parentId)!
    const childIds = new Set(
      board.connections
        .filter(edge => edge.kind === 'hierarchy' && edge.source === parentId)
        .map(edge => edge.target),
    )
    let maxY = parent.kind === 'line' ? 120 : parent.position.y
    for (const entity of board.entities) {
      if (childIds.has(entity.id) && entity.kind !== 'line') maxY = Math.max(maxY, entity.position.y)
    }
    const baseX = parent.kind === 'line' ? 85 : parent.position.x
    return {
      x: baseX + 260,
      y: maxY + (childIds.size ? 75 : 0),
    }
  }
  if (!board.entities.length) return { x: 85, y: 120 }
  const boxes = buildEntityBoxLookup(board)
  let minX = Infinity
  let maxY = -Infinity
  for (const entity of board.entities) {
    const box = getEntityBounds(entity, entity.kind === 'mindmap' ? MINDMAP_CARD_SIZE : undefined, id => boxes.get(id))
    minX = Math.min(minX, box.x)
    maxY = Math.max(maxY, box.y + box.height)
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

function sameJson(a: unknown, b: unknown) {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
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

function applyEntityPatch(existing: VisualEntity, changes: EntityPatch): VisualEntity {
  const meta = {
    ...(existing.parentId !== undefined ? { parentId: existing.parentId } : {}),
    ...(existing.locked !== undefined ? { locked: existing.locked } : {}),
    ...(existing.hidden !== undefined ? { hidden: existing.hidden } : {}),
  }
  switch (changes.kind) {
    case 'mindmap': {
      if (existing.kind !== 'mindmap') return existing
      const nextNotes = changes.notes === null ? undefined : changes.notes !== undefined ? changes.notes : existing.notes
      const nextColor = changes.color === null ? undefined : changes.color !== undefined ? changes.color : existing.color
      return {
        id: existing.id,
        kind: 'mindmap',
        position: existing.position,
        title: changes.title ?? existing.title,
        tone: changes.tone ?? existing.tone,
        ...(nextNotes !== undefined ? { notes: nextNotes } : {}),
        ...(nextColor !== undefined ? { color: nextColor } : {}),
        ...meta,
      }
    }
    case 'shape': {
      if (existing.kind !== 'shape') return existing
      const nextText = changes.text === null ? undefined : changes.text !== undefined ? changes.text : existing.text
      const nextNotes = changes.notes === null ? undefined : changes.notes !== undefined ? changes.notes : existing.notes
      const nextStyle = changes.style ? { ...existing.style, ...changes.style } : existing.style
      return {
        id: existing.id,
        kind: 'shape',
        shape: changes.shape ?? existing.shape,
        position: existing.position,
        size: existing.size,
        ...(nextText !== undefined ? { text: nextText } : {}),
        ...(nextNotes !== undefined ? { notes: nextNotes } : {}),
        style: nextStyle,
        ...meta,
      }
    }
    case 'text': {
      if (existing.kind !== 'text') return existing
      const nextStyle = changes.style ? { ...existing.style, ...changes.style } : existing.style
      return {
        ...existing,
        content: changes.content ?? existing.content,
        style: nextStyle,
        ...meta,
      }
    }
    case 'sticky': {
      if (existing.kind !== 'sticky') return existing
      const nextNotes = changes.notes === null ? undefined : changes.notes !== undefined ? changes.notes : existing.notes
      const nextStyle = changes.style ? { ...existing.style, ...changes.style } : existing.style
      return {
        id: existing.id,
        kind: 'sticky',
        position: existing.position,
        size: existing.size,
        content: changes.content ?? existing.content,
        ...(nextNotes !== undefined ? { notes: nextNotes } : {}),
        style: nextStyle,
        ...meta,
      }
    }
    case 'line': {
      if (existing.kind !== 'line') return existing
      const nextLabel = changes.label === null ? undefined : changes.label !== undefined ? changes.label : existing.label
      const nextNotes = changes.notes === null ? undefined : changes.notes !== undefined ? changes.notes : existing.notes
      const nextCategory = changes.category === null ? undefined : changes.category !== undefined ? changes.category : existing.category
      const nextStyle = changes.style ? { ...existing.style, ...changes.style } : existing.style
      let nextSemantics = existing.semantics
      if (changes.semantics === null) nextSemantics = undefined
      else if (changes.semantics !== undefined) {
        const base = existing.semantics ?? { ...defaultVisualConnectorSemantics }
        const nextType = changes.semantics.type === null ? undefined : changes.semantics.type !== undefined ? changes.semantics.type : base.type
        const nextDesc = changes.semantics.description === null ? undefined : changes.semantics.description !== undefined ? changes.semantics.description : base.description
        nextSemantics = {
          ...(nextType !== undefined ? { type: nextType } : {}),
          direction: changes.semantics.direction ?? base.direction,
          ...(nextDesc !== undefined ? { description: nextDesc } : {}),
        }
      }
      const nextLabels = changes.labels === null ? undefined : changes.labels !== undefined ? (changes.labels.length ? changes.labels : undefined) : existing.labels
      let nextGeometry = existing.geometry
      if (changes.geometry === null) nextGeometry = undefined
      else if (changes.geometry !== undefined) {
        const base = existing.geometry ?? {}
        const control = changes.geometry.control === null ? undefined : changes.geometry.control ?? base.control
        const waypoints = changes.geometry.waypoints === null ? undefined : changes.geometry.waypoints ?? base.waypoints
        const label = changes.geometry.label === null ? undefined : changes.geometry.label ?? base.label
        const note = changes.geometry.note === null ? undefined : changes.geometry.note ?? base.note
        const candidate: Geometry = {
          ...(control !== undefined ? { control } : {}),
          ...(waypoints !== undefined ? { waypoints } : {}),
          ...(label !== undefined ? { label } : {}),
          ...(note !== undefined ? { note } : {}),
        }
        nextGeometry = Object.keys(candidate).length ? candidate : undefined
      }
      return {
        id: existing.id,
        kind: 'line',
        start: changes.start ?? existing.start,
        end: changes.end ?? existing.end,
        ...(nextLabel !== undefined ? { label: nextLabel } : {}),
        ...(nextNotes !== undefined ? { notes: nextNotes } : {}),
        ...(nextCategory !== undefined ? { category: nextCategory } : {}),
        ...(nextSemantics !== undefined ? { semantics: nextSemantics } : {}),
        ...(nextLabels !== undefined ? { labels: nextLabels } : {}),
        style: nextStyle,
        ...(nextGeometry !== undefined ? { geometry: nextGeometry } : {}),
        ...meta,
      }
    }
    case 'icon': {
      if (existing.kind !== 'icon') return existing
      const nextLabel = changes.label === null ? undefined : changes.label !== undefined ? changes.label : existing.label
      const nextNotes = changes.notes === null ? undefined : changes.notes !== undefined ? changes.notes : existing.notes
      return {
        id: existing.id,
        kind: 'icon',
        position: existing.position,
        size: existing.size,
        icon: changes.icon ?? existing.icon,
        color: changes.color ?? existing.color,
        ...(nextLabel !== undefined ? { label: nextLabel } : {}),
        ...(nextNotes !== undefined ? { notes: nextNotes } : {}),
        ...meta,
      }
    }
    case 'container': {
      if (existing.kind !== 'container') return existing
      const nextNotes = changes.notes === null ? undefined : changes.notes !== undefined ? changes.notes : existing.notes
      const nextStyle = changes.style ? { ...existing.style, ...changes.style } : existing.style
      return {
        id: existing.id,
        kind: 'container',
        position: existing.position,
        size: existing.size,
        title: changes.title ?? existing.title,
        ...(nextNotes !== undefined ? { notes: nextNotes } : {}),
        style: nextStyle,
        ...meta,
      }
    }
  }
}

export function executeCommand(
  state: { board: Board; metadata: DocumentMetadata },
  rawCommand: DocumentCommand,
  context: CommandExecutionContext = defaultCommandContext,
): CommandResult {
  const parsed = documentCommandSchema.safeParse(rawCommand)
  if (!parsed.success) {
    return { ok: false, issues: mapZodIssues(parsed.error.issues) }
  }
  const command = parsed.data
  const { board, metadata } = state

  switch (command.type) {
    case 'createEntity': {
      const used = collectUsedIds(board)
      if (used.has(command.entity.id)) {
        return { ok: false, issues: [issue('duplicate_id', 'entity.id', `Duplicate ID "${command.entity.id}"`, command.entity.id)] }
      }
      if (command.parent !== undefined) {
        if (!isHierarchyParticipant(command.entity)) {
          return {
            ok: false,
            issues: [issue('invalid_precondition', 'parent', `Entity kind "${command.entity.kind}" cannot participate in hierarchy`, command.entity.id)],
          }
        }
        const owner = board.entities.find(entity => entity.id === command.parent)
        if (!owner) {
          return { ok: false, issues: [issue('unknown_parent', 'parent', `Parent node "${command.parent}" does not exist`, command.parent)] }
        }
        if (!isHierarchyParticipant(owner)) {
          return { ok: false, issues: [issue('invalid_precondition', 'parent', `Entity "${command.parent}" cannot be a hierarchy parent`, command.parent)] }
        }
      }
      if (command.sibling && !board.entities.some(entity => entity.id === command.sibling!.id && isHierarchyParticipant(entity))) {
        return { ok: false, issues: [issue('missing_entity', 'sibling.id', `Sibling node "${command.sibling.id}" does not exist`, command.sibling.id)] }
      }
      const connections = [...board.connections]
      const createdIds = [command.entity.id]
      const affectedIds = [command.entity.id]
      if (command.parent) {
        used.add(command.entity.id)
        const linkId = allocateUniqueId(used, context.nextId)
        const link = makeLink(command.parent, command.entity.id, 'hierarchy', linkId)
        const index = command.sibling
          ? connections.findIndex(edge =>
              edge.kind === 'hierarchy' && edge.source === command.parent && edge.target === command.sibling!.id)
          : -1
        connections.splice(index < 0 ? connections.length : index + (command.sibling?.before ? 0 : 1), 0, link)
        createdIds.push(linkId)
        affectedIds.push(linkId, command.parent)
      }
      const nextBoard: Board = {
        ...board,
        entities: [...board.entities, command.entity],
        connections,
        collapsed: command.parent ? board.collapsed.filter(item => item !== command.parent) : board.collapsed,
      }
      return commitState(state, nextBoard, undefined, context, affectedIds, createdIds)
    }

    case 'updateEntity': {
      const index = board.entities.findIndex(entity => entity.id === command.id)
      if (index < 0) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Entity "${command.id}" does not exist`, command.id)] }
      }
      const existing = board.entities[index]
      if (existing.kind !== command.changes.kind) {
        return {
          ok: false,
          issues: [issue('invalid_command', 'changes.kind', `Entity "${command.id}" is "${existing.kind}", not "${command.changes.kind}"`, command.id)],
        }
      }
      const entityMap = new Map(board.entities.map(entity => [entity.id, entity]))
      if (isEffectiveLocked(existing.id, entityMap)) {
        return { ok: false, issues: [issue('locked', 'id', `Entity "${existing.id}" is locked`, existing.id)] }
      }
      const nextEntity = applyEntityPatch(existing, command.changes)
      const checked = visualEntitySchema.safeParse(nextEntity)
      if (!checked.success) {
        return { ok: false, issues: mapZodIssues(checked.error.issues, 'changes') }
      }
      if (checked.data.kind === 'line' && checked.data.start.kind === 'entity' && checked.data.end.kind === 'entity') {
        return {
          ok: false,
          issues: [issue('invalid_precondition', 'changes', `Connector "${existing.id}" has both endpoints attached; use setConnectorEndpoint to promote`, existing.id)],
        }
      }
      if (sameJson(existing, checked.data)) {
        return commitState(state, board, undefined, context, [])
      }
      const entities = [...board.entities]
      entities[index] = checked.data
      return commitState(state, { ...board, entities }, undefined, context, [existing.id])
    }

    case 'moveEntities': {
      const moveMap = new Map<string, { position?: Point; end?: Point; delta?: Point }>()
      for (const move of command.moves) moveMap.set(move.id, move)
      const entityMap = new Map(board.entities.map(entity => [entity.id, entity]))
      const missing = [...moveMap.keys()].find(id => !entityMap.has(id))
      if (missing) {
        return { ok: false, issues: [issue('missing_entity', 'moves', `Entity "${missing}" does not exist`, missing)] }
      }
      for (const id of moveMap.keys()) {
        if (isEffectiveLocked(id, entityMap)) {
          return { ok: false, issues: [issue('locked', 'moves', `Entity "${id}" is locked`, id)] }
        }
      }
      const boxes = buildEntityBoxLookup(board)
      const movedIds: string[] = []
      const entities = board.entities.map((entity): VisualEntity => {
        const move = moveMap.get(entity.id)
        if (!move) return entity
        if (entity.kind === 'line') {
          const baseStart = resolveEndpointPoint(entity.start, id => boxes.get(id))
          const delta = move.delta ?? (move.position
            ? { x: move.position.x - baseStart.x, y: move.position.y - baseStart.y }
            : { x: 0, y: 0 })
          const nextStart: ConnectorEndpoint = entity.start.kind === 'free'
            ? {
                kind: 'free',
                point: move.delta
                  ? { x: entity.start.point.x + delta.x, y: entity.start.point.y + delta.y }
                  : (move.position ?? { x: entity.start.point.x + delta.x, y: entity.start.point.y + delta.y }),
              }
            : entity.start
          const nextEnd: ConnectorEndpoint = entity.end.kind === 'free'
            ? {
                kind: 'free',
                point: move.end && !move.delta
                  ? move.end
                  : { x: entity.end.point.x + delta.x, y: entity.end.point.y + delta.y },
              }
            : entity.end
          if (sameJson(entity.start, nextStart) && sameJson(entity.end, nextEnd)) return entity
          movedIds.push(entity.id)
          return { ...entity, start: nextStart, end: nextEnd }
        }
        const targetPos = move.delta
          ? { x: entity.position.x + move.delta.x, y: entity.position.y + move.delta.y }
          : (move.position ?? entity.position)
        if (samePoint(entity.position, targetPos)) return entity
        movedIds.push(entity.id)
        return { ...entity, position: targetPos }
      })
      if (!movedIds.length) return commitState(state, board, undefined, context, [])
      return commitState(state, { ...board, entities }, undefined, context, movedIds)
    }

    case 'resizeEntity': {
      const index = board.entities.findIndex(entity => entity.id === command.id)
      if (index < 0) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Entity "${command.id}" does not exist`, command.id)] }
      }
      const existing = board.entities[index]
      const entityMap = new Map(board.entities.map(entity => [entity.id, entity]))
      if (isEffectiveLocked(existing.id, entityMap)) {
        return { ok: false, issues: [issue('locked', 'id', `Entity "${existing.id}" is locked`, existing.id)] }
      }
      if (!isResizableEntity(existing)) {
        return {
          ok: false,
          issues: [issue('invalid_precondition', 'id', `Entity kind "${existing.kind}" does not support resizing`, command.id)],
        }
      }
      if (existing.kind !== 'shape' && existing.kind !== 'text' && existing.kind !== 'sticky' &&
          existing.kind !== 'icon' && existing.kind !== 'container') {
        return {
          ok: false,
          issues: [issue('invalid_precondition', 'id', `Entity kind "${existing.kind}" does not support resizing`, command.id)],
        }
      }
      const clampedSize = clampResize(existing.kind, command.size, getEntityCapabilities(existing).aspectLocked)
      const nextPos = command.position ?? existing.position
      if (existing.size.width === clampedSize.width &&
          existing.size.height === clampedSize.height &&
          samePoint(existing.position, nextPos)) {
        return commitState(state, board, undefined, context, [])
      }
      const entities = [...board.entities]
      entities[index] = { ...existing, position: nextPos, size: clampedSize }
      return commitState(state, { ...board, entities }, undefined, context, [existing.id])
    }

    case 'deleteEntities': {
      const entityMap = new Map(board.entities.map(entity => [entity.id, entity]))
      const connMap = new Map(board.connections.map(edge => [edge.id, edge]))
      const missing = command.ids.find(id => !entityMap.has(id))
      if (missing) {
        return { ok: false, issues: [issue('missing_entity', 'ids', `Entity "${missing}" does not exist`, missing)] }
      }
      const graph = hierarchy(board)
      const deletedEntities = new Set(command.ids)
      if (command.mode === 'subtree') {
        for (const id of command.ids) {
          for (const desc of graph.descendants(id)) deletedEntities.add(desc)
        }
      }
      for (const id of deletedEntities) {
        if (isEffectiveLocked(id, entityMap, connMap)) {
          return { ok: false, issues: [issue('locked', 'ids', `Entity "${id}" is locked and cannot be deleted`, id)] }
        }
      }
      const affected = new Set<string>(deletedEntities)
      for (const edge of board.connections) {
        if (deletedEntities.has(edge.source) || deletedEntities.has(edge.target)) {
          if (isEffectiveLocked(edge.id, entityMap, connMap)) {
            return {
              ok: false,
              issues: [issue('locked', 'ids', `Locked connection "${edge.id}" prevents deleting attached entity`, edge.id)],
            }
          }
          affected.add(edge.id)
          if (!deletedEntities.has(edge.source)) affected.add(edge.source)
          if (!deletedEntities.has(edge.target)) affected.add(edge.target)
        }
      }
      for (const entity of board.entities) {
        if (deletedEntities.has(entity.id) || entity.kind !== 'line') continue
        const touchesDeleted =
          (entity.start.kind === 'entity' && deletedEntities.has(entity.start.entityId)) ||
          (entity.end.kind === 'entity' && deletedEntities.has(entity.end.entityId))
        if (touchesDeleted) {
          if (isEffectiveLocked(entity.id, entityMap, connMap)) {
            return {
              ok: false,
              issues: [issue('locked', 'ids', `Locked line "${entity.id}" prevents deleting attached entity`, entity.id)],
            }
          }
          affected.add(entity.id)
        }
      }
      const nextBoard = remove(board, command.ids, command.mode)
      return commitState(state, nextBoard, undefined, context, [...affected])
    }

    case 'duplicateEntities': {
      const entitySet = new Set(board.entities.map(entity => entity.id))
      const missing = command.ids.find(id => !entitySet.has(id))
      if (missing) {
        return { ok: false, issues: [issue('missing_entity', 'ids', `Entity "${missing}" does not exist`, missing)] }
      }
      const copied = fragment(board, command.ids, command.subtree, true)
      const result = paste(board, copied, undefined, context.nextId, command.offset)
      if (!result.ids.length) return commitState(state, board, undefined, context, [])
      const valid = validateBoard(result.board)
      if (!valid.ok) return { ok: false, issues: valid.issues }
      const createdIds = [...result.ids, ...result.linkIds]
      return commitState(state, valid.board, undefined, context, createdIds, createdIds)
    }

    case 'createNode': {
      const used = collectUsedIds(board)
      if (command.id && used.has(command.id)) {
        return { ok: false, issues: [issue('duplicate_id', 'id', `Duplicate ID "${command.id}"`, command.id)] }
      }
      const owner = command.parent ? board.entities.find(entity => entity.id === command.parent) : undefined
      if (command.parent && !owner) {
        return { ok: false, issues: [issue('unknown_parent', 'parent', `Parent node "${command.parent}" does not exist`, command.parent)] }
      }
      if (owner && !isHierarchyParticipant(owner)) {
        return { ok: false, issues: [issue('invalid_precondition', 'parent', `Entity "${command.parent}" cannot be a structural parent`, command.parent)] }
      }
      if (command.sibling && !board.entities.some(entity => entity.id === command.sibling!.id && isHierarchyParticipant(entity))) {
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
      const ownerTone = owner?.kind === 'mindmap' ? owner.tone : undefined
      const ownerColor = owner?.kind === 'mindmap' ? owner.color : undefined
      const nextNode: VisualEntity = {
        id,
        kind: 'mindmap',
        position,
        title: command.title,
        tone: command.tone ?? ownerTone ?? 'blue',
        ...(command.notes !== undefined ? { notes: command.notes } : {}),
        ...(command.color !== undefined ? { color: command.color } : ownerColor !== undefined ? { color: ownerColor } : {}),
      }
      const nextBoard: Board = {
        ...board,
        entities: [...board.entities, nextNode],
        connections,
        collapsed: command.parent ? board.collapsed.filter(item => item !== command.parent) : board.collapsed,
      }
      return commitState(state, nextBoard, undefined, context, affectedIds, createdIds)
    }

    case 'updateNode': {
      const index = board.entities.findIndex(entity => entity.id === command.id && entity.kind === 'mindmap')
      if (index < 0) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Node "${command.id}" does not exist`, command.id)] }
      }
      return executeCommand(
        state,
        { type: 'updateEntity', id: command.id, changes: { kind: 'mindmap', ...command.changes } },
        context,
      )
    }

    case 'moveNodes': {
      const entityMap = new Map(board.entities.map(entity => [entity.id, entity]))
      const missing = command.moves.find(m => !entityMap.has(m.id))
      if (missing) {
        return { ok: false, issues: [issue('missing_entity', 'moves', `Node "${missing.id}" does not exist`, missing.id)] }
      }
      return executeCommand(state, { type: 'moveEntities', moves: command.moves }, context)
    }

    case 'deleteNodes': {
      const entitySet = new Set(board.entities.map(entity => entity.id))
      const missing = command.ids.find(id => !entitySet.has(id))
      if (missing) {
        return { ok: false, issues: [issue('missing_entity', 'ids', `Node "${missing}" does not exist`, missing)] }
      }
      return executeCommand(state, { type: 'deleteEntities', ids: command.ids, mode: command.mode }, context)
    }

    case 'reparentNode': {
      const entityMap = new Map(board.entities.map(entity => [entity.id, entity]))
      const child = entityMap.get(command.id)
      if (!child) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Node "${command.id}" does not exist`, command.id)] }
      }
      if (!isHierarchyParticipant(child)) {
        return { ok: false, issues: [issue('invalid_precondition', 'id', `Entity "${command.id}" cannot participate in hierarchy`, command.id)] }
      }
      if (command.parent !== null) {
        const parentEntity = entityMap.get(command.parent)
        if (!parentEntity) {
          return { ok: false, issues: [issue('unknown_parent', 'parent', `Parent node "${command.parent}" does not exist`, command.parent)] }
        }
        if (!isHierarchyParticipant(parentEntity)) {
          return { ok: false, issues: [issue('invalid_precondition', 'parent', `Entity "${command.parent}" cannot be a hierarchy parent`, command.parent)] }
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
      const entity = board.entities.find(item => item.id === command.id)
      if (!entity) {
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
      const entityMap = new Map(board.entities.map(entity => [entity.id, entity]))
      const sourceEntity = entityMap.get(command.source)
      const targetEntity = entityMap.get(command.target)
      if (!sourceEntity) {
        return { ok: false, issues: [issue('missing_endpoint', 'source', `Source entity "${command.source}" does not exist`, command.source)] }
      }
      if (!isConnectableEntity(sourceEntity)) {
        return { ok: false, issues: [issue('invalid_precondition', 'source', `Entity "${command.source}" cannot be connected`, command.source)] }
      }
      if (!targetEntity) {
        return { ok: false, issues: [issue('missing_endpoint', 'target', `Target entity "${command.target}" does not exist`, command.target)] }
      }
      if (!isConnectableEntity(targetEntity)) {
        return { ok: false, issues: [issue('invalid_precondition', 'target', `Entity "${command.target}" cannot be connected`, command.target)] }
      }
      if (command.preset && !getConnectionPreset(command.preset)) {
        return { ok: false, issues: [issue('invalid_command', 'preset', `Unknown connection preset "${command.preset}"`, command.preset)] }
      }
      if (command.kind === 'hierarchy') {
        if (!isHierarchyParticipant(sourceEntity) || !isHierarchyParticipant(targetEntity)) {
          return { ok: false, issues: [issue('invalid_precondition', 'kind', 'Hierarchy connections only support mindmap nodes', command.target)] }
        }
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
      if (command.labels?.length) {
        const seen = new Set<string>()
        for (const label of command.labels) {
          if (seen.has(label.id)) {
            return { ok: false, issues: [issue('duplicate_id', 'labels', `Duplicate label ID "${label.id}"`, label.id)] }
          }
          seen.add(label.id)
        }
      }
      const preset = command.preset ? getConnectionPreset(command.preset) : undefined
      const id = command.id ?? allocateUniqueId(used, context.nextId)
      const baseStyle = command.kind === 'hierarchy' ? defaultHierarchyStyle : (preset?.style ?? defaultStyle)
      const baseSemantics: ConnectionSemantics = command.kind === 'hierarchy'
        ? { ...defaultHierarchySemantics }
        : { ...(preset?.semantics ?? defaultRelationSemantics) }
      const semantics: ConnectionSemantics = {
        ...baseSemantics,
        ...command.semantics,
        direction: command.semantics?.direction ?? baseSemantics.direction,
      }
      const link: Link = {
        id,
        source: command.source,
        target: command.target,
        ...(command.sourceAnchor !== undefined ? { sourceAnchor: command.sourceAnchor } : {}),
        ...(command.targetAnchor !== undefined ? { targetAnchor: command.targetAnchor } : {}),
        kind: command.kind,
        title: command.title ?? (command.kind === 'relation' ? (preset?.name ?? 'Relationship') : ''),
        notes: command.notes ?? '',
        category: command.category ?? '',
        semantics,
        style: { ...baseStyle, ...command.style },
        ...(command.labels?.length ? { labels: command.labels } : {}),
        ...(command.geometry !== undefined ? { geometry: command.geometry } : {}),
        ...(command.parentId !== undefined ? { parentId: command.parentId } : {}),
        ...(command.locked !== undefined ? { locked: command.locked } : {}),
        ...(command.hidden !== undefined ? { hidden: command.hidden } : {}),
      }
      return commitState(state, { ...board, connections: [...board.connections, link] }, undefined, context, [id, command.source, command.target], [id])
    }

    case 'createConnector': {
      const used = collectUsedIds(board)
      if (command.id && used.has(command.id)) {
        return { ok: false, issues: [issue('duplicate_id', 'id', `Duplicate ID "${command.id}"`, command.id)] }
      }
      const entityMap = new Map(board.entities.map(entity => [entity.id, entity]))
      const checkEndpoint = (endpoint: ConnectorEndpoint, path: 'start' | 'end') => {
        if (endpoint.kind !== 'entity') return null
        const target = entityMap.get(endpoint.entityId)
        if (!target) {
          return issue('missing_endpoint', path, `Target entity "${endpoint.entityId}" does not exist`, endpoint.entityId)
        }
        if (!isConnectableEntity(target)) {
          return issue('invalid_precondition', path, `Entity "${endpoint.entityId}" cannot be connected`, endpoint.entityId)
        }
        return null
      }
      const startIssue = checkEndpoint(command.start, 'start')
      if (startIssue) return { ok: false, issues: [startIssue] }
      const endIssue = checkEndpoint(command.end, 'end')
      if (endIssue) return { ok: false, issues: [endIssue] }
      if (command.preset && !getConnectionPreset(command.preset)) {
        return { ok: false, issues: [issue('invalid_command', 'preset', `Unknown connection preset "${command.preset}"`, command.preset)] }
      }
      if (command.parentId !== undefined) {
        const parent = entityMap.get(command.parentId)
        if (!parent || parent.kind !== 'container') {
          return { ok: false, issues: [issue('unknown_parent', 'parentId', `Invalid composition parent "${command.parentId}"`, command.parentId)] }
        }
      }
      if (command.labels?.length) {
        const seen = new Set<string>()
        for (const label of command.labels) {
          if (seen.has(label.id)) {
            return { ok: false, issues: [issue('duplicate_id', 'labels', `Duplicate label ID "${label.id}"`, label.id)] }
          }
          seen.add(label.id)
        }
      }
      const preset = command.preset ? getConnectionPreset(command.preset) : undefined
      const id = command.id ?? allocateUniqueId(used, context.nextId)
      const baseStyle = preset?.style ?? DEFAULT_LINE_STYLE
      const style = { ...baseStyle, ...command.style }
      const baseSemantics: ConnectionSemantics = preset?.semantics ?? { ...defaultVisualConnectorSemantics }
      const semantics: ConnectionSemantics = {
        ...baseSemantics,
        ...command.semantics,
        direction: command.semantics?.direction ?? baseSemantics.direction,
      }
      if (command.start.kind === 'entity' && command.end.kind === 'entity') {
        const link: Link = {
          id,
          source: command.start.entityId,
          target: command.end.entityId,
          ...(command.start.anchor !== undefined ? { sourceAnchor: command.start.anchor } : {}),
          ...(command.end.anchor !== undefined ? { targetAnchor: command.end.anchor } : {}),
          kind: 'relation',
          title: command.title ?? '',
          notes: command.notes ?? '',
          category: command.category ?? '',
          semantics,
          style,
          ...(command.labels?.length ? { labels: command.labels } : {}),
          ...(command.geometry !== undefined ? { geometry: command.geometry } : {}),
          ...(command.parentId !== undefined ? { parentId: command.parentId } : {}),
          ...(command.locked !== undefined ? { locked: command.locked } : {}),
          ...(command.hidden !== undefined ? { hidden: command.hidden } : {}),
        }
        return commitState(
          state,
          { ...board, connections: [...board.connections, link] },
          undefined,
          context,
          uniqueIds(id, link.source, link.target),
          [id],
        )
      }
      const line: LineEntity = {
        id,
        kind: 'line',
        start: command.start,
        end: command.end,
        ...(command.title ? { label: command.title } : {}),
        ...(command.notes ? { notes: command.notes } : {}),
        ...(command.category ? { category: command.category } : {}),
        ...(command.semantics || preset ? { semantics } : {}),
        ...(command.labels?.length ? { labels: command.labels } : {}),
        style,
        ...(command.geometry !== undefined ? { geometry: command.geometry } : {}),
        ...(command.parentId !== undefined ? { parentId: command.parentId } : {}),
        ...(command.locked !== undefined ? { locked: command.locked } : {}),
        ...(command.hidden !== undefined ? { hidden: command.hidden } : {}),
      }
      return commitState(
        state,
        { ...board, entities: [...board.entities, line] },
        undefined,
        context,
        uniqueIds(
          id,
          command.start.kind === 'entity' ? command.start.entityId : undefined,
          command.end.kind === 'entity' ? command.end.entityId : undefined,
        ),
        [id],
      )
    }

    case 'updateConnection': {
      const index = board.connections.findIndex(edge => edge.id === command.id)
      if (index < 0) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Connection "${command.id}" does not exist`, command.id)] }
      }
      const existing = board.connections[index]
      const entityMap = new Map(board.entities.map(entity => [entity.id, entity]))
      const connMap = new Map(board.connections.map(edge => [edge.id, edge]))
      if (isEffectiveLocked(existing.id, entityMap, connMap)) {
        return { ok: false, issues: [issue('locked', 'id', `Connection "${existing.id}" is locked`, existing.id)] }
      }
      const { title, notes, category, semantics, style, labels } = command.changes
      const nextTitle = title ?? existing.title
      const nextNotes = notes === null ? '' : notes !== undefined ? notes : existing.notes
      const nextCategory = category ?? existing.category
      const nextStyle = style ? { ...existing.style, ...style } : existing.style

      let nextSemantics = existing.semantics
      if (semantics) {
        const nextType = semantics.type === null ? undefined : semantics.type !== undefined ? semantics.type : existing.semantics.type
        const nextDesc = semantics.description === null ? undefined : semantics.description !== undefined ? semantics.description : existing.semantics.description
        nextSemantics = {
          ...(nextType !== undefined ? { type: nextType } : {}),
          direction: semantics.direction ?? existing.semantics.direction,
          ...(nextDesc !== undefined ? { description: nextDesc } : {}),
        }
      }

      let nextLabels: ConnectionLabel[] | undefined = existing.labels
      if (labels === null) nextLabels = undefined
      else if (labels !== undefined) {
        const seen = new Set<string>()
        for (const label of labels) {
          if (seen.has(label.id)) {
            return { ok: false, issues: [issue('duplicate_id', 'changes.labels', `Duplicate label ID "${label.id}"`, label.id)] }
          }
          seen.add(label.id)
        }
        nextLabels = labels.length ? labels : undefined
      }

      if (
        nextTitle === existing.title &&
        nextNotes === existing.notes &&
        nextCategory === existing.category &&
        sameJson(nextSemantics, existing.semantics) &&
        sameJson(nextStyle, existing.style) &&
        sameJson(nextLabels, existing.labels)
      ) {
        return commitState(state, board, undefined, context, [])
      }
      const connections = [...board.connections]
      connections[index] = {
        ...existing,
        title: nextTitle,
        notes: nextNotes,
        category: nextCategory,
        semantics: nextSemantics,
        style: nextStyle,
        ...(nextLabels !== undefined ? { labels: nextLabels } : {}),
      }
      if (nextLabels === undefined) delete connections[index].labels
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
      const entityMap = new Map(board.entities.map(entity => [entity.id, entity]))
      const connMap = new Map(board.connections.map(edge => [edge.id, edge]))
      if (isEffectiveLocked(existing.id, entityMap, connMap)) {
        return { ok: false, issues: [issue('locked', 'id', `Connection "${existing.id}" is locked`, existing.id)] }
      }
      const nextSource = command.source ?? existing.source
      const nextTarget = command.target ?? existing.target
      const nextSourceAnchor = command.sourceAnchor === null ? undefined : (command.sourceAnchor !== undefined ? command.sourceAnchor : existing.sourceAnchor)
      const nextTargetAnchor = command.targetAnchor === null ? undefined : (command.targetAnchor !== undefined ? command.targetAnchor : existing.targetAnchor)
      const srcEntity = entityMap.get(nextSource)
      const dstEntity = entityMap.get(nextTarget)
      if (!srcEntity) {
        return { ok: false, issues: [issue('missing_endpoint', 'source', `Source entity "${nextSource}" does not exist`, nextSource)] }
      }
      if (!isConnectableEntity(srcEntity)) {
        return { ok: false, issues: [issue('invalid_precondition', 'source', `Entity "${nextSource}" cannot be connected`, nextSource)] }
      }
      if (!dstEntity) {
        return { ok: false, issues: [issue('missing_endpoint', 'target', `Target entity "${nextTarget}" does not exist`, nextTarget)] }
      }
      if (!isConnectableEntity(dstEntity)) {
        return { ok: false, issues: [issue('invalid_precondition', 'target', `Entity "${nextTarget}" cannot be connected`, nextTarget)] }
      }
      if (
        nextSource === existing.source &&
        nextTarget === existing.target &&
        sameJson(nextSourceAnchor, existing.sourceAnchor) &&
        sameJson(nextTargetAnchor, existing.targetAnchor)
      ) {
        return commitState(state, board, undefined, context, [])
      }
      if (existing.kind === 'hierarchy') {
        if (!isHierarchyParticipant(srcEntity) || !isHierarchyParticipant(dstEntity)) {
          return { ok: false, issues: [issue('invalid_precondition', 'kind', 'Hierarchy connections only support mindmap nodes', existing.id)] }
        }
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
      const nextStart: ConnectorEndpoint = {
        kind: 'entity',
        entityId: nextSource,
        ...(nextSourceAnchor !== undefined ? { anchor: nextSourceAnchor } : {}),
      }
      const nextEnd: ConnectorEndpoint = {
        kind: 'entity',
        entityId: nextTarget,
        ...(nextTargetAnchor !== undefined ? { anchor: nextTargetAnchor } : {}),
      }
      const rebasedGeometry = rebaseConnectorGeometry(
        board,
        connectionToConnectorSnapshot(existing),
        nextStart,
        nextEnd,
      )
      const connections = [...board.connections]
      const updated: Link = {
        ...existing,
        source: nextSource,
        target: nextTarget,
      }
      if (nextSourceAnchor !== undefined) updated.sourceAnchor = nextSourceAnchor
      else delete updated.sourceAnchor
      if (nextTargetAnchor !== undefined) updated.targetAnchor = nextTargetAnchor
      else delete updated.targetAnchor
      if (rebasedGeometry !== undefined) updated.geometry = rebasedGeometry
      else if (updated.geometry === undefined) delete updated.geometry
      connections[index] = updated
      return commitState(
        state,
        { ...board, connections },
        undefined,
        context,
        uniqueIds(existing.id, existing.source, existing.target, nextSource, nextTarget),
      )
    }

    case 'setConnectorEndpoint': {
      const entityMap = new Map(board.entities.map(entity => [entity.id, entity]))
      const connMap = new Map(board.connections.map(edge => [edge.id, edge]))
      const lineIndex = board.entities.findIndex((entity): entity is LineEntity => entity.kind === 'line' && entity.id === command.id)
      const connIndex = lineIndex < 0 ? board.connections.findIndex(edge => edge.id === command.id) : -1
      if (lineIndex < 0 && connIndex < 0) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Connector "${command.id}" does not exist`, command.id)] }
      }
      if (isEffectiveLocked(command.id, entityMap, connMap)) {
        return { ok: false, issues: [issue('locked', 'id', `Connector "${command.id}" is locked`, command.id)] }
      }

      if (command.endpoint.kind === 'entity') {
        const targetEntity = entityMap.get(command.endpoint.entityId)
        if (!targetEntity) {
          return {
            ok: false,
            issues: [issue('missing_endpoint', 'endpoint.entityId', `Target entity "${command.endpoint.entityId}" does not exist`, command.endpoint.entityId)],
          }
        }
        if (!isConnectableEntity(targetEntity)) {
          return {
            ok: false,
            issues: [issue('invalid_precondition', 'endpoint.entityId', `Entity "${command.endpoint.entityId}" cannot be connected`, command.endpoint.entityId)],
          }
        }
      }

      if (connIndex >= 0) {
        const existing = board.connections[connIndex]
        if (existing.kind === 'hierarchy') {
          if (command.endpoint.kind === 'free') {
            return {
              ok: false,
              issues: [issue('invalid_precondition', 'endpoint', 'Hierarchy connections cannot detach onto empty canvas', existing.id)],
            }
          }
          return executeCommand(state, {
            type: 'reconnectConnection',
            id: existing.id,
            ...(command.handle === 'start'
              ? { source: command.endpoint.entityId, sourceAnchor: command.endpoint.anchor ?? null }
              : { target: command.endpoint.entityId, targetAnchor: command.endpoint.anchor ?? null }),
          }, context)
        }

        const prevSnapshot = connectionToConnectorSnapshot(existing)
        const nextStart = command.handle === 'start' ? command.endpoint : prevSnapshot.start
        const nextEnd = command.handle === 'end' ? command.endpoint : prevSnapshot.end
        if (sameJson(prevSnapshot.start, nextStart) && sameJson(prevSnapshot.end, nextEnd)) {
          return commitState(state, board, undefined, context, [])
        }
        if (nextStart.kind === 'entity' && nextEnd.kind === 'entity') {
          return executeCommand(state, {
            type: 'reconnectConnection',
            id: existing.id,
            source: nextStart.entityId,
            target: nextEnd.entityId,
            sourceAnchor: nextStart.anchor ?? null,
            targetAnchor: nextEnd.anchor ?? null,
          }, context)
        }

        // Demote canonical relation Connection -> LineEntity
        const rebasedGeometry = rebaseConnectorGeometry(board, prevSnapshot, nextStart, nextEnd)
        const line = connectionToLine(existing, nextStart, nextEnd, rebasedGeometry)
        const connections = board.connections.filter((_, idx) => idx !== connIndex)
        const entities = [...board.entities, line]
        return commitState(
          state,
          { ...board, entities, connections },
          undefined,
          context,
          uniqueIds(
            existing.id,
            existing.source,
            existing.target,
            nextStart.kind === 'entity' ? nextStart.entityId : undefined,
            nextEnd.kind === 'entity' ? nextEnd.entityId : undefined,
          ),
        )
      }

      // Existing LineEntity
      const existingLine = board.entities[lineIndex] as LineEntity
      const prevSnapshot = lineToConnectorSnapshot(existingLine)
      const nextStart = command.handle === 'start' ? command.endpoint : existingLine.start
      const nextEnd = command.handle === 'end' ? command.endpoint : existingLine.end
      if (sameJson(existingLine.start, nextStart) && sameJson(existingLine.end, nextEnd)) {
        return commitState(state, board, undefined, context, [])
      }
      const rebasedGeometry = rebaseConnectorGeometry(board, prevSnapshot, nextStart, nextEnd)

      if (nextStart.kind === 'entity' && nextEnd.kind === 'entity') {
        // Promote LineEntity -> canonical relation Connection
        const link = lineToConnection(
          existingLine,
          nextStart.entityId,
          nextEnd.entityId,
          nextStart.anchor,
          nextEnd.anchor,
          rebasedGeometry,
        )
        const entities = board.entities.filter((_, idx) => idx !== lineIndex)
        const connections = [...board.connections, link]
        return commitState(
          state,
          { ...board, entities, connections },
          undefined,
          context,
          uniqueIds(
            existingLine.id,
            existingLine.start.kind === 'entity' ? existingLine.start.entityId : undefined,
            existingLine.end.kind === 'entity' ? existingLine.end.entityId : undefined,
            link.source,
            link.target,
          ),
        )
      }

      const nextLine: LineEntity = {
        ...existingLine,
        start: nextStart,
        end: nextEnd,
        ...(rebasedGeometry !== undefined ? { geometry: rebasedGeometry } : {}),
      }
      if (rebasedGeometry === undefined && existingLine.geometry === undefined) delete nextLine.geometry
      const entities = [...board.entities]
      entities[lineIndex] = nextLine
      return commitState(
        state,
        { ...board, entities },
        undefined,
        context,
        uniqueIds(
          existingLine.id,
          existingLine.start.kind === 'entity' ? existingLine.start.entityId : undefined,
          existingLine.end.kind === 'entity' ? existingLine.end.entityId : undefined,
          nextStart.kind === 'entity' ? nextStart.entityId : undefined,
          nextEnd.kind === 'entity' ? nextEnd.entityId : undefined,
        ),
      )
    }

    case 'reverseConnection': {
      const index = board.connections.findIndex(edge => edge.id === command.id)
      if (index < 0) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Connection "${command.id}" does not exist`, command.id)] }
      }
      const existing = board.connections[index]
      const entityMap = new Map(board.entities.map(entity => [entity.id, entity]))
      const connMap = new Map(board.connections.map(edge => [edge.id, edge]))
      if (isEffectiveLocked(existing.id, entityMap, connMap)) {
        return { ok: false, issues: [issue('locked', 'id', `Connection "${existing.id}" is locked`, existing.id)] }
      }
      const representationOnly = command.representationOnly === true
      if (existing.kind === 'hierarchy') {
        if (representationOnly) {
          return {
            ok: false,
            issues: [issue('schema_error', 'representationOnly', 'Hierarchy connections always orient from parent to child', existing.id)],
          }
        }
        const remainingHierarchy = board.connections.filter(edge => edge.kind === 'hierarchy' && edge.id !== existing.id)
        if (remainingHierarchy.some(edge => edge.target === existing.source)) {
          return { ok: false, issues: [issue('multiple_parents', 'id', `Reversing "${existing.id}" would give "${existing.source}" multiple parents`, existing.source)] }
        }
      }

      const isSelf = existing.source === existing.target
      // On distinct endpoints, logical reversal swaps source/target while keeping markers/direction in source->target space.
      // On self-loops (source === target), swapping IDs is an identity, so logical reversal flips markers/direction/t in place.
      const flipMarkersAndDirection = representationOnly || isSelf

      const nextDirection = (() => {
        if (!flipMarkersAndDirection) return existing.semantics.direction
        if (existing.semantics.direction === 'forward') return 'reverse' as const
        if (existing.semantics.direction === 'reverse') return 'forward' as const
        return existing.semantics.direction
      })()

      const nextStyle = flipMarkersAndDirection
        ? {
            ...existing.style,
            startMarker: existing.style.endMarker,
            endMarker: existing.style.startMarker,
          }
        : { ...existing.style }

      const nextLabels = existing.labels?.map(label => {
        const nextRole = flipMarkersAndDirection
          ? label.role === 'source'
            ? 'target' as const
            : label.role === 'target'
              ? 'source' as const
              : label.role
          : label.role
        const nextT = flipMarkersAndDirection ? Number((1 - label.placement.t).toFixed(4)) : label.placement.t
        // Negating normal offset keeps world-space lateral placement consistent when path direction flips.
        const nextOffset = label.placement.offset === 0 ? 0 : -label.placement.offset
        return {
          ...label,
          role: nextRole,
          placement: { t: nextT, offset: nextOffset },
        }
      })

      const reversedEdge: Link = {
        ...existing,
        source: existing.target,
        target: existing.source,
        ...(existing.targetAnchor !== undefined ? { sourceAnchor: existing.targetAnchor } : {}),
        ...(existing.sourceAnchor !== undefined ? { targetAnchor: existing.sourceAnchor } : {}),
        semantics: { ...existing.semantics, direction: nextDirection },
        style: nextStyle,
        ...(nextLabels ? { labels: nextLabels } : {}),
        ...(existing.geometry ? {
          geometry: {
            ...existing.geometry,
            ...(existing.geometry.waypoints ? { waypoints: existing.geometry.waypoints.slice().reverse() } : {}),
          },
        } : {}),
      }
      if (existing.targetAnchor === undefined) delete reversedEdge.sourceAnchor
      if (existing.sourceAnchor === undefined) delete reversedEdge.targetAnchor

      const noEffectOnSelf =
        isSelf &&
        reversedEdge.style.startMarker === existing.style.startMarker &&
        reversedEdge.style.endMarker === existing.style.endMarker &&
        reversedEdge.semantics.direction === existing.semantics.direction &&
        !existing.geometry?.waypoints?.length &&
        !(existing.labels?.some(l => l.placement.offset !== 0 || l.placement.t !== 0.5 || l.role === 'source' || l.role === 'target'))
      if (noEffectOnSelf) {
        return commitState(state, board, undefined, context, [])
      }

      const connections = [...board.connections]
      connections[index] = reversedEdge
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
      const lineIndex = index < 0 ? board.entities.findIndex(e => e.kind === 'line' && e.id === command.id) : -1
      if (index < 0 && lineIndex < 0) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Connection "${command.id}" does not exist`, command.id)] }
      }
      const entityMap = new Map(board.entities.map(entity => [entity.id, entity]))
      const connMap = new Map(board.connections.map(edge => [edge.id, edge]))
      if (isEffectiveLocked(command.id, entityMap, connMap)) {
        return { ok: false, issues: [issue('locked', 'id', `Connector "${command.id}" is locked`, command.id)] }
      }
      if (lineIndex >= 0) {
        const line = board.entities[lineIndex] as LineEntity
        const existingGeo = line.geometry
        let nextGeometry: Geometry | undefined
        if (command.geometry !== null) {
          const base = existingGeo ?? {}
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
        if (sameGeometry(existingGeo, nextGeometry)) {
          return commitState(state, board, undefined, context, [])
        }
        const entities = [...board.entities]
        const copy = { ...line }
        if (nextGeometry === undefined) delete copy.geometry
        else copy.geometry = nextGeometry
        entities[lineIndex] = copy
        return commitState(state, { ...board, entities }, undefined, context, [line.id])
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
      const entityMap = new Map(board.entities.map(entity => [entity.id, entity]))
      const connMap = new Map(board.connections.map(edge => [edge.id, edge]))
      const missing = command.ids.find(id => !connMap.has(id))
      if (missing) {
        return { ok: false, issues: [issue('missing_entity', 'ids', `Connection "${missing}" does not exist`, missing)] }
      }
      for (const id of command.ids) {
        if (isEffectiveLocked(id, entityMap, connMap)) {
          return { ok: false, issues: [issue('locked', 'ids', `Connection "${id}" is locked`, id)] }
        }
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
      const entity: VisualEntity = {
        id: command.stroke.id,
        kind: 'freehand',
        position: command.stroke.position,
        size: { width: command.stroke.width, height: command.stroke.height },
        points: command.stroke.points,
      }
      return executeCommand(state, { type: 'createEntity', entity }, context)
    }

    case 'moveStrokes': {
      const strokeSet = new Set(board.entities.filter(e => e.kind === 'freehand').map(e => e.id))
      const missing = command.moves.find(m => !strokeSet.has(m.id))
      if (missing) {
        return { ok: false, issues: [issue('missing_entity', 'moves', `Stroke "${missing.id}" does not exist`, missing.id)] }
      }
      return executeCommand(state, { type: 'moveEntities', moves: command.moves }, context)
    }

    case 'deleteStrokes': {
      const strokeSet = new Set(board.entities.filter(e => e.kind === 'freehand').map(e => e.id))
      const missing = command.ids.find(id => !strokeSet.has(id))
      if (missing) {
        return { ok: false, issues: [issue('missing_entity', 'ids', `Stroke "${missing}" does not exist`, missing)] }
      }
      return executeCommand(state, { type: 'deleteEntities', ids: command.ids, mode: 'keep-children' }, context)
    }

    case 'setCollapsed': {
      const entity = board.entities.find(item => item.id === command.id)
      if (!entity) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Node "${command.id}" does not exist`, command.id)] }
      }
      if (!getEntityCapabilities(entity).collapsible) {
        return { ok: false, issues: [issue('invalid_precondition', 'id', `Entity kind "${entity.kind}" cannot be collapsed`, command.id)] }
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
      const line = !edge ? board.entities.find((e): e is LineEntity => e.kind === 'line' && e.id === command.id) : undefined
      if (!edge && !line) {
        return { ok: false, issues: [issue('missing_entity', 'id', `Relationship "${command.id}" does not exist`, command.id)] }
      }
      if (edge && edge.kind !== 'relation') {
        return { ok: false, issues: [issue('invalid_precondition', 'id', `Only semantic relationships support canvas note expansion`, command.id)] }
      }
      const already = board.openNotes.includes(command.id)
      if (already === command.open) return commitState(state, board, undefined, context, [])
      const openNotes = command.open
        ? [...board.openNotes, command.id]
        : board.openNotes.filter(id => id !== command.id)
      return commitState(
        state,
        { ...board, openNotes },
        undefined,
        context,
        edge ? uniqueIds(command.id, edge.source, edge.target) : [command.id],
      )
    }

    case 'applyLayoutPositions': {
      if (!command.positions.length) return commitState(state, board, undefined, context, [])
      const posMap = new Map<string, Point>()
      for (const entry of command.positions) posMap.set(entry.id, entry.position)
      const entityMap = new Map(board.entities.map(entity => [entity.id, entity]))
      const missing = [...posMap.keys()].find(id => !entityMap.has(id))
      if (missing) {
        return { ok: false, issues: [issue('missing_entity', 'positions', `Entity "${missing}" does not exist`, missing)] }
      }
      const boxes = buildEntityBoxLookup(board)
      const movedIds: string[] = []
      const entities = board.entities.map((entity): VisualEntity => {
        const next = posMap.get(entity.id)
        if (!next) return entity
        if (entity.kind === 'line') {
          const curStart = resolveEndpointPoint(entity.start, id => boxes.get(id))
          const dx = next.x - curStart.x
          const dy = next.y - curStart.y
          if (dx === 0 && dy === 0) return entity
          movedIds.push(entity.id)
          return {
            ...entity,
            start: entity.start.kind === 'free'
              ? { kind: 'free', point: { x: entity.start.point.x + dx, y: entity.start.point.y + dy } }
              : entity.start,
            end: entity.end.kind === 'free'
              ? { kind: 'free', point: { x: entity.end.point.x + dx, y: entity.end.point.y + dy } }
              : entity.end,
          }
        }
        if (samePoint(entity.position, next)) return entity
        movedIds.push(entity.id)
        return { ...entity, position: next }
      })
      if (!movedIds.length) return commitState(state, board, undefined, context, [])
      return commitState(state, { ...board, entities }, undefined, context, movedIds)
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
          ...valid.board.entities.map(e => e.id),
          ...valid.board.connections.map(e => e.id),
        ),
        createdIds: [
          ...valid.board.entities.map(e => e.id),
          ...valid.board.connections.map(e => e.id),
        ],
      }
    }

    case 'appendDocument': {
      const { entities, connections, collapsed, openNotes } = command.additions
      if (!entities.length && !connections.length) {
        return commitState(state, board, undefined, context, [])
      }
      const candidate: Board = {
        version: 4,
        entities: [...board.entities, ...entities],
        connections: [...board.connections, ...connections],
        collapsed: [...board.collapsed, ...collapsed],
        openNotes: [...board.openNotes, ...openNotes],
      }
      const valid = validateBoard(candidate)
      if (!valid.ok) return { ok: false, issues: valid.issues }
      const addedIds = [
        ...entities.map(entity => entity.id),
        ...connections.map(edge => edge.id),
      ]
      return commitState(state, valid.board, undefined, context, addedIds, addedIds)
    }
  }
}
