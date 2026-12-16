import { getBezierPath, Position } from '@xyflow/react'
import { hierarchy, neighborhood, project, incidentIndex, type Board, type Geometry, type Point } from './domain'
import type { Focus } from './editor-state'
import { cardSize } from './layout'
import type { WorkspaceEdge, WorkspaceNode, HierarchyEdge } from './renderers'
import { parallelLanes, routeRelationship } from './routing'
import { BoxIndex } from './spatial'

type Route = Parameters<typeof routeRelationship>[0]
type GeometryResult = ReturnType<typeof routeRelationship>
type PlannedRoute = { input: Route; result: GeometryResult }
type ProjectedLink = ReturnType<typeof project>[number]
type SceneEdge = WorkspaceEdge | HierarchyEdge
type Events = { collapse: (id: string) => void; select: (id: string) => void; geometry: (id: string, value: Geometry) => void;
  add: (id: string, where: 'child' | 'above' | 'below') => void; reparent: (id: string, parent?: string) => void; label: (id: string) => void }
type Interaction = {
  selected: string[]; focus: Focus | null; source: string | null; routing: string | null;
  notePreview?: string; dragging?: boolean; editingNodes: boolean; drag: Record<string, Point>;
  sizes: Map<string, { width: number; height: number }>;
}
type IndexedBoard = ReturnType<typeof indexBoard>

function indexBoard(board: Board) {
  const graph = hierarchy(board)
  const visible = board.nodes.filter(node => graph.representative(node.id) === node.id)
  const links = project(board, graph)
  return { graph, visible, links, incident: incidentIndex(links),
    linksById: new Map(links.map(link => [link.id, link])),
    collapsed: new Set(board.collapsed),
    openNotes: new Set(board.openNotes) }
}

function sameGeometry(previous: Board, board: Board) {
  return previous.collapsed === board.collapsed &&
    (previous.nodes === board.nodes || (previous.nodes.length === board.nodes.length && previous.nodes.every((node, i) =>
      node.id === board.nodes[i].id && node.position === board.nodes[i].position))) &&
    (previous.connections === board.connections || (previous.connections.length === board.connections.length &&
      previous.connections.every((link, i) => {
        const next = board.connections[i]
        return link === next || (link.id === next.id && link.kind === next.kind && link.source === next.source &&
          link.target === next.target && link.title === next.title && link.style.routing === next.style.routing && link.geometry === next.geometry)
      })))
}

function planRoutes(index: IndexedBoard, sizes: Interaction['sizes']) {
  const boxes = new Map(index.visible.map(node => [node.id, { ...node.position, ...sizes.get(node.id) ?? cardSize }]))
  const obstacles = new BoxIndex()
  const labels = new BoxIndex()
  for (const box of boxes.values()) obstacles.add(box)
  const candidates = index.links.filter(link => link.kind === 'relation')
  const lanes = parallelLanes(candidates)
  const plans = new Map<string, PlannedRoute>()
  for (const link of candidates) {
    const source = boxes.get(link.source)!, target = boxes.get(link.target)!
    const input: Route = {
      link, source, target, lane: lanes.get(link.id) ?? 0, proxy: link.proxy, obstacles: [],
      obstacleAt: point => obstacles.intersects({ ...point, width: 0, height: 0 }, 9, box => box === source || box === target),
      labelAt: box => obstacles.intersects(box, 3) || labels.intersects(box, 3),
    }
    const result = routeRelationship(input)
    // Handles can run a lightweight draft route without depending on a mutable label index.
    const { obstacleAt: _obstacleAt, labelAt: _labelAt, ...draftInput } = input
    void _obstacleAt; void _labelAt
    plans.set(link.id, { input: draftInput, result })
    labels.add(result.labelBox)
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
    const { selected, focus, source, routing, drag, sizes } = interaction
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
    const highlight = focus?.kind === 'node' && plan.boxes.has(focus.id)
      ? neighborhood(focus.id, index.incident.get(focus.id) ?? []) : active
        ? { nodes: new Set([active.source, active.target]), edges: new Set([active.id]) } : null
    const selection = new Set(selected)
    const nextNodes = new Map<string, { input: readonly unknown[]; view: WorkspaceNode }>()
    const nextEdges = new Map<string, { input: readonly unknown[]; view: SceneEdge }>()
    const nextRoutes = new Map<string, { input: readonly unknown[]; view: PlannedRoute }>()
    function reuse<T>(current: Map<string, { input: readonly unknown[]; view: T }>,
      next: Map<string, { input: readonly unknown[]; view: T }>, id: string, input: readonly unknown[], make: () => T) {
      const previous = current.get(id)
      const cached = previous && equal(previous.input, input) ? previous : { input, view: make() }
      next.set(id, cached)
      return cached.view
    }
    const showActions = interaction.editingNodes && !interaction.dragging
    const nodes = visible.map((node): WorkspaceNode => {
      const count = graph.children.get(node.id)?.length ?? 0
      const total = graph.totals.get(node.id) ?? 0
      const collapsed = index.collapsed.has(node.id)
      const dim = !!highlight && !highlight.nodes.has(node.id)
      const focused = !!highlight?.nodes.has(node.id) || source === node.id
      const size = plan.boxes.get(node.id)!
      const position = drag[node.id] ?? node.position
      const selected = selection.has(node.id)
      return reuse(nodeCache, nextNodes, node.id, [node.title, node.color, node.tone, position, size.width, size.height,
        count, total, collapsed, dim, focused, selected, showActions, events], () => ({
        id: node.id, ariaLabel: node.title, type: 'card', zIndex: 3, ...cardSize, position,
        measured: { width: size.width, height: size.height }, selected,
        data: { title: node.title, tone: node.tone, color: node.color, count, total, collapsed, dim, focused,
          toggle: () => events.collapse(node.id), actions: showActions
            ? { add: where => events.add(node.id, where), reparent: parent => events.reparent(node.id, parent) } : undefined },
      }))
    })
    for (const stroke of board.strokes) {
      const position = drag[stroke.id] ?? stroke.position
      const selected = selection.has(stroke.id)
      nodes.push(reuse(nodeCache, nextNodes, stroke.id, [stroke, position, selected, !!highlight], () => ({
        id: stroke.id, type: 'ink', position, width: stroke.width, height: stroke.height,
        selected, data: { stroke, dim: !!highlight },
      })))
    }
    const routes = new Map<string, Route>()
    const edges = links.map(link => {
      const focused = highlight?.edges.has(link.id) ?? false
      const dim = !!highlight && !focused
      if (link.kind === 'hierarchy') {
        const owner = graph.nodes.get(link.source)!, child = graph.nodes.get(link.target)!
        const dx = child.position.x - owner.position.x, dy = child.position.y - owner.position.y
        const [from, to] = Math.abs(dx) >= Math.abs(dy)
          ? (dx >= 0 ? [Position.Right, Position.Left] : [Position.Left, Position.Right])
          : (dy >= 0 ? [Position.Bottom, Position.Top] : [Position.Top, Position.Bottom])
        const start = drag[link.source] ?? owner.position
        const end = drag[link.target] ?? child.position
        const ownerSize = plan.boxes.get(link.source)!, childSize = plan.boxes.get(link.target)!
        return reuse(edgeCache, nextEdges, link.id, [link.source, link.target, link.title, from, to, start, end,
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
            return { ...link, type: 'hierarchy', selectable: false,
              style: { stroke: focused ? '#7da5d4' : owner.color ?? '#535b68', strokeWidth: focused ? 2 : 1.4, opacity: dim ? 0.27 : 1 },
              data: { path, label: { x, y }, title: link.title, focused, edit: () => events.label(link.id) } }
          })
      }
      const committed = plan.plans.get(link.id)!
      const start = drag[link.source], end = drag[link.target]
      const live = start || end ? reuse(routeCache, nextRoutes, link.id, [committed, start, end], () => {
        const input = { ...committed.input, source: start ? { ...committed.input.source, ...start } : committed.input.source,
          target: end ? { ...committed.input.target, ...end } : committed.input.target, choice: committed.result.choice }
        return { input, result: routeRelationship(input) }
      }) : committed
      const open = index.openNotes.has(link.id) || interaction.notePreview === link.id
      const edge = reuse(edgeCache, nextEdges, link.id, [live, link.style, open ? link.notes : undefined,
        focused, dim, routing === link.id, open, events], (): WorkspaceEdge => relationView(link, live, focused, dim, routing === link.id, open, events))
      routes.set(link.id, live.input)
      return edge
    })
    nodeCache = nextNodes; edgeCache = nextEdges; routeCache = nextRoutes
    return { nodes, edges, graph, active, routes }
  }
}

function relationView(link: ProjectedLink, route: PlannedRoute, focused: boolean, dim: boolean, editing: boolean, open: boolean, events: Events): WorkspaceEdge {
  return {
    ...link, type: 'relationship', zIndex: 2,
    data: { ...route.input, link, computed: route.result, focused, dim, editing, open,
      select: () => events.select(link.id), update: value => events.geometry(link.id, value) },
  }
}

// Default instance for the benchmark runner. The workspace creates its own per mount.
export const canvasModel = createCanvasProjection()
