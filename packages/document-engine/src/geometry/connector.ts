import {
  defaultVisualConnectorSemantics,
  getEntityText,
  hierarchy,
  type AnchorSpec,
  type Board,
  type ConnectionLabel,
  type ConnectionSemantics,
  type ConnectorEndpoint,
  type Geometry,
  type LineEntity,
  type Link,
  type LinkStyle,
  type RoutingKind,
  type Size,
  type VisualEntity,
} from '../domain/domain.ts'
import type { BoxIndex } from './spatial.ts'
import { getEntityBounds, type Box } from './geometry.ts'
import {
  add,
  routeBounds,
  routeConnector,
  routeFrame,
  subtract,
  waypointOffsets,
  type AnchorEntityHint,
} from './routing.ts'

export interface ConnectorSnapshot {
  id: string
  representation: 'line' | 'connection'
  kind: 'line' | 'relation' | 'hierarchy'
  start: ConnectorEndpoint
  end: ConnectorEndpoint
  routing: RoutingKind
  style: LinkStyle
  title: string
  notes: string
  category: string
  semantics?: ConnectionSemantics
  labels?: ConnectionLabel[]
  geometry?: Geometry
  parentId?: string
  locked: boolean
  hidden: boolean
  openNote: boolean
}

export function lineToConnectorSnapshot(line: LineEntity, openNotes?: ReadonlySet<string>): ConnectorSnapshot {
  return {
    id: line.id,
    representation: 'line',
    kind: 'line',
    start: line.start,
    end: line.end,
    routing: line.style.routing,
    style: line.style,
    title: line.label ?? '',
    notes: line.notes ?? '',
    category: line.category ?? '',
    ...(line.semantics !== undefined ? { semantics: line.semantics } : {}),
    ...(line.labels !== undefined ? { labels: line.labels } : {}),
    ...(line.geometry !== undefined ? { geometry: line.geometry } : {}),
    ...(line.parentId !== undefined ? { parentId: line.parentId } : {}),
    locked: Boolean(line.locked),
    hidden: Boolean(line.hidden),
    openNote: Boolean(openNotes?.has(line.id)),
  }
}

export function connectionToConnectorSnapshot(link: Link, openNotes?: ReadonlySet<string>): ConnectorSnapshot {
  return {
    id: link.id,
    representation: 'connection',
    kind: link.kind,
    start: {
      kind: 'entity',
      entityId: link.source,
      ...(link.sourceAnchor !== undefined ? { anchor: link.sourceAnchor } : {}),
    },
    end: {
      kind: 'entity',
      entityId: link.target,
      ...(link.targetAnchor !== undefined ? { anchor: link.targetAnchor } : {}),
    },
    routing: link.style.routing,
    style: link.style,
    title: link.title,
    notes: link.notes,
    category: link.category,
    semantics: link.semantics,
    ...(link.labels !== undefined ? { labels: link.labels } : {}),
    ...(link.geometry !== undefined ? { geometry: link.geometry } : {}),
    ...(link.parentId !== undefined ? { parentId: link.parentId } : {}),
    locked: Boolean(link.locked),
    hidden: Boolean(link.hidden),
    openNote: Boolean(openNotes?.has(link.id)),
  }
}

export function getConnector(board: Board, id: string): ConnectorSnapshot | undefined {
  const openNotes = new Set(board.openNotes)
  const link = board.connections.find(edge => edge.id === id)
  if (link) return connectionToConnectorSnapshot(link, openNotes)
  const line = board.entities.find((entity): entity is LineEntity => entity.kind === 'line' && entity.id === id)
  return line ? lineToConnectorSnapshot(line, openNotes) : undefined
}

export function listConnectors(board: Board): ConnectorSnapshot[] {
  const openNotes = new Set(board.openNotes)
  const lines = board.entities
    .filter((entity): entity is LineEntity => entity.kind === 'line')
    .map(line => lineToConnectorSnapshot(line, openNotes))
  const links = board.connections.map(link => connectionToConnectorSnapshot(link, openNotes))
  return [...lines, ...links]
}

export function isEffectiveLocked(
  id: string,
  entityMap: ReadonlyMap<string, VisualEntity>,
  connectionMap?: ReadonlyMap<string, Link>,
): boolean {
  const seen = new Set<string>()
  const item = entityMap.get(id) ?? connectionMap?.get(id)
  if (!item) return false
  if (item.locked) return true
  let cur = item.parentId
  while (cur !== undefined) {
    if (seen.has(cur)) return false
    seen.add(cur)
    const parent = entityMap.get(cur)
    if (!parent) return false
    if (parent.locked) return true
    cur = parent.parentId
  }
  return false
}

export function isEffectiveHidden(
  id: string,
  entityMap: ReadonlyMap<string, VisualEntity>,
  connectionMap?: ReadonlyMap<string, Link>,
): boolean {
  const seen = new Set<string>()
  const item = entityMap.get(id) ?? connectionMap?.get(id)
  if (!item) return false
  if (item.hidden) return true
  let cur = item.parentId
  while (cur !== undefined) {
    if (seen.has(cur)) return false
    seen.add(cur)
    const parent = entityMap.get(cur)
    if (!parent) return false
    if (parent.hidden) return true
    cur = parent.parentId
  }
  return false
}

export interface ResolvedEndpoint {
  box: Box
  entity?: AnchorEntityHint
  entityId?: string
  anchor?: AnchorSpec
  proxy: boolean
}

export function resolveConnectorEndpoint(
  endpoint: ConnectorEndpoint,
  entityMap: ReadonlyMap<string, VisualEntity>,
  sizes?: ReadonlyMap<string, Size>,
  representativeFn?: (id: string) => string,
  liveBoxes?: ReadonlyMap<string, Box>,
): ResolvedEndpoint {
  if (endpoint.kind === 'free') {
    return {
      box: { x: endpoint.point.x, y: endpoint.point.y, width: 0, height: 0 },
      proxy: false,
    }
  }
  const repId = representativeFn ? representativeFn(endpoint.entityId) : endpoint.entityId
  const proxy = repId !== endpoint.entityId
  const target = entityMap.get(repId) ?? entityMap.get(endpoint.entityId)
  if (!target) {
    return { box: { x: 0, y: 0, width: 0, height: 0 }, entityId: endpoint.entityId, proxy }
  }
  const live = liveBoxes?.get(repId) ?? liveBoxes?.get(endpoint.entityId)
  const box = live ?? getEntityBounds(target, sizes?.get(target.id))
  return {
    box,
    entity: target,
    entityId: repId,
    anchor: proxy ? undefined : endpoint.anchor,
    proxy,
  }
}

export function routeConnectorSnapshot(
  connector: Pick<
    ConnectorSnapshot,
    'id' | 'start' | 'end' | 'style' | 'title' | 'labels' | 'geometry'
  >,
  entityMap: ReadonlyMap<string, VisualEntity>,
  options: {
    sizes?: ReadonlyMap<string, Size>
    representative?: (id: string) => string
    liveBoxes?: ReadonlyMap<string, Box>
    lane?: number
    obstacleIndex?: BoxIndex
    labelAt?: (box: Box) => boolean
  } = {},
) {
  const src = resolveConnectorEndpoint(
    connector.start,
    entityMap,
    options.sizes,
    options.representative,
    options.liveBoxes,
  )
  const dst = resolveConnectorEndpoint(
    connector.end,
    entityMap,
    options.sizes,
    options.representative,
    options.liveBoxes,
  )
  const proxy = src.proxy || dst.proxy
  const index = options.obstacleIndex
  const exclude = (box: Box) => box === src.box || box === dst.box
  const result = routeConnector({
    id: connector.id,
    sourceId: src.entityId,
    targetId: dst.entityId,
    source: src.box,
    target: dst.box,
    sourceEntity: src.entity,
    targetEntity: dst.entity,
    sourceAnchor: src.anchor,
    targetAnchor: dst.anchor,
    style: connector.style,
    title: connector.title,
    labels: connector.labels,
    geometry: connector.geometry,
    lane: options.lane ?? 0,
    proxy,
    obstacles: index?.query(routeBounds(src.box, dst.box), 280).filter(box => !exclude(box)) ?? [],
    obstacleSegment: index && ((box, clearance) => index.intersects(box, clearance, exclude)),
    labelAt: options.labelAt,
  })
  return { src, dst, proxy, result }
}

export function rebaseConnectorGeometry(
  board: Board,
  prev: Pick<ConnectorSnapshot, 'id' | 'start' | 'end' | 'style' | 'title' | 'labels' | 'geometry'>,
  nextStart: ConnectorEndpoint,
  nextEnd: ConnectorEndpoint,
): Geometry | undefined {
  const g = prev.geometry
  if (!g) return undefined
  const hasAny = g.route !== undefined || g.control !== undefined || (g.waypoints?.length ?? 0) > 0 || g.label !== undefined || g.note !== undefined
  if (!hasAny) return undefined

  const entityMap = new Map(board.entities.map(entity => [entity.id, entity]))
  const graph = hierarchy(board)
  const before = routeConnectorSnapshot(prev, entityMap, { representative: graph.representative })
  const currentRoute = g.route && !before.proxy && before.result.vertices && before.result.vertices.length >= 2
    ? routeFrame(before.result, before.result.vertices) : g.route
  const afterBase = routeConnectorSnapshot(
    { ...prev, start: nextStart, end: nextEnd, geometry: currentRoute ? { route: currentRoute } : undefined },
    entityMap,
    { representative: graph.representative },
  )

  const rebased: Geometry = {}
  if (currentRoute) {
    const vertices = afterBase.result.vertices
    rebased.route = !before.proxy && !afterBase.proxy && vertices && vertices.length >= 2 && vertices.length <= 256
      ? routeFrame(afterBase.result, vertices) : g.route
  }
  if (g.control !== undefined) {
    const worldControl = add(before.result.baseline, g.control)
    rebased.control = subtract(worldControl, afterBase.result.baseline)
  }
  if (g.waypoints?.length) {
    const worldWaypoints = before.result.waypoints
    rebased.waypoints = waypointOffsets(worldWaypoints, afterBase.src.box, afterBase.dst.box)
  }
  if (g.label !== undefined) {
    const worldLabel = add(before.result.labelBase, g.label)
    rebased.label = subtract(worldLabel, afterBase.result.labelBase)
  }
  if (g.note !== undefined) {
    const worldNote = add(before.result.noteBase, g.note)
    rebased.note = subtract(worldNote, afterBase.result.noteBase)
  }
  return rebased
}

export function lineToConnection(
  line: LineEntity,
  source: string,
  target: string,
  sourceAnchor?: AnchorSpec,
  targetAnchor?: AnchorSpec,
  rebasedGeometry?: Geometry,
): Link {
  const geometry = rebasedGeometry !== undefined ? rebasedGeometry : line.geometry
  return {
    id: line.id,
    source,
    target,
    ...(sourceAnchor !== undefined ? { sourceAnchor } : {}),
    ...(targetAnchor !== undefined ? { targetAnchor } : {}),
    kind: 'relation',
    title: line.label ?? '',
    notes: line.notes ?? '',
    category: line.category ?? '',
    semantics: line.semantics ? { ...line.semantics } : { ...defaultVisualConnectorSemantics },
    style: { ...line.style },
    ...(line.labels !== undefined ? { labels: line.labels } : {}),
    ...(geometry !== undefined ? { geometry } : {}),
    ...(line.parentId !== undefined ? { parentId: line.parentId } : {}),
    ...(line.locked !== undefined ? { locked: line.locked } : {}),
    ...(line.hidden !== undefined ? { hidden: line.hidden } : {}),
  }
}

export function connectionToLine(
  link: Link,
  start: ConnectorEndpoint,
  end: ConnectorEndpoint,
  rebasedGeometry?: Geometry,
): LineEntity {
  const geometry = rebasedGeometry !== undefined ? rebasedGeometry : link.geometry
  return {
    id: link.id,
    kind: 'line',
    start,
    end,
    ...(link.title !== '' ? { label: link.title } : {}),
    ...(link.notes !== '' ? { notes: link.notes } : {}),
    ...(link.category !== '' ? { category: link.category } : {}),
    semantics: { ...link.semantics },
    ...(link.labels !== undefined ? { labels: link.labels } : {}),
    style: { ...link.style },
    ...(geometry !== undefined ? { geometry } : {}),
    ...(link.parentId !== undefined ? { parentId: link.parentId } : {}),
    ...(link.locked !== undefined ? { locked: link.locked } : {}),
    ...(link.hidden !== undefined ? { hidden: link.hidden } : {}),
  }
}

export function connectorDisplayName(connector: ConnectorSnapshot, entities: ReadonlyMap<string, VisualEntity>): string {
  if (connector.title.trim()) return connector.title.trim()
  const srcName = connector.start.kind === 'entity'
    ? (entities.get(connector.start.entityId) ? getEntityText(entities.get(connector.start.entityId)!) || connector.start.entityId : connector.start.entityId)
    : 'canvas'
  const dstName = connector.end.kind === 'entity'
    ? (entities.get(connector.end.entityId) ? getEntityText(entities.get(connector.end.entityId)!) || connector.end.entityId : connector.end.entityId)
    : 'canvas'
  return `${srcName} → ${dstName}`
}
