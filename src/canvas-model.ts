import { getBezierPath, Position } from '@xyflow/react'
import {
  connectionToConnectorSnapshot,
  isEffectiveHidden,
  isEffectiveLocked,
  lineToConnectorSnapshot,
  resolveConnectorEndpoint,
  type ConnectorSnapshot,
} from './connector'
import { indexComposition } from './composition'
import {
  getEntityText,
  hierarchy,
  incidentIndex,
  isConnectableEntity,
  isHierarchyParticipant,
  neighborhood,
  project,
  type Board,
  type ConnectorEndpoint,
  type Geometry,
  type LineEntity,
  type Point,
  type Size,
  type VisualEntity,
} from './domain'
import type { Focus } from './editor-state'
import {
  evaluateAttachmentCandidate,
  getEntityBounds,
  pickBestAttachmentCandidate,
  type AttachmentCandidate,
  type Box,
} from './geometry'
import { cardSize } from './layout'
import type {
  ConnectorEdgeData,
  EndpointDragHandler,
  HierarchyEdge,
  LineBodyDragHandler,
  LineEdge,
  ResizeHandler,
  WorkspaceEdge,
  WorkspaceNode,
} from './renderers'
import { parallelLanes, reconcileConnectorLabels, routeBounds, routeConnector, routeFrame, sharedRouteTranslation, translateRouteGeometry, type ConnectorRouteInput, type RoutedLabelEntry } from './routing'
import type { ConnectorRoutingMode } from './command-types'
import { BoxIndex } from './spatial'
import { measureEntityContent, resolveEntitySize } from './text-layout'

type Route = ConnectorRouteInput
type GeometryResult = ReturnType<typeof routeConnector>
type PlannedRoute = { input: Route; result: GeometryResult }
type SceneEdge = WorkspaceEdge | HierarchyEdge | LineEdge
type Events = {
  editSemantic?: (id: string) => void
  collapse: (id: string) => void
  select: (id: string, additive?: boolean) => void
  geometry: (id: string, value: Geometry) => void
  setRouting?: (id: string, mode: ConnectorRoutingMode, route: NonNullable<Geometry['route']>) => void
  insertBend?: (id: string, point: Point) => void
  add: (id: string, where: 'child' | 'above' | 'below') => void
  reparent: (id: string, parent?: string) => void
  label: (id: string) => void
  resize?: (id: string, pos: Point, size: Size, finish?: boolean, cancel?: boolean) => void
  moveLine?: (id: string, delta: Point, finish?: boolean, cancel?: boolean) => void
  dragEndpoint?: (id: string, handle: 'start' | 'end', pointer: Point, altKey: boolean, finish?: boolean, cancel?: boolean) => void
}
export type EndpointDraft = {
  id: string
  handle: 'start' | 'end'
  endpoint: ConnectorEndpoint
}

type Interaction = {
  selected: string[]
  focus: Focus | null
  source: string | null
  routing: string | null
  notePreview?: string
  dragging?: boolean
  editingNodes: boolean
  readOnly?: boolean
  drag: Record<string, Point>
  resizeDraft?: { id: string; position: Point; size: Size } | null
  lineDraft?: { ids: string[]; delta: Point } | null
  endpointDraft?: EndpointDraft | null
  dropTargetId?: string | null
  activeGroupId?: string | null
  sizes: Map<string, Size>
}
type IndexedBoard = ReturnType<typeof indexBoard>

function indexBoard(board: Board) {
  const graph = hierarchy(board)
  const compIndex = indexComposition(board)
  const entityMap = compIndex.entityMap
  const connMap = compIndex.connectionMap
  const entityHidden = (id: string) => {
    const entity = entityMap.get(id)
    if (!entity) return true
    if (isEffectiveHidden(id, entityMap, connMap)) return true
    return isHierarchyParticipant(entity) && graph.representative(id) !== id
  }
  const visible = board.entities.filter(entity => {
    if (isEffectiveHidden(entity.id, entityMap, connMap)) return false
    if (isHierarchyParticipant(entity) && graph.representative(entity.id) !== entity.id) return false
    if (entity.kind === 'line') {
      if (entity.start.kind === 'entity' && isEffectiveHidden(entity.start.entityId, entityMap, connMap)) return false
      if (entity.end.kind === 'entity' && isEffectiveHidden(entity.end.entityId, entityMap, connMap)) return false
    }
    return true
  })
  const foreignKeyPorts = new Map<string, Set<string>>()
  for (const link of board.connections) {
    if (link.semantics.databaseKind !== 'foreign-key') continue
    const reverse = link.semantics.direction === 'reverse'
    const table = reverse ? link.target : link.source
    const anchor = reverse ? link.targetAnchor : link.sourceAnchor
    if (anchor?.mode !== 'port') continue
    const ports = foreignKeyPorts.get(table) ?? new Set<string>()
    ports.add(anchor.portId)
    foreignKeyPorts.set(table, ports)
  }
  const epicStories = new Map<string, Set<string>>()
  for (const link of board.connections) {
    if (link.kind !== 'relation' || link.semantics?.type !== 'contains') continue
    const children = epicStories.get(link.source) ?? new Set<string>()
    children.add(link.target)
    epicStories.set(link.source, children)
  }
  const epicProgress = new Map<string, { done: number; total: number }>()
  for (const entity of board.entities) {
    if (entity.kind !== 'semantic' || entity.semanticType !== 'epic') continue
    const pending = [...(epicStories.get(entity.id) ?? [])]
    const seen = new Set([entity.id])
    let total = 0
    let done = 0
    while (pending.length) {
      const id = pending.pop()!
      if (seen.has(id)) continue
      seen.add(id)
      const node = entityMap.get(id)
      if (node?.kind !== 'semantic') continue
      if (node.semanticType === 'user-story') {
        total++
        if (typeof node.data.status === 'string' && /^(done|complete|completed)$/i.test(node.data.status.trim())) done++
      } else if (node.semanticType === 'feature') {
        for (const child of epicStories.get(id) ?? []) pending.push(child)
      }
    }
    epicProgress.set(entity.id, { done, total })
  }
  const visibleLines = visible.filter((entity): entity is LineEntity => entity.kind === 'line')
  const visibleNodes = visible.filter(entity => entity.kind !== 'line')
  const links = project(board, graph).filter(link =>
    !isEffectiveHidden(link.id, entityMap, connMap) &&
    !entityHidden(link.source) &&
    !entityHidden(link.target),
  )
  return {
    graph,
    epicProgress,
    foreignKeyPorts,
    compIndex,
    entityMap,
    connMap,
    visible,
    visibleNodes,
    visibleLines,
    links,
    incident: incidentIndex(links),
    linksById: new Map(links.map(link => [link.id, link])),
    collapsed: new Set(board.collapsed),
    openNotes: new Set(board.openNotes),
  }
}

function sameGeometry(previous: Board, board: Board) {
  return previous.collapsed === board.collapsed &&
    (previous.entities === board.entities || (previous.entities.length === board.entities.length && previous.entities.every((entity, i) => {
      const next = board.entities[i]
      if (entity === next) return true
      if (entity.id !== next.id || entity.kind !== next.kind) return false
      if (Boolean(entity.hidden) !== Boolean(next.hidden) || entity.parentId !== next.parentId) return false
      if (entity.kind === 'line' && next.kind === 'line') {
        return entity.start === next.start && entity.end === next.end &&
          entity.label === next.label && entity.style.routing === next.style.routing && entity.style.cornerRadius === next.style.cornerRadius &&
          entity.geometry === next.geometry && entity.labels === next.labels
      }
      if (entity.kind === 'line' || next.kind === 'line') return false
      if (entity.position !== next.position) return false
      if (('ports' in entity ? entity.ports : undefined) !== ('ports' in next ? next.ports : undefined)) return false
      if ('size' in entity && 'size' in next && entity.size !== next.size) return false
      if (entity.kind === 'semantic' && next.kind === 'semantic' &&
        (entity.data !== next.data || entity.sizing !== next.sizing || entity.presentation !== next.presentation)) return false
      if (entity.kind === 'mindmap' && next.kind === 'mindmap') {
        if (entity.title !== next.title || entity.body !== next.body || entity.category !== next.category ||
            entity.notes !== next.notes || entity.sizing !== next.sizing || entity.presentation !== next.presentation ||
            entity.textStyle !== next.textStyle) return false
      }
      if (entity.kind === 'shape' && next.kind === 'shape' &&
          (entity.shape !== next.shape || entity.style !== next.style ||
            entity.text !== next.text || entity.body !== next.body || entity.category !== next.category ||
            entity.notes !== next.notes || entity.sizing !== next.sizing || entity.presentation !== next.presentation)) return false
      if ((entity.kind === 'text' || entity.kind === 'sticky') && next.kind === entity.kind &&
          (entity.content !== next.content || entity.style !== next.style ||
            entity.sizing !== next.sizing || entity.presentation !== next.presentation)) return false
      if (entity.kind === 'sticky' && next.kind === 'sticky' &&
          (entity.body !== next.body || entity.category !== next.category || entity.notes !== next.notes)) return false
      return true
    }))) &&
    (previous.connections === board.connections || (previous.connections.length === board.connections.length &&
      previous.connections.every((link, i) => {
        const next = board.connections[i]
        return link === next || (link.id === next.id && link.kind === next.kind && link.source === next.source &&
          link.target === next.target && link.sourceAnchor === next.sourceAnchor && link.targetAnchor === next.targetAnchor &&
          link.title === next.title && link.style.routing === next.style.routing && link.style.cornerRadius === next.style.cornerRadius &&
          link.geometry === next.geometry && link.labels === next.labels &&
          Boolean(link.hidden) === Boolean(next.hidden))
      })))
}

function planRoutes(index: IndexedBoard, sizes: Interaction['sizes']) {
  const boxes = new Map<string, Box>()
  const obstacles = new BoxIndex()
  const labels = new BoxIndex()
  const connectableIndex = new BoxIndex()
  const connectableMeta = new Map<Box, { entity: VisualEntity; order: number }>()

  const obstacleBoxes: Box[] = []
  index.visibleNodes.forEach((entity, order) => {
    const box = getEntityBounds(entity, sizes.get(entity.id))
    boxes.set(entity.id, box)
    if (isConnectableEntity(entity)) {
      connectableIndex.add(box)
      connectableMeta.set(box, { entity, order })
    }
    if ((isConnectableEntity(entity) || entity.kind === 'freehand') && entity.kind !== 'container') {
      obstacles.add(box)
      obstacleBoxes.push(box)
    }
  })

  const candidates = index.links.filter(link => link.kind === 'relation')
  const lanes = parallelLanes(candidates)
  const plans = new Map<string, PlannedRoute>()
  const labelEntries: RoutedLabelEntry[] = []

  const runPlan = (snapshot: ConnectorSnapshot, lane: number, projectedProxy = false) => {
    const src = resolveConnectorEndpoint(snapshot.start, index.entityMap, sizes, index.graph.representative, boxes)
    const dst = resolveConnectorEndpoint(snapshot.end, index.entityMap, sizes, index.graph.representative, boxes)
    const proxy = projectedProxy || src.proxy || dst.proxy
    const automatic = snapshot.routing === 'orthogonal' || (proxy && snapshot.routing === 'manual-orthogonal')
    const exclude = (box: Box) => box === src.box || box === dst.box
    const input: Route = {
      id: snapshot.id,
      sourceId: src.entityId,
      targetId: dst.entityId,
      source: src.box,
      target: dst.box,
      sourceEntity: src.entity,
      targetEntity: dst.entity,
      sourceAnchor: src.anchor,
      targetAnchor: dst.anchor,
      style: snapshot.style,
      title: snapshot.title,
      labels: snapshot.labels,
      geometry: snapshot.geometry,
      lane,
      proxy,
      obstacles: automatic ? obstacles.query(routeBounds(src.box, dst.box), 280).filter(box => !exclude(box)) : [],
      obstacleSegment: automatic ? (box, clearance) => obstacles.intersects(box, clearance, exclude) : undefined,
      obstacleAt: point => obstacles.intersects({ ...point, width: 0, height: 0 }, 9, exclude),
      labelAt: box => obstacles.intersects(box, 3) || labels.intersects(box, 3),
    }
    const result = routeConnector(input)
    const { obstacleAt: _obstacleAt, labelAt: _labelAt, ...draftInput } = input
    void _obstacleAt; void _labelAt
    plans.set(snapshot.id, { input: draftInput, result })
    labelEntries.push({
      id: snapshot.id,
      title: snapshot.title,
      hasManualLabel: Boolean(snapshot.geometry?.label),
      hasManualNote: Boolean(snapshot.geometry?.note),
      result,
    })
    if (snapshot.title.trim().length > 0) labels.add(result.labelBox)
    for (const extra of result.extraLabels) labels.add(extra.box)
  }

  for (const link of candidates) {
    runPlan(connectionToConnectorSnapshot(link, index.openNotes), lanes.get(link.id) ?? 0, Boolean(link.proxy))
  }
  for (const line of index.visibleLines) {
    runPlan(lineToConnectorSnapshot(line, index.openNotes), 0)
  }
  reconcileConnectorLabels(labelEntries, obstacleBoxes)
  return { boxes, plans, connectableIndex, connectableMeta }
}

function stableSizes(a: Interaction['sizes'], b: Interaction['sizes']) {
  return a === b || (a.size === b.size && [...a].every(([id, size]) =>
    size.width === b.get(id)?.width && size.height === b.get(id)?.height))
}

/** A projection instance belongs to one canvas. Its caches do not extend the undo lifetime. */
export function createCanvasProjection() {
  let indexedBoard: Board | undefined
  let index: IndexedBoard
  let geometryBoard: Board | undefined
  let measured: Interaction['sizes']
  let plan: ReturnType<typeof planRoutes>
  let nodeCache = new Map<string, { input: readonly unknown[]; view: WorkspaceNode }>()
  let edgeCache = new Map<string, { input: readonly unknown[]; view: SceneEdge }>()
  let routeCache = new Map<string, { input: readonly unknown[]; view: PlannedRoute }>()
  const equal = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((value, i) => value === b[i])

  return function projectCanvas(board: Board, interaction: Interaction, events: Events) {
    const { selected, focus, source, routing, drag, resizeDraft, lineDraft, endpointDraft, dropTargetId, activeGroupId, sizes } = interaction
    if (indexedBoard !== board) {
      index = indexBoard(board)
      indexedBoard = board
    }
    if (!geometryBoard || !sameGeometry(geometryBoard, board) || !stableSizes(measured, sizes)) {
      plan = planRoutes(index, sizes)
      measured = sizes
    }
    geometryBoard = board
    const { graph, visibleNodes, visibleLines, links } = index
    const active = focus?.kind === 'edge' ? index.linksById.get(focus.id) : undefined
    const selectedLineHighlight = selected.length === 1
      ? visibleLines.find(line => line.id === selected[0])
      : undefined
    const highlight = focus?.kind === 'node' && graph.entities.has(focus.id)
      ? neighborhood(focus.id, index.incident.get(focus.id) ?? [])
      : active
        ? { nodes: new Set([active.source, active.target]), edges: new Set([active.id]) }
        : selectedLineHighlight
          ? {
              nodes: new Set([
                ...(selectedLineHighlight.start.kind === 'entity' ? [selectedLineHighlight.start.entityId] : []),
                ...(selectedLineHighlight.end.kind === 'entity' ? [selectedLineHighlight.end.entityId] : []),
              ]),
              edges: new Set([selectedLineHighlight.id]),
            }
          : null
    const selection = new Set(selected)
    const nextNodes = new Map<string, { input: readonly unknown[]; view: WorkspaceNode }>()
    const nextEdges = new Map<string, { input: readonly unknown[]; view: SceneEdge }>()
    const nextRoutes = new Map<string, { input: readonly unknown[]; view: PlannedRoute }>()
    function reuse<T>(
      current: Map<string, { input: readonly unknown[]; view: T }>,
      next: Map<string, { input: readonly unknown[]; view: T }>,
      id: string,
      input: readonly unknown[],
      make: () => T,
    ) {
      const previous = current.get(id)
      const cached = previous && equal(previous.input, input) ? previous : { input, view: make() }
      next.set(id, cached)
      return cached.view
    }
    const showActions = interaction.editingNodes && !interaction.dragging
    const makeResizeHandler = (id: string): ResizeHandler | undefined =>
      events.resize ? (pos, size, finish, cancel) => events.resize!(id, pos, size, finish, cancel) : undefined
    const canEditConnector = (id: string) => interaction.editingNodes && !interaction.readOnly &&
      !isEffectiveLocked(id, index.entityMap, index.connMap)
    const makeMoveBodyHandler = (id: string): LineBodyDragHandler | undefined =>
      events.moveLine && canEditConnector(id) ? (delta, finish, cancel) => events.moveLine!(id, delta, finish, cancel) : undefined
    const makeDragEndpointHandler = (id: string): EndpointDragHandler | undefined =>
      events.dragEndpoint && canEditConnector(id) ? (handle, ptr, alt, finish, cancel) => events.dragEndpoint!(id, handle, ptr, alt, finish, cancel) : undefined

    const liveBoxes = new Map<string, Box>()
    const nodes = visibleNodes.map((entity): WorkspaceNode => {
      const dim = !!highlight && !highlight.nodes.has(entity.id)
      const focused = !!highlight?.nodes.has(entity.id) || source === entity.id
      const isSelected = selection.has(entity.id)
      const locked = isEffectiveLocked(entity.id, index.entityMap)

      if (entity.kind === 'mindmap') {
        const count = graph.children.get(entity.id)?.length ?? 0
        const total = graph.totals.get(entity.id) ?? 0
        const collapsed = index.collapsed.has(entity.id)
        const activeResize = resizeDraft?.id === entity.id ? resizeDraft : undefined
        const resolved = activeResize?.size ?? resolveEntitySize(entity)
        const position = drag[entity.id] ?? activeResize?.position ?? entity.position
        const overflow = !activeResize && measureEntityContent(entity).overflow
        const resizeHandler = !locked ? makeResizeHandler(entity.id) : undefined
        liveBoxes.set(entity.id, { ...position, width: resolved.width, height: resolved.height })
        return reuse(nodeCache, nextNodes, entity.id, [
          entity, position, resolved.width, resolved.height, overflow,
          count, total, collapsed, dim, focused, isSelected, showActions, locked, events,
        ], () => ({
          id: entity.id,
          ariaLabel: entity.title,
          type: 'card',
          zIndex: 2002,
          draggable: !locked,
          width: resolved.width,
          height: resolved.height,
          position,
          measured: { width: resolved.width, height: resolved.height },
          selected: isSelected,
          data: {
            entity: activeResize ? { ...entity, position } : entity,
            title: entity.title,
            tone: entity.tone,
            color: entity.color,
            size: resolved,
            overflow,
            count,
            total,
            collapsed,
            dim,
            focused,
            toggle: () => events.collapse(entity.id),
            resize: resizeHandler,
            actions: showActions
              ? { add: where => events.add(entity.id, where), reparent: parent => events.reparent(entity.id, parent) }
              : undefined,
          },
        }))
      }

      if (entity.kind === 'freehand') {
        const position = drag[entity.id] ?? entity.position
        liveBoxes.set(entity.id, { ...position, width: entity.size.width, height: entity.size.height })
        return reuse(nodeCache, nextNodes, entity.id, [entity, position, isSelected, !!highlight, locked], () => ({
          id: entity.id,
          type: 'ink',
          zIndex: 2001,
          draggable: !locked,
          position,
          width: entity.size.width,
          height: entity.size.height,
          selected: isSelected,
          data: { stroke: entity, dim: !!highlight },
        }))
      }

      const activeResize = resizeDraft?.id === entity.id ? resizeDraft : undefined
      const position = drag[entity.id] ?? activeResize?.position ?? entity.position
      const size = activeResize?.size ?? resolveEntitySize(entity)
      liveBoxes.set(entity.id, { ...position, width: size.width, height: size.height })

      const common = {
        id: entity.id,
        ariaLabel: getEntityText(entity) || entity.kind,
        position,
        width: size.width,
        height: size.height,
        selected: isSelected,
        draggable: !locked,
      }

      const resizeHandler = !locked ? makeResizeHandler(entity.id) : undefined

      if (entity.kind === 'semantic') {
        return reuse(nodeCache, nextNodes, entity.id, [
          entity, position, size, dim, focused, isSelected, locked, events.resize, events.editSemantic, index.epicProgress.get(entity.id), index.foreignKeyPorts.get(entity.id),
        ], () => ({
          ...common,
          type: 'semantic',
          zIndex: 2002,
          data: {
            entity, position, size, dim, focused, resize: resizeHandler,
            progress: index.epicProgress.get(entity.id),
            foreignKeyPorts: index.foreignKeyPorts.get(entity.id),
            edit: events.editSemantic ? () => events.editSemantic!(entity.id) : undefined,
          },
        }))
      }

      if (entity.kind === 'shape') {
        return reuse(nodeCache, nextNodes, entity.id, [
          entity, position, size, dim, focused, isSelected, locked, events.resize,
        ], () => ({
          ...common,
          type: 'shape',
          zIndex: 2002,
          data: {
            entity: activeResize ? { ...entity, position } : entity,
            size,
            dim,
            focused,
            resize: resizeHandler,
          },
        }))
      }

      if (entity.kind === 'text') {
        return reuse(nodeCache, nextNodes, entity.id, [
          entity, position, size, dim, focused, isSelected, locked, events.resize,
        ], () => ({
          ...common,
          type: 'text',
          zIndex: 2002,
          data: {
            entity: activeResize ? { ...entity, position } : entity,
            size,
            dim,
            focused,
            resize: resizeHandler,
          },
        }))
      }

      if (entity.kind === 'sticky') {
        return reuse(nodeCache, nextNodes, entity.id, [
          entity, position, size, dim, focused, isSelected, locked, events.resize,
        ], () => ({
          ...common,
          type: 'sticky',
          zIndex: 2002,
          data: {
            entity: activeResize ? { ...entity, position } : entity,
            size,
            dim,
            focused,
            resize: resizeHandler,
          },
        }))
      }

      if (entity.kind === 'icon') {
        return reuse(nodeCache, nextNodes, entity.id, [
          entity, position, size, dim, focused, isSelected, locked, events.resize,
        ], () => ({
          ...common,
          type: 'icon',
          zIndex: 2002,
          data: {
            entity: activeResize ? { ...entity, position } : entity,
            size,
            dim,
            focused,
            resize: resizeHandler,
          },
        }))
      }

      const depth = Math.min(990, (index.compIndex.depthById.get(entity.id) ?? 0) + 1)

      if (entity.kind === 'group') {
        const isActiveGroup = activeGroupId === entity.id
        return reuse(nodeCache, nextNodes, entity.id, [
          entity, position, size, dim, focused, isSelected, isActiveGroup, depth, locked,
        ], () => ({
          ...common,
          type: 'container',
          zIndex: depth,
          data: {
            entity: {
              id: entity.id,
              kind: 'container' as const,
              position,
              size,
              title: entity.name ?? 'Group',
              style: {
                fill: '#00000000',
                borderColor: isSelected || focused || isActiveGroup ? '#7da5d4' : '#414650',
                borderWidth: isActiveGroup ? 1.5 : 1,
                borderPattern: 'dashed' as const,
                cornerRadius: 8,
                titleColor: isActiveGroup || isSelected ? '#c3daf8' : '#8b95a7',
              },
            },
            size,
            dim,
            focused,
            activeGroup: isActiveGroup,
          },
        }))
      }

      // Container entity sits in Band 1 (zIndex 1..999), nested by composition depth, strictly below Band 2 SVG edges (1000).
      const isDrop = dropTargetId === entity.id
      return reuse(nodeCache, nextNodes, entity.id, [
        entity, position, size, dim, focused, isSelected, isDrop, depth, locked, events.resize,
      ], () => ({
        ...common,
        type: 'container',
        zIndex: depth,
        data: {
          entity: activeResize ? { ...entity, position } : entity,
          size,
          dim,
          focused,
          dropTarget: isDrop,
          resize: resizeHandler,
        },
      }))
    })

    const routes = new Map<string, Route>()
    const computedRoutes = new Map<string, GeometryResult>()
    const connectionEdges = links.flatMap((link): SceneEdge[] => {
      const focused = highlight?.edges.has(link.id) ?? false
      const dim = !!highlight && !focused
      if (link.kind === 'hierarchy') {
        const owner = graph.nodes.get(link.source)
        const child = graph.nodes.get(link.target)
        if (!owner || !child) return []
        const dx = child.position.x - owner.position.x, dy = child.position.y - owner.position.y
        const [from, to] = Math.abs(dx) >= Math.abs(dy)
          ? (dx >= 0 ? [Position.Right, Position.Left] : [Position.Left, Position.Right])
          : (dy >= 0 ? [Position.Bottom, Position.Top] : [Position.Top, Position.Bottom])
        const start = drag[link.source] ?? owner.position
        const end = drag[link.target] ?? child.position
        const ownerSize = plan.boxes.get(link.source) ?? cardSize
        const childSize = plan.boxes.get(link.target) ?? cardSize
        return [reuse(edgeCache, nextEdges, link.id, [link.source, link.target, link.title, from, to, start, end,
          ownerSize.width, ownerSize.height, childSize.width, childSize.height, owner.color, focused, dim, events],
          (): HierarchyEdge => {
            const [path, midpoint, y] = getBezierPath({
              sourceX: start.x + ownerSize.width * (from === Position.Right ? 1 : from === Position.Left ? 0 : .5),
              sourceY: start.y + ownerSize.height * (from === Position.Bottom ? 1 : from === Position.Top ? 0 : .5),
              targetX: end.x + childSize.width * (to === Position.Right ? 1 : to === Position.Left ? 0 : .5),
              targetY: end.y + childSize.height * (to === Position.Bottom ? 1 : to === Position.Top ? 0 : .5),
              sourcePosition: from, targetPosition: to,
            })
            const targetX = end.x
            const x = from === Position.Right && Math.abs(start.y - end.y) < .1 && targetX > start.x
              ? Math.max(midpoint, targetX - 18) : midpoint
            return {
              ...link,
              type: 'hierarchy',
              selectable: false,
              style: { stroke: focused ? '#7da5d4' : owner.color ?? '#535b68', strokeWidth: focused ? 2 : 1.4, opacity: dim ? 0.27 : 1 },
              data: { path, label: { x, y }, title: link.title, focused, edit: () => events.label(link.id) },
            }
          })]
      }
      const committed = plan.plans.get(link.id)
      if (!committed) return []
      const activeEndDraft = endpointDraft?.id === link.id ? endpointDraft : undefined
      const srcLive = (drag[link.source] || resizeDraft?.id === link.source) ? liveBoxes.get(link.source) : undefined
      const dstLive = (drag[link.target] || resizeDraft?.id === link.target) ? liveBoxes.get(link.target) : undefined
      const liveSnapshot = activeEndDraft
        ? {
            ...connectionToConnectorSnapshot(link, index.openNotes),
            ...(activeEndDraft.handle === 'start' ? { start: activeEndDraft.endpoint } : { end: activeEndDraft.endpoint }),
          }
        : connectionToConnectorSnapshot(link, index.openNotes)
      const live = (srcLive || dstLive || activeEndDraft)
        ? reuse(routeCache, nextRoutes, link.id, [committed, srcLive, dstLive, activeEndDraft], () => {
            const srcRes = activeEndDraft?.handle === 'start'
              ? resolveConnectorEndpoint(activeEndDraft.endpoint, index.entityMap, sizes, graph.representative, liveBoxes)
              : undefined
            const dstRes = activeEndDraft?.handle === 'end'
              ? resolveConnectorEndpoint(activeEndDraft.endpoint, index.entityMap, sizes, graph.representative, liveBoxes)
              : undefined
            const input: Route = {
              ...committed.input,
              sourceId: srcRes ? srcRes.entityId : committed.input.sourceId,
              targetId: dstRes ? dstRes.entityId : committed.input.targetId,
              source: srcRes ? srcRes.box : (srcLive ?? committed.input.source),
              target: dstRes ? dstRes.box : (dstLive ?? committed.input.target),
              sourceEntity: srcRes ? srcRes.entity : committed.input.sourceEntity,
              targetEntity: dstRes ? dstRes.entity : committed.input.targetEntity,
              sourceAnchor: srcRes ? srcRes.anchor : committed.input.sourceAnchor,
              targetAnchor: dstRes ? dstRes.anchor : committed.input.targetAnchor,
              geometry: activeEndDraft && committed.input.geometry?.route && committed.result.vertices
                ? { ...committed.input.geometry, route: routeFrame(committed.result, committed.result.vertices) }
                : previewRouteGeometry(committed.input, srcRes?.box ?? srcLive, dstRes?.box ?? dstLive),
              choice: activeEndDraft ? undefined : committed.result.choice,
            }
            return { input, result: routeConnector(input) }
          })
        : committed
      const editable = canEditConnector(link.id)
      const open = index.openNotes.has(link.id) || interaction.notePreview === link.id
      const edge = reuse(edgeCache, nextEdges, link.id, [
        live, link.style, link.semantics, link.labels, open ? link.notes : undefined,
        link.locked, focused, dim, routing === link.id, editable, open, events,
      ], (): WorkspaceEdge => connectorEdgeView(
        'relationship',
        liveSnapshot,
        live,
        focused,
        false,
        dim,
        routing === link.id,
        editable,
        open,
        events,
        undefined,
        makeDragEndpointHandler(link.id),
      ) as WorkspaceEdge)
      routes.set(link.id, live.input)
      computedRoutes.set(link.id, live.result)
      return [edge]
    })

    const lineEdges = visibleLines.flatMap((line): SceneEdge[] => {
      const committed = plan.plans.get(line.id)
      if (!committed) return []
      const isSelected = selection.has(line.id)
      const focused = !!highlight?.edges.has(line.id)
      const dim = !!highlight && !focused && !isSelected
      const delta = lineDraft && lineDraft.ids.includes(line.id) ? lineDraft.delta : undefined
      const activeEndDraft = endpointDraft?.id === line.id ? endpointDraft : undefined
      const srcEntityId = line.start.kind === 'entity' ? graph.representative(line.start.entityId) : undefined
      const dstEntityId = line.end.kind === 'entity' ? graph.representative(line.end.entityId) : undefined
      const srcLive = srcEntityId && (drag[srcEntityId] || resizeDraft?.id === srcEntityId) ? liveBoxes.get(srcEntityId) : undefined
      const dstLive = dstEntityId && (drag[dstEntityId] || resizeDraft?.id === dstEntityId) ? liveBoxes.get(dstEntityId) : undefined

      let snapshot = lineToConnectorSnapshot(line, index.openNotes)
      if (delta) {
        snapshot = {
          ...snapshot,
          start: snapshot.start.kind === 'free'
            ? { kind: 'free', point: { x: snapshot.start.point.x + delta.x, y: snapshot.start.point.y + delta.y } }
            : snapshot.start,
          end: snapshot.end.kind === 'free'
            ? { kind: 'free', point: { x: snapshot.end.point.x + delta.x, y: snapshot.end.point.y + delta.y } }
            : snapshot.end,
        }
      }
      if (activeEndDraft) {
        snapshot = {
          ...snapshot,
          ...(activeEndDraft.handle === 'start' ? { start: activeEndDraft.endpoint } : { end: activeEndDraft.endpoint }),
        }
      }

      const live = (srcLive || dstLive || delta || activeEndDraft)
        ? reuse(routeCache, nextRoutes, line.id, [committed, srcLive, dstLive, delta, activeEndDraft], () => {
            const srcRes = resolveConnectorEndpoint(snapshot.start, index.entityMap, sizes, graph.representative, liveBoxes)
            const dstRes = resolveConnectorEndpoint(snapshot.end, index.entityMap, sizes, graph.representative, liveBoxes)
            const input: Route = {
              ...committed.input,
              sourceId: srcRes.entityId,
              targetId: dstRes.entityId,
              source: srcRes.box,
              target: dstRes.box,
              sourceEntity: srcRes.entity,
              targetEntity: dstRes.entity,
              sourceAnchor: srcRes.anchor,
              targetAnchor: dstRes.anchor,
              geometry: activeEndDraft && committed.input.geometry?.route && committed.result.vertices
                ? { ...committed.input.geometry, route: routeFrame(committed.result, committed.result.vertices) }
                : previewRouteGeometry(committed.input, srcRes.box, dstRes.box),
              choice: activeEndDraft ? undefined : committed.result.choice,
            }
            return { input, result: routeConnector(input) }
          })
        : committed

      const editable = canEditConnector(line.id)
      const open = index.openNotes.has(line.id) || interaction.notePreview === line.id
      const edge = reuse(edgeCache, nextEdges, line.id, [
        live, line.style, line.semantics, line.labels, open ? line.notes : undefined,
        line.locked, isSelected, focused, dim, routing === line.id, editable, open, events,
      ], (): LineEdge => connectorEdgeView(
        'connector-line',
        snapshot,
        live,
        focused,
        isSelected,
        dim,
        routing === line.id,
        editable,
        open,
        events,
        makeMoveBodyHandler(line.id),
        makeDragEndpointHandler(line.id),
      ) as LineEdge)
      routes.set(line.id, live.input)
      computedRoutes.set(line.id, live.result)
      return [edge]
    })

    const edges = [...lineEdges, ...connectionEdges]

    const findSnapTarget = (
      pointer: Point,
      zoom: number,
      options: { excludedIds?: ReadonlySet<string>; oppositePoint?: Point } = {},
    ): AttachmentCandidate | undefined => {
      const tolerance = 14 / Math.max(0.2, zoom)
      const boxes = plan.connectableIndex.query({ x: pointer.x, y: pointer.y, width: 0, height: 0 }, tolerance)
      const found: AttachmentCandidate[] = []
      for (const box of boxes) {
        const meta = plan.connectableMeta.get(box)
        if (!meta) continue
        if (options.excludedIds?.has(meta.entity.id)) continue
        const liveBox = liveBoxes.get(meta.entity.id) ?? box
        const candidate = evaluateAttachmentCandidate(meta.entity, liveBox, pointer, zoom, meta.order, options.oppositePoint)
        if (candidate) found.push(candidate)
      }
      return pickBestAttachmentCandidate(found)
    }

    nodeCache = nextNodes
    edgeCache = nextEdges
    routeCache = nextRoutes
    return {
      nodes,
      edges,
      graph,
      active,
      routes,
      computedRoutes,
      boxes: liveBoxes,
      connectableBoxes: plan.boxes,
      foreignKeyPorts: index.foreignKeyPorts,
      findSnapTarget,
    }
  }
}

function previewRouteGeometry(input: Route, source?: Box, target?: Box) {
  const delta = sharedRouteTranslation(
    source ? { x: source.x - input.source.x, y: source.y - input.source.y } : { x: 0, y: 0 },
    target ? { x: target.x - input.target.x, y: target.y - input.target.y } : { x: 0, y: 0 },
  )
  return translateRouteGeometry(input.geometry, delta)
}

function connectorEdgeView(
  type: 'relationship' | 'connector-line',
  connector: ConnectorSnapshot,
  route: PlannedRoute,
  focused: boolean,
  selected: boolean,
  dim: boolean,
  editing: boolean,
  editable: boolean,
  open: boolean,
  events: Events,
  moveBody?: LineBodyDragHandler,
  dragEndpoint?: EndpointDragHandler,
): WorkspaceEdge | LineEdge {
  const data: ConnectorEdgeData = {
    ...route.input,
    connector,
    computed: route.result,
    focused,
    selected,
    dim,
    editing,
    editable,
    open,
    select: additive => events.select(connector.id, additive),
    update: value => events.geometry(connector.id, value),
    updateRoute: events.setRouting && ((mode, value) => events.setRouting!(connector.id, mode, value)),
    insertBend: events.insertBend && (point => events.insertBend!(connector.id, point)),
    moveBody,
    dragEndpoint,
  }
  return {
    id: connector.id,
    source: route.input.sourceId ?? connector.id,
    target: route.input.targetId ?? connector.id,
    type,
    zIndex: 1000,
    data,
  } as WorkspaceEdge | LineEdge
}

// Default instance for the benchmark runner. The workspace creates its own per mount.
export const canvasModel = createCanvasProjection()
