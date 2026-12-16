import { getBezierPath, Position } from '@xyflow/react'
import {
  getEntityText,
  hierarchy,
  incidentIndex,
  isConnectableEntity,
  isHierarchyParticipant,
  neighborhood,
  project,
  type Board,
  type Geometry,
  type Point,
  type Size,
} from './domain'
import type { Focus } from './editor-state'
import { getEntityBounds } from './geometry'
import { cardSize } from './layout'
import type {
  HierarchyEdge,
  LineAdjustHandler,
  ResizeHandler,
  WorkspaceEdge,
  WorkspaceNode,
} from './renderers'
import { parallelLanes, routeRelationship } from './routing'
import { BoxIndex } from './spatial'

type Route = Parameters<typeof routeRelationship>[0]
type GeometryResult = ReturnType<typeof routeRelationship>
type PlannedRoute = { input: Route; result: GeometryResult }
type ProjectedLink = ReturnType<typeof project>[number]
type SceneEdge = WorkspaceEdge | HierarchyEdge
type Events = {
  collapse: (id: string) => void
  select: (id: string) => void
  geometry: (id: string, value: Geometry) => void
  add: (id: string, where: 'child' | 'above' | 'below') => void
  reparent: (id: string, parent?: string) => void
  label: (id: string) => void
  resize?: (id: string, pos: Point, size: Size, finish?: boolean, cancel?: boolean) => void
  adjustLine?: (id: string, start: Point, end: Point, finish?: boolean, cancel?: boolean) => void
}
type Interaction = {
  selected: string[]
  focus: Focus | null
  source: string | null
  routing: string | null
  notePreview?: string
  dragging?: boolean
  editingNodes: boolean
  drag: Record<string, Point>
  resizeDraft?: { id: string; position: Point; size: Size } | null
  lineDraft?: { id: string; position: Point; end: Point } | null
  sizes: Map<string, Size>
}
type IndexedBoard = ReturnType<typeof indexBoard>

function indexBoard(board: Board) {
  const graph = hierarchy(board)
  const visible = board.entities.filter(entity =>
    !isHierarchyParticipant(entity) || graph.representative(entity.id) === entity.id)
  const links = project(board, graph)
  return {
    graph,
    visible,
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
      if (entity.id !== next.id || entity.kind !== next.kind || entity.position !== next.position) return false
      if ('size' in entity && 'size' in next && entity.size !== next.size) return false
      if (entity.kind === 'shape' && next.kind === 'shape' &&
          (entity.shape !== next.shape || entity.style.cornerRadius !== next.style.cornerRadius)) return false
      return true
    }))) &&
    (previous.connections === board.connections || (previous.connections.length === board.connections.length &&
      previous.connections.every((link, i) => {
        const next = board.connections[i]
        return link === next || (link.id === next.id && link.kind === next.kind && link.source === next.source &&
          link.target === next.target && link.title === next.title && link.style.routing === next.style.routing &&
          link.geometry === next.geometry && link.labels === next.labels)
      })))
}

function planRoutes(index: IndexedBoard, sizes: Interaction['sizes']) {
  const boxes = new Map<string, ReturnType<typeof getEntityBounds>>()
  const obstacles = new BoxIndex()
  const labels = new BoxIndex()

  for (const entity of index.visible) {
    if (!isConnectableEntity(entity) && entity.kind !== 'freehand') continue
    const box = getEntityBounds(entity, sizes.get(entity.id) ?? cardSize)
    boxes.set(entity.id, box)
    if (entity.kind !== 'container') obstacles.add(box)
  }

  const candidates = index.links.filter(link => link.kind === 'relation')
  const lanes = parallelLanes(candidates)
  const plans = new Map<string, PlannedRoute>()
  for (const link of candidates) {
    const source = boxes.get(link.source)
    const target = boxes.get(link.target)
    if (!source || !target) continue
    const sourceEntity = index.graph.entities.get(link.source)
    const targetEntity = index.graph.entities.get(link.target)
    const input: Route = {
      link,
      source,
      target,
      sourceEntity,
      targetEntity,
      lane: lanes.get(link.id) ?? 0,
      proxy: link.proxy,
      obstacles: [],
      obstacleAt: point => obstacles.intersects({ ...point, width: 0, height: 0 }, 9, box => box === source || box === target),
      labelAt: box => obstacles.intersects(box, 3) || labels.intersects(box, 3),
    }
    const result = routeRelationship(input)
    const { obstacleAt: _obstacleAt, labelAt: _labelAt, ...draftInput } = input
    void _obstacleAt; void _labelAt
    plans.set(link.id, { input: draftInput, result })
    if (link.title.trim().length > 0) labels.add(result.labelBox)
    for (const extra of result.extraLabels) labels.add(extra.box)
  }
  return { boxes, plans }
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
    const { selected, focus, source, routing, drag, resizeDraft, lineDraft, sizes } = interaction
    if (indexedBoard !== board) {
      index = indexBoard(board)
      indexedBoard = board
    }
    if (!geometryBoard || !sameGeometry(geometryBoard, board) || !stableSizes(measured, sizes)) {
      plan = planRoutes(index, sizes)
      measured = sizes
    }
    geometryBoard = board
    const { graph, visible, links } = index
    const active = focus?.kind === 'edge' ? index.linksById.get(focus.id) : undefined
    const highlight = focus?.kind === 'node' && graph.entities.has(focus.id)
      ? neighborhood(focus.id, index.incident.get(focus.id) ?? []) : active
        ? { nodes: new Set([active.source, active.target]), edges: new Set([active.id]) } : null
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
    const makeLineAdjustHandler = (id: string): LineAdjustHandler | undefined =>
      events.adjustLine ? (start, end, finish, cancel) => events.adjustLine!(id, start, end, finish, cancel) : undefined

    const liveBoxes = new Map<string, ReturnType<typeof getEntityBounds>>()
    const nodes = visible.map((entity): WorkspaceNode => {
      const dim = !!highlight && !highlight.nodes.has(entity.id)
      const focused = !!highlight?.nodes.has(entity.id) || source === entity.id
      const isSelected = selection.has(entity.id)

      if (entity.kind === 'mindmap') {
        const count = graph.children.get(entity.id)?.length ?? 0
        const total = graph.totals.get(entity.id) ?? 0
        const collapsed = index.collapsed.has(entity.id)
        const size = plan.boxes.get(entity.id) ?? cardSize
        const position = drag[entity.id] ?? entity.position
        liveBoxes.set(entity.id, { ...position, width: size.width, height: size.height })
        return reuse(nodeCache, nextNodes, entity.id, [
          entity.title, entity.color, entity.tone, position, size.width, size.height,
          count, total, collapsed, dim, focused, isSelected, showActions, events,
        ], () => ({
          id: entity.id,
          ariaLabel: entity.title,
          type: 'card',
          zIndex: 3,
          ...cardSize,
          position,
          measured: { width: size.width, height: size.height },
          selected: isSelected,
          data: {
            title: entity.title,
            tone: entity.tone,
            color: entity.color,
            count,
            total,
            collapsed,
            dim,
            focused,
            toggle: () => events.collapse(entity.id),
            actions: showActions
              ? { add: where => events.add(entity.id, where), reparent: parent => events.reparent(entity.id, parent) }
              : undefined,
          },
        }))
      }

      if (entity.kind === 'freehand') {
        const position = drag[entity.id] ?? entity.position
        return reuse(nodeCache, nextNodes, entity.id, [entity, position, isSelected, !!highlight], () => ({
          id: entity.id,
          type: 'ink',
          zIndex: 2,
          position,
          width: entity.size.width,
          height: entity.size.height,
          selected: isSelected,
          data: { stroke: entity, dim: !!highlight },
        }))
      }

      if (entity.kind === 'line') {
        const activeLine = lineDraft?.id === entity.id
          ? { ...entity, position: lineDraft.position, end: lineDraft.end }
          : entity
        const baseBounds = getEntityBounds(activeLine)
        const dragged = drag[entity.id]
        const dx = dragged ? dragged.x - baseBounds.x : 0
        const dy = dragged ? dragged.y - baseBounds.y : 0
        const finalEntity = dx || dy
          ? {
              ...activeLine,
              position: { x: activeLine.position.x + dx, y: activeLine.position.y + dy },
              end: { x: activeLine.end.x + dx, y: activeLine.end.y + dy },
            }
          : activeLine
        const bounds = getEntityBounds(finalEntity)
        return reuse(nodeCache, nextNodes, entity.id, [
          finalEntity, bounds.x, bounds.y, bounds.width, bounds.height, isSelected, dim, focused, events.adjustLine,
        ], () => ({
          id: entity.id,
          ariaLabel: entity.label || 'Line',
          type: 'line',
          zIndex: 2,
          position: { x: bounds.x, y: bounds.y },
          width: bounds.width,
          height: bounds.height,
          selected: isSelected,
          data: {
            entity: finalEntity,
            dim,
            focused,
            adjust: makeLineAdjustHandler(entity.id),
          },
        }))
      }

      const activeResize = resizeDraft?.id === entity.id ? resizeDraft : undefined
      const position = drag[entity.id] ?? activeResize?.position ?? entity.position
      const size = activeResize?.size ?? entity.size
      liveBoxes.set(entity.id, { ...position, width: size.width, height: size.height })

      const common = {
        id: entity.id,
        ariaLabel: getEntityText(entity) || entity.kind,
        position,
        width: size.width,
        height: size.height,
        selected: isSelected,
      }

      if (entity.kind === 'shape') {
        return reuse(nodeCache, nextNodes, entity.id, [
          entity, position, size, dim, focused, isSelected, events.resize,
        ], () => ({
          ...common,
          type: 'shape',
          zIndex: 3,
          data: {
            entity: activeResize ? { ...entity, position } : entity,
            size,
            dim,
            focused,
            resize: makeResizeHandler(entity.id),
          },
        }))
      }

      if (entity.kind === 'text') {
        return reuse(nodeCache, nextNodes, entity.id, [
          entity, position, size, dim, focused, isSelected, events.resize,
        ], () => ({
          ...common,
          type: 'text',
          zIndex: 3,
          data: {
            entity: activeResize ? { ...entity, position } : entity,
            size,
            dim,
            focused,
            resize: makeResizeHandler(entity.id),
          },
        }))
      }

      if (entity.kind === 'sticky') {
        return reuse(nodeCache, nextNodes, entity.id, [
          entity, position, size, dim, focused, isSelected, events.resize,
        ], () => ({
          ...common,
          type: 'sticky',
          zIndex: 3,
          data: {
            entity: activeResize ? { ...entity, position } : entity,
            size,
            dim,
            focused,
            resize: makeResizeHandler(entity.id),
          },
        }))
      }

      if (entity.kind === 'icon') {
        return reuse(nodeCache, nextNodes, entity.id, [
          entity, position, size, dim, focused, isSelected, events.resize,
        ], () => ({
          ...common,
          type: 'icon',
          zIndex: 3,
          data: {
            entity: activeResize ? { ...entity, position } : entity,
            size,
            dim,
            focused,
            resize: makeResizeHandler(entity.id),
          },
        }))
      }

      // Container entity renders behind foreground primitives
      return reuse(nodeCache, nextNodes, entity.id, [
        entity, position, size, dim, focused, isSelected, events.resize,
      ], () => ({
        ...common,
        type: 'container',
        zIndex: 0,
        data: {
          entity: activeResize ? { ...entity, position } : entity,
          size,
          dim,
          focused,
          resize: makeResizeHandler(entity.id),
        },
      }))
    })

    const routes = new Map<string, Route>()
    const edges = links.flatMap((link): SceneEdge[] => {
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
      const srcLive = (drag[link.source] || resizeDraft?.id === link.source) ? liveBoxes.get(link.source) : undefined
      const dstLive = (drag[link.target] || resizeDraft?.id === link.target) ? liveBoxes.get(link.target) : undefined
      const live = srcLive || dstLive
        ? reuse(routeCache, nextRoutes, link.id, [committed, srcLive, dstLive], () => {
            const input = {
              ...committed.input,
              source: srcLive ?? committed.input.source,
              target: dstLive ?? committed.input.target,
              choice: committed.result.choice,
            }
            return { input, result: routeRelationship(input) }
          })
        : committed
      const open = index.openNotes.has(link.id) || interaction.notePreview === link.id
      const edge = reuse(edgeCache, nextEdges, link.id, [
        live, link.style, link.semantics, link.labels, open ? link.notes : undefined,
        focused, dim, routing === link.id, open, events,
      ], (): WorkspaceEdge => relationView(link, live, focused, dim, routing === link.id, open, events))
      routes.set(link.id, live.input)
      return [edge]
    })

    nodeCache = nextNodes
    edgeCache = nextEdges
    routeCache = nextRoutes
    return { nodes, edges, graph, active, routes }
  }
}

function relationView(
  link: ProjectedLink,
  route: PlannedRoute,
  focused: boolean,
  dim: boolean,
  editing: boolean,
  open: boolean,
  events: Events,
): WorkspaceEdge {
  return {
    ...link,
    type: 'relationship',
    zIndex: 2,
    data: {
      ...route.input,
      link,
      computed: route.result,
      focused,
      dim,
      editing,
      open,
      select: () => events.select(link.id),
      update: value => events.geometry(link.id, value),
    },
  }
}

// Default instance for the benchmark runner. The workspace creates its own per mount.
export const canvasModel = createCanvasProjection()
