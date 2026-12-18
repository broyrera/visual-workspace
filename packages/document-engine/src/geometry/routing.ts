import { normalizeRoute, rebaseRoute, repairRouteEndpoints, routeSegments } from './editable-route.ts'
import { automaticOrthogonalRoute, oppositeDirection, type CardinalDirection } from './obstacle-route.ts'
export * from './editable-route.ts'
import type { CustomConnectionPort, EditableRoute } from '../domain/entities.ts'
import type { AnchorSpec, ConnectionLabel, Link, LinkStyle, Point, ShapeKind, VisualEntity } from '../domain/domain.ts'
import { boxCenter, getBoxAnchor, getConnectionAnchor, type Box } from './geometry.ts'
import { estimateEdgeLabelSize, overlaps, padBox } from './viewport.ts'

export type { Box }
export const add = (a: Point, b: Point) => ({ x: a.x + b.x, y: a.y + b.y })
export const subtract = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y })
const scale = (a: Point, n: number) => ({ x: a.x * n, y: a.y * n })
const mix = (a: Point, b: Point, t: number) => add(scale(a, 1 - t), scale(b, t))
const coordinates = (p: Point) => `${p.x} ${p.y}`
const inside = (point: Point, box: Box, pad = 9) =>
  point.x > box.x - pad && point.x < box.x + box.width + pad &&
  point.y > box.y - pad && point.y < box.y + box.height + pad

export type AnchorEntityHint = Pick<VisualEntity, 'kind'> & {
  shape?: ShapeKind
  style?: unknown
  ports?: CustomConnectionPort[]
  semanticType?: string
  data?: Record<string, unknown>
}

function resolveAnchor(
  entity: AnchorEntityHint | undefined,
  box: Box,
  toward: Point,
  anchor?: AnchorSpec,
): Point {
  if (box.width <= 0 || box.height <= 0) return boxCenter(box)
  return entity ? getConnectionAnchor(entity, box, toward, anchor) : getBoxAnchor(box, toward)
}

function samplePointAt(samples: Point[], t: number): { point: Point; tangent: Point } {
  if (!samples.length) return { point: { x: 0, y: 0 }, tangent: { x: 1, y: 0 } }
  if (samples.length === 1) return { point: samples[0], tangent: { x: 1, y: 0 } }
  const clamped = Math.max(0, Math.min(1, t))
  const scaled = clamped * (samples.length - 1)
  const idx = Math.min(samples.length - 2, Math.floor(scaled))
  const localT = scaled - idx
  const p0 = samples[idx]
  const p1 = samples[idx + 1]
  const rawTan = subtract(p1, p0)
  return {
    point: mix(p0, p1, localT),
    tangent: Math.hypot(rawTan.x, rawTan.y) > 1e-6 ? rawTan : { x: 1, y: 0 },
  }
}

export type RouteChoice = { extra: number; vertical: boolean; detour: boolean; side: number; labelIndex: number }

export type ConnectorRouteInput = {
  id: string
  sourceId?: string
  targetId?: string
  source: Box
  target: Box
  sourceEntity?: AnchorEntityHint
  targetEntity?: AnchorEntityHint
  sourceAnchor?: AnchorSpec
  targetAnchor?: AnchorSpec
  style: LinkStyle
  title: string
  labels?: ConnectionLabel[]
  geometry?: Link['geometry']
  lane: number
  proxy: boolean
  obstacles: Box[]
  labelsBoxes?: Box[]
  choice?: RouteChoice
  obstacleSegment?: (box: Box, clearance: number) => boolean
  obstacleAt?: (point: Point) => boolean
  labelAt?: (box: Box) => boolean
}

type RouteInput = {
  link: Link
  source: Box
  target: Box
  sourceEntity?: AnchorEntityHint
  targetEntity?: AnchorEntityHint
  lane: number
  proxy: boolean
  obstacles: Box[]
  labels?: Box[]
  choice?: RouteChoice
  obstacleSegment?: (box: Box, clearance: number) => boolean
  obstacleAt?: (point: Point) => boolean
  labelAt?: (box: Box) => boolean
}

function roundedElbowPath(polyline: Point[], radius = 8): string {
  if (polyline.length < 3) return 'M ' + polyline.map(coordinates).join(' L ')
  const parts = [`M ${coordinates(polyline[0])}`]
  for (let i = 1; i < polyline.length - 1; i++) {
    const prev = polyline[i - 1], curr = polyline[i], next = polyline[i + 1]
    const len1 = Math.hypot(curr.x - prev.x, curr.y - prev.y)
    const len2 = Math.hypot(next.x - curr.x, next.y - curr.y)
    const r = Math.min(radius, len1 / 2, len2 / 2)
    if (r < 1.5) {
      parts.push(`L ${coordinates(curr)}`)
      continue
    }
    const p1 = { x: curr.x - ((curr.x - prev.x) / len1) * r, y: curr.y - ((curr.y - prev.y) / len1) * r }
    const p2 = { x: curr.x + ((next.x - curr.x) / len2) * r, y: curr.y + ((next.y - curr.y) / len2) * r }
    parts.push(`L ${coordinates(p1)} Q ${coordinates(curr)} ${coordinates(p2)}`)
  }
  parts.push(`L ${coordinates(polyline[polyline.length - 1])}`)
  return parts.join(' ')
}

function hasBoxSize(box: Box): boolean {
  return box.width > 0 && box.height > 0
}

function nearestEdgeDirection(nx: number, ny: number): CardinalDirection {
  const distances: Array<[CardinalDirection, number]> = [
    ['W', Math.abs(nx)],
    ['E', Math.abs(1 - nx)],
    ['N', Math.abs(ny)],
    ['S', Math.abs(1 - ny)],
  ]
  distances.sort((u, v) => u[1] - v[1])
  return distances[0][0]
}

function resolveFixedDirection(
  entity: AnchorEntityHint | undefined,
  box: Box,
  anchor: AnchorSpec | undefined,
  resolvedPoint: Point,
): CardinalDirection | undefined {
  if (!hasBoxSize(box) || !anchor) return undefined
  if (anchor.mode === 'port') {
    const port = entity?.ports?.find(item => item.id === anchor.portId)
    if (port) {
      if (port.position.mode === 'perimeter') {
        return port.position.edge === 'top' ? 'N'
          : port.position.edge === 'right' ? 'E'
          : port.position.edge === 'bottom' ? 'S'
          : 'W'
      }
      return nearestEdgeDirection(port.position.x, port.position.y)
    }
    return resolvedPoint.x <= box.x + box.width / 2 ? 'W' : 'E'
  }
  if (anchor.mode === 'perimeter') {
    return nearestEdgeDirection(anchor.nx, anchor.ny)
  }
  return undefined
}

function faceAnchorPoint(
  entity: AnchorEntityHint | undefined,
  box: Box,
  dir: CardinalDirection,
  lane: number,
): Point {
  if (!hasBoxSize(box)) return boxCenter(box)
  const center = boxCenter(box)
  const spread = (span: number, centerCoord: number, origin: number) => {
    if (lane === 0 || span <= 24) return centerCoord
    const min = origin + span * 0.25
    const max = origin + span * 0.75
    return Math.max(min, Math.min(max, centerCoord + lane))
  }
  const target: Point = dir === 'N' ? { x: spread(box.width, center.x, box.x), y: box.y }
    : dir === 'S' ? { x: spread(box.width, center.x, box.x), y: box.y + box.height }
    : dir === 'E' ? { x: box.x + box.width, y: spread(box.height, center.y, box.y) }
    : { x: box.x, y: spread(box.height, center.y, box.y) }
  return resolveAnchor(entity, box, target)
}

function pickFreeBoxDirection(point: Point, box: Box): CardinalDirection {
  const center = boxCenter(box)
  const gapRight = box.x - point.x
  const gapLeft = point.x - (box.x + box.width)
  const gapDown = box.y - point.y
  const gapUp = point.y - (box.y + box.height)
  const insideY = point.y >= box.y - 12 && point.y <= box.y + box.height + 12
  const insideX = point.x >= box.x - 12 && point.x <= box.x + box.width + 12
  if (insideY && (gapRight > 0 || gapLeft > 0)) return point.x <= center.x ? 'W' : 'E'
  if (insideX && (gapDown > 0 || gapUp > 0)) return point.y <= center.y ? 'N' : 'S'
  const gapX = Math.max(gapRight, gapLeft)
  const gapY = Math.max(gapDown, gapUp)
  if (gapX >= gapY) return point.x <= center.x ? 'W' : 'E'
  return point.y <= center.y ? 'N' : 'S'
}

function pickComplementaryDirection(
  fixedDir: CardinalDirection,
  fixedBox: Box,
  fixedPoint: Point,
  otherBox: Box,
): CardinalDirection {
  const otherCenter = boxCenter(otherBox)
  const dx = otherCenter.x - fixedPoint.x
  const dy = otherCenter.y - fixedPoint.y
  if (fixedDir === 'E') {
    if (otherBox.x >= fixedPoint.x + 28) {
      if (otherBox.y >= fixedPoint.y + 28 && dx <= 2.5 * dy) return 'N'
      if (otherBox.y + otherBox.height <= fixedPoint.y - 28 && dx <= 2.5 * Math.abs(dy)) return 'S'
      return 'W'
    }
    if (otherBox.y >= fixedBox.y + fixedBox.height + 24) return 'N'
    if (otherBox.y + otherBox.height <= fixedBox.y - 24) return 'S'
    return 'E'
  }
  if (fixedDir === 'W') {
    if (otherBox.x + otherBox.width <= fixedPoint.x - 28) {
      if (otherBox.y >= fixedPoint.y + 28 && Math.abs(dx) <= 2.5 * dy) return 'N'
      if (otherBox.y + otherBox.height <= fixedPoint.y - 28 && Math.abs(dx) <= 2.5 * Math.abs(dy)) return 'S'
      return 'E'
    }
    if (otherBox.y >= fixedBox.y + fixedBox.height + 24) return 'N'
    if (otherBox.y + otherBox.height <= fixedBox.y - 24) return 'S'
    return 'W'
  }
  if (fixedDir === 'S') {
    if (otherBox.y >= fixedPoint.y + 28) {
      if (otherBox.x >= fixedPoint.x + 28 && dy <= 2.5 * dx) return 'W'
      if (otherBox.x + otherBox.width <= fixedPoint.x - 28 && dy <= 2.5 * Math.abs(dx)) return 'E'
      return 'N'
    }
    if (otherBox.x >= fixedBox.x + fixedBox.width + 24) return 'W'
    if (otherBox.x + otherBox.width <= fixedBox.x - 24) return 'E'
    return 'S'
  }
  // fixedDir === 'N'
  if (otherBox.y + otherBox.height <= fixedPoint.y - 28) {
    if (otherBox.x >= fixedPoint.x + 28 && Math.abs(dy) <= 2.5 * dx) return 'W'
    if (otherBox.x + otherBox.width <= fixedPoint.x - 28 && Math.abs(dy) <= 2.5 * Math.abs(dx)) return 'E'
    return 'S'
  }
  if (otherBox.x >= fixedBox.x + fixedBox.width + 24) return 'W'
  if (otherBox.x + otherBox.width <= fixedBox.x - 24) return 'E'
  return 'N'
}

function chooseOrthogonalDirections(
  source: Box,
  target: Box,
  fixedDirA: CardinalDirection | undefined,
  fixedDirB: CardinalDirection | undefined,
  fixedPointA: Point | undefined,
  fixedPointB: Point | undefined,
  lane: number,
): { dirA?: CardinalDirection; dirB?: CardinalDirection } {
  const sHas = hasBoxSize(source)
  const tHas = hasBoxSize(target)
  if (!sHas && !tHas) return {}
  if (!sHas && tHas) {
    return { dirB: fixedDirB ?? pickFreeBoxDirection(boxCenter(source), target) }
  }
  if (sHas && !tHas) {
    return { dirA: fixedDirA ?? pickFreeBoxDirection(boxCenter(target), source) }
  }
  if (fixedDirA && fixedDirB) return { dirA: fixedDirA, dirB: fixedDirB }
  if (fixedDirA && !fixedDirB) {
    return { dirA: fixedDirA, dirB: pickComplementaryDirection(fixedDirA, source, fixedPointA ?? boxCenter(source), target) }
  }
  if (!fixedDirA && fixedDirB) {
    return { dirA: pickComplementaryDirection(fixedDirB, target, fixedPointB ?? boxCenter(target), source), dirB: fixedDirB }
  }

  const sc = boxCenter(source)
  const tc = boxCenter(target)
  const dx = tc.x - sc.x
  const dy = tc.y - sc.y
  const gapRight = target.x - (source.x + source.width)
  const gapLeft = source.x - (target.x + target.width)
  const gapDown = target.y - (source.y + source.height)
  const gapUp = source.y - (target.y + target.height)
  const overlapX = gapRight < 0 && gapLeft < 0
  const overlapY = gapDown < 0 && gapUp < 0

  if (overlapY && !overlapX) {
    const dirA: CardinalDirection = dx >= 0 ? 'E' : 'W'
    return { dirA, dirB: oppositeDirection(dirA) }
  }
  if (overlapX && !overlapY) {
    const dirA: CardinalDirection = dy >= 0 ? 'S' : 'N'
    return { dirA, dirB: oppositeDirection(dirA) }
  }
  if (overlapX && overlapY) {
    const normX = Math.abs(dx) / Math.max(1, source.width + target.width)
    const normY = Math.abs(dy) / Math.max(1, source.height + target.height)
    const dirA: CardinalDirection = normX >= normY ? (dx >= 0 ? 'E' : 'W') : (dy >= 0 ? 'S' : 'N')
    return { dirA, dirB: oppositeDirection(dirA) }
  }

  const gapX = Math.max(gapRight, gapLeft)
  const gapY = Math.max(gapDown, gapUp)
  if (gapX >= 28 && gapY >= 28 && lane === 0) {
    if (Math.abs(dx) > 2.5 * Math.abs(dy)) {
      const dirA: CardinalDirection = dx >= 0 ? 'E' : 'W'
      return { dirA, dirB: oppositeDirection(dirA) }
    }
    if (Math.abs(dy) > 2.5 * Math.abs(dx)) {
      const dirA: CardinalDirection = dy >= 0 ? 'S' : 'N'
      return { dirA, dirB: oppositeDirection(dirA) }
    }
    if (Math.abs(dx) >= Math.abs(dy)) {
      return { dirA: dx >= 0 ? 'E' : 'W', dirB: dy >= 0 ? 'N' : 'S' }
    }
    return { dirA: dy >= 0 ? 'S' : 'N', dirB: dx >= 0 ? 'W' : 'E' }
  }

  if (gapX >= gapY) {
    const dirA: CardinalDirection = dx >= 0 ? 'E' : 'W'
    return { dirA, dirB: oppositeDirection(dirA) }
  }
  const dirA: CardinalDirection = dy >= 0 ? 'S' : 'N'
  return { dirA, dirB: oppositeDirection(dirA) }
}

function buildPreferredOrthogonal(
  a: Point,
  b: Point,
  dirA: CardinalDirection | undefined,
  dirB: CardinalDirection | undefined,
  lane: number,
): Point[] {
  const horizA = dirA === 'E' || dirA === 'W'
  const vertA = dirA === 'N' || dirA === 'S'
  const horizB = dirB === 'E' || dirB === 'W'
  const vertB = dirB === 'N' || dirB === 'S'

  if ((horizA && vertB) || (vertA && horizB)) {
    const corner = horizA ? { x: b.x, y: a.y } : { x: a.x, y: b.y }
    return [a, corner, b]
  }
  if (!dirA && dirB && lane === 0) {
    if (horizB && Math.abs(b.y - a.y) >= 24) return [a, { x: a.x, y: b.y }, b]
    if (vertB && Math.abs(b.x - a.x) >= 24) return [a, { x: b.x, y: a.y }, b]
  }
  if (dirA && !dirB && lane === 0) {
    if (horizA && Math.abs(b.y - a.y) >= 24) return [a, { x: b.x, y: a.y }, b]
    if (vertA && Math.abs(b.x - a.x) >= 24) return [a, { x: a.x, y: b.y }, b]
  }

  const preferHorizontal = horizA || horizB || (!dirA && !dirB && Math.abs(b.x - a.x) >= Math.abs(b.y - a.y))
  if (preferHorizontal) {
    const midX = (a.x + b.x) / 2 + lane * 12
    return [a, { x: midX, y: a.y }, { x: midX, y: b.y }, b]
  }
  const midY = (a.y + b.y) / 2 + lane * 12
  return [a, { x: a.x, y: midY }, { x: b.x, y: midY }, b]
}

export function routeConnector({
  id,
  sourceId,
  targetId,
  source,
  target,
  sourceEntity,
  targetEntity,
  sourceAnchor,
  targetAnchor,
  style,
  title,
  labels: connectorLabels,
  geometry: rawGeometry,
  lane,
  proxy,
  obstacles,
  labelsBoxes = [],
  choice,
  obstacleSegment,
  obstacleAt,
  labelAt,
}: ConnectorRouteInput) {
  const geometry = proxy ? undefined : rawGeometry
  const effectiveSourceAnchor = proxy ? undefined : sourceAnchor
  const effectiveTargetAnchor = proxy ? undefined : targetAnchor
  const start = boxCenter(source)
  const end = boxCenter(target)
  const self = Boolean(sourceId && targetId && sourceId === targetId)
  const middle = mix(start, end, 0.5)
  const vector = subtract(end, start)
  const rawLength = Math.hypot(vector.x, vector.y)
  const length = rawLength > 1e-6 ? rawLength : 1
  const orderedA = sourceId ?? id
  const orderedB = targetId ?? `${id}-end`
  // Canonical orientation keeps reverse-direction links in separate lanes too.
  const sign = orderedA < orderedB ? 1 : -1
  const normal = rawLength > 1e-6
    ? { x: -vector.y / length * sign, y: vector.x / length * sign }
    : { x: 0, y: -1 * sign }
  const baseline = self ? { x: source.x + source.width + 75 + lane, y: source.y - 55 - lane } : middle
  const waypoints = geometry?.waypoints?.map((offset, index, list) =>
    add(mix(start, end, (index + 1) / (list.length + 1)), offset)) ?? []
  const mode = proxy && style.routing === 'manual-orthogonal' ? 'orthogonal'
    : proxy && style.routing === 'polyline' ? 'straight' : style.routing
  const orthogonal = mode === 'orthogonal' || mode === 'manual-orthogonal'
  const editable = mode === 'manual-orthogonal' || mode === 'polyline' ? geometry?.route : undefined
  const startDelta = editable ? subtract(start, editable.sourceCenter) : undefined
  const endDelta = editable ? subtract(end, editable.targetCenter) : undefined
  const frame = editable && startDelta && endDelta &&
    Math.abs(startDelta.x - endDelta.x) < 1e-7 && Math.abs(startDelta.y - endDelta.y) < 1e-7
    ? rebaseRoute(editable, startDelta) : editable
  const manualMode = mode === 'manual'
  const degenerateZero = !self && rawLength <= 1e-6 && !geometry?.control && !waypoints.length
  const autoOrthogonalMode = (mode === 'elbow' || mode === 'orthogonal') && !self && !frame && !geometry?.control && !waypoints.length
  const candidates = self || manualMode || orthogonal || mode === 'polyline' || autoOrthogonalMode || geometry?.control || waypoints.length || degenerateZero
    ? [0] : choice ? [choice.extra] : [0, 65, -65, 140, -140, 250, -250, 370, -370]

  const options = candidates.map(extra => {
    const control = geometry?.control ? add(baseline, geometry.control)
      : self ? baseline : add(middle, scale(normal, lane * 2 + extra))
    const points = waypoints.length ? waypoints : [control]
    const direct = !self && (mode === 'straight' || mode === 'polyline' || (manualMode && !waypoints.length && !geometry?.control)) &&
      !waypoints.length && !geometry?.control && lane === 0 && extra === 0
    const vertical = choice?.vertical ?? (Math.abs(vector.y) > Math.abs(vector.x))
    const lateral = vertical ? control.x - middle.x : control.y - middle.y
    const side = choice?.side ?? Math.sign(lateral)
    const detour = choice?.detour ?? (!self && !direct && !manualMode && !waypoints.length && !autoOrthogonalMode && Math.abs(lateral) >
      (vertical ? Math.abs(vector.x) / 2 + 20 : Math.abs(vector.y) / 2 + 20))
    const sideAnchor = (box: Box, otherCenter: Point, entity?: AnchorEntityHint, anchor?: AnchorSpec) => {
      if (anchor?.mode === 'perimeter') return resolveAnchor(entity, box, boxCenter(box), anchor)
      const center = boxCenter(box)
      const targetPt = vertical
        ? { x: center.x + side * (box.width / 2 + 20), y: center.y }
        : { x: otherCenter.x, y: center.y + side * (box.height / 2 + 20) }
      return resolveAnchor(entity, box, targetPt, anchor)
    }
    const elbowDirect = (mode === 'elbow' || orthogonal) && !waypoints.length && !self
    const referenceToward = (point: Point, center: Point, nextCenter: Point, otherCenter: Point) =>
      Math.hypot(point.x - center.x, point.y - center.y) < 1e-7 ? otherCenter : add(nextCenter, subtract(point, center))

    let a: Point
    let b: Point
    let orthDirA: CardinalDirection | undefined
    let orthDirB: CardinalDirection | undefined
    if (autoOrthogonalMode) {
      const alignedVerticalLane = lane !== 0 && Math.abs(end.x - start.x) < 12
      const fixedHintA = alignedVerticalLane && lane < 0 ? { x: start.x - 1, y: end.y } : end
      const fixedHintB = alignedVerticalLane && lane < 0 ? { x: end.x - 1, y: start.y } : start
      const fixedA = effectiveSourceAnchor?.mode === 'port' || effectiveSourceAnchor?.mode === 'perimeter'
        ? resolveAnchor(sourceEntity, source, fixedHintA, effectiveSourceAnchor) : undefined
      const fixedB = effectiveTargetAnchor?.mode === 'port' || effectiveTargetAnchor?.mode === 'perimeter'
        ? resolveAnchor(targetEntity, target, fixedHintB, effectiveTargetAnchor) : undefined
      const fixedDirA = fixedA ? resolveFixedDirection(sourceEntity, source, effectiveSourceAnchor, fixedA) : undefined
      const fixedDirB = fixedB ? resolveFixedDirection(targetEntity, target, effectiveTargetAnchor, fixedB) : undefined
      const dirs = chooseOrthogonalDirections(source, target, fixedDirA, fixedDirB, fixedA, fixedB, lane)
      orthDirA = dirs.dirA
      orthDirB = dirs.dirB
      a = fixedA ?? (orthDirA ? faceAnchorPoint(sourceEntity, source, orthDirA, lane) : start)
      b = fixedB ?? (orthDirB ? faceAnchorPoint(targetEntity, target, orthDirB, lane) : end)
    } else {
      a = frame
        ? resolveAnchor(sourceEntity, source, referenceToward(frame.vertices[0], frame.sourceCenter, start, end), effectiveSourceAnchor)
        : self
        ? resolveAnchor(sourceEntity, source, { x: start.x + source.width, y: start.y }, effectiveSourceAnchor)
        : effectiveSourceAnchor?.mode === 'perimeter'
          ? resolveAnchor(sourceEntity, source, end, effectiveSourceAnchor)
          : detour ? sideAnchor(source, end, sourceEntity, effectiveSourceAnchor)
            : resolveAnchor(sourceEntity, source, direct || elbowDirect ? end : points[0], effectiveSourceAnchor)
      b = frame
        ? resolveAnchor(targetEntity, target, referenceToward(frame.vertices.at(-1)!, frame.targetCenter, end, start), effectiveTargetAnchor)
        : self
        ? resolveAnchor(targetEntity, target, { x: start.x, y: target.y - target.height }, effectiveTargetAnchor)
        : effectiveTargetAnchor?.mode === 'perimeter'
          ? resolveAnchor(targetEntity, target, start, effectiveTargetAnchor)
          : detour ? sideAnchor(target, start, targetEntity, effectiveTargetAnchor)
            : resolveAnchor(targetEntity, target, direct || elbowDirect ? start : points.at(-1)!, effectiveTargetAnchor)
    }

    let path: string
    let samples: Point[]
    let vertices: Point[] | undefined
    if (self && !waypoints.length && mode !== 'elbow' && !orthogonal && mode !== 'polyline') {
      const second = { x: control.x - source.width, y: control.y - 40 }
      path = `M ${coordinates(a)} C ${coordinates(control)} ${coordinates(second)} ${coordinates(b)}`
      samples = Array.from({ length: 21 }, (_, index) => {
        const t = index / 20
        return mix(mix(mix(a, control, t), mix(control, second, t), t), mix(mix(control, second, t), mix(second, b, t), t), t)
      })
    } else if (!waypoints.length && !self && (mode === 'curve' || (manualMode && !!geometry?.control))) {
      path = `M ${coordinates(a)} Q ${coordinates(control)} ${coordinates(b)}`
      samples = Array.from({ length: 21 }, (_, index) => {
        const t = index / 20
        return mix(mix(a, control, t), mix(control, b, t), t)
      })
    } else {
      const stops = direct ? [a, b] : [a, ...points, b]
      let polyline = [a]
      if (frame) {
        polyline = repairRouteEndpoints(frame.vertices, a, b, orthogonal)
      } else if (self && (orthogonal || mode === 'polyline')) {
        polyline.push(
          { x: source.x + source.width + 32 + lane, y: a.y },
          { x: source.x + source.width + 32 + lane, y: source.y - 32 - lane },
          { x: b.x, y: source.y - 32 - lane }, b,
        )
      } else if (autoOrthogonalMode) {
        polyline = buildPreferredOrthogonal(a, b, orthDirA, orthDirB, lane)
      } else if ((mode === 'elbow' || orthogonal) && !waypoints.length && !self) {
        const crosswise = detour === vertical
        const x = detour ? control.x : (a.x + b.x) / 2 + lane * 12
        const y = detour ? control.y : (a.y + b.y) / 2 + lane * 12
        polyline.push(...(crosswise
          ? [{ x, y: a.y }, { x, y: b.y }, b]
          : [{ x: a.x, y }, { x: b.x, y }, b]))
      } else {
        for (let i = 1; i < stops.length; i++) {
          const previous = stops[i - 1], next = stops[i]
          if ((mode === 'elbow' || orthogonal)) {
            polyline.push({ x: next.x, y: previous.y })
          }
          polyline.push(next)
        }
      }
      if (orthogonal || mode === 'polyline' || autoOrthogonalMode) polyline = normalizeRoute(polyline, orthogonal || autoOrthogonalMode)
      if ((mode === 'orthogonal' || (mode === 'elbow' && autoOrthogonalMode)) && !self) {
        polyline = automaticOrthogonalRoute(a, b, polyline, obstacles, obstacleSegment, {
          startDir: orthDirA,
          endDir: orthDirB,
          sourceBox: source,
          targetBox: target,
          lane,
        })
      }
      vertices = polyline
      const radius = style.cornerRadius ?? (mode === 'elbow' || orthogonal ? 8 : 0)
      path = radius > 0 ? roundedElbowPath(polyline, radius) : 'M ' + polyline.map(coordinates).join(' L ')
      const lengths = polyline.slice(1).map((point, index) => Math.hypot(point.x - polyline[index].x, point.y - polyline[index].y))
      const total = lengths.reduce((sum, itemLen) => sum + itemLen, 0)
      samples = Array.from({ length: 21 }, (_, index) => {
        let distance = total * index / 20
        for (let i = 0; i < lengths.length; i++) {
          if (distance <= lengths[i]) return mix(polyline[i], polyline[i + 1], lengths[i] ? distance / lengths[i] : 0)
          distance -= lengths[i]
        }
        return b
      })
    }
    const labelBase = samples[10]
    const obstaclePad = (mode === 'elbow' || orthogonal) ? 12 : 0
    const score = Math.abs(extra) / 60 + (candidates.length === 1 ? 0 : samples.reduce((sum, point) =>
      sum + ((obstacleAt?.(point) ?? obstacles.some(box => inside(point, obstaclePad ? padBox(box, obstaclePad) : box))) ? 3 : 0), 0))
    return { path, control, labelBase, score, samples, vertices, segments: routeSegments(vertices ?? []), extra, vertical, detour, side, startPoint: a, endPoint: b }
  })

  const best = options.reduce((a, b) => a.score <= b.score ? a : b)
  const hasTitle = title.trim().length > 0
  const primarySize = hasTitle
    ? estimateEdgeLabelSize(title, 'primary')
    : { width: 48, height: 22 }
  const blocked = [...obstacles, source, target, ...labelsBoxes]
  const candidatesForLabel = [10, 8, 12, 6, 14, 4, 16]
  const labelIndex = choice?.labelIndex ?? candidatesForLabel.find(index => {
    const point = best.samples[index]
    const box = { x: point.x - primarySize.width / 2, y: point.y - primarySize.height / 2, ...primarySize }
    if (labelAt) return !labelAt(box)
    return !blocked.some(b => overlaps(padBox(box, 3), b))
  }) ?? 10
  const automaticLabel = best.samples[labelIndex]
  const preferred = geometry?.label ? add(best.labelBase, geometry.label) : automaticLabel
  const distance = (point: Point) => Math.hypot(point.x - preferred.x, point.y - preferred.y)
  let label = automaticLabel
  if (geometry?.label) {
    for (let i = 3; i < best.samples.length - 4; i++) {
      const s = best.samples[i], e = best.samples[i + 1]
      const delta = subtract(e, s), offset = subtract(preferred, s)
      const fraction = (delta.x * offset.x + delta.y * offset.y) / (delta.x ** 2 + delta.y ** 2 || 1)
      const nearest = mix(s, e, Math.max(0, Math.min(1, fraction)))
      if (distance(nearest) < distance(label)) label = nearest
    }
  }
  const primaryLabelBox: Box = {
    x: label.x - primarySize.width / 2,
    y: label.y - primarySize.height / 2,
    ...primarySize,
  }

  const occupiedByLabels: Box[] = [
    ...blocked,
    ...(hasTitle || geometry?.label ? [primaryLabelBox] : []),
  ]
  const boxOverlapArea = (a: Box, b: Box) => {
    const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
    const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
    return ix * iy
  }

  const extraLabels: Array<{ label: ConnectionLabel; position: Point; box: Box }> = (connectorLabels ?? []).map(item => {
    const size = estimateEdgeLabelSize(item.text, 'extra')
    const baseT = item.placement.t
    const baseOffset = item.placement.offset
    const minT = item.role === 'target' ? 0.62 : 0.06
    const maxT = item.role === 'source' ? 0.38 : 0.94
    const nSign = baseOffset < 0 ? -1 : 1
    const normalDeltas = [0, 18 * nSign, -18 * nSign, 36 * nSign, -36 * nSign, 54 * nSign, -54 * nSign]
    const tDeltas = [0, 0.08, -0.08, 0.16, -0.16]

    let bestPos: Point | undefined
    let bestBox: Box | undefined
    let bestCost = Infinity

    for (const dt of tDeltas) {
      const t = Math.max(minT, Math.min(maxT, baseT + dt))
      const sampled = samplePointAt(best.samples, t)
      const tLen = Math.hypot(sampled.tangent.x, sampled.tangent.y) || 1
      const nx = -sampled.tangent.y / tLen
      const ny = sampled.tangent.x / tLen

      for (const dn of normalDeltas) {
        const offset = baseOffset + dn
        const pos = { x: sampled.point.x + nx * offset, y: sampled.point.y + ny * offset }
        const box: Box = { x: pos.x - size.width / 2, y: pos.y - size.height / 2, ...size }
        const padded = padBox(box, 3)
        let overlapCost = 0
        for (const occ of occupiedByLabels) {
          overlapCost += boxOverlapArea(padded, occ)
        }
        if (labelAt && labelAt(box)) {
          overlapCost += size.width * size.height
        }
        const displacement = Math.abs(dn) + Math.abs(t - baseT) * 180
        const cost = overlapCost * 1000 + displacement
        if (cost < bestCost) {
          bestCost = cost
          bestPos = pos
          bestBox = box
          if (overlapCost === 0 && displacement === 0) break
        }
      }
      if (bestCost === 0) break
    }

    const finalPos = bestPos!
    const finalBox = bestBox!
    occupiedByLabels.push(finalBox)
    return { label: item, position: finalPos, box: finalBox }
  })

  const noteBase = add(automaticLabel, { x: 0, y: 22 })
  return {
    ...best,
    choice: { extra: best.extra, vertical: best.vertical, detour: best.detour, side: best.side, labelIndex },
    baseline,
    sourceCenter: start,
    targetCenter: end,
    waypoints,
    label,
    extraLabels,
    noteBase,
    note: geometry?.note ? add(noteBase, geometry.note) : noteBase,
    labelBox: primaryLabelBox,
  }
}

export function routeRelationship({
  link,
  source,
  target,
  sourceEntity,
  targetEntity,
  lane,
  proxy,
  obstacles,
  labels = [],
  choice,
  obstacleSegment,
  obstacleAt,
  labelAt,
}: RouteInput) {
  return routeConnector({
    id: link.id,
    sourceId: link.source,
    targetId: link.target,
    source,
    target,
    sourceEntity,
    targetEntity,
    sourceAnchor: link.sourceAnchor,
    targetAnchor: link.targetAnchor,
    style: link.style,
    title: link.title,
    labels: link.labels,
    geometry: link.geometry,
    lane,
    proxy,
    obstacles,
    labelsBoxes: labels,
    choice,
    obstacleSegment,
  obstacleAt,
    labelAt,
  })
}

export function segmentIntersectsBox(a: Point, b: Point, box: Box): boolean {
  const minX = box.x
  const maxX = box.x + box.width
  const minY = box.y
  const maxY = box.y + box.height
  if (Math.max(a.x, b.x) < minX || Math.min(a.x, b.x) > maxX || Math.max(a.y, b.y) < minY || Math.min(a.y, b.y) > maxY) {
    return false
  }
  if (Math.abs(a.x - b.x) < 1e-6 || Math.abs(a.y - b.y) < 1e-6) return true
  const dx = b.x - a.x
  const dy = b.y - a.y
  let t0 = 0
  let t1 = 1
  const checks: Array<[number, number]> = [
    [-dx, a.x - minX],
    [dx, maxX - a.x],
    [-dy, a.y - minY],
    [dy, maxY - a.y],
  ]
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false
    } else {
      const r = q / p
      if (p < 0) {
        if (r > t1) return false
        if (r > t0) t0 = r
      } else {
        if (r < t0) return false
        if (r < t1) t1 = r
      }
    }
  }
  return t0 <= t1
}

export interface RoutedLabelEntry {
  id: string
  title: string
  hasManualLabel: boolean
  hasManualNote: boolean
  result: ReturnType<typeof routeConnector>
}

export function reconcileConnectorLabels(
  entries: readonly RoutedLabelEntry[],
  obstacles: readonly Box[],
): void {
  const edgeSegments = entries.map(entry =>
    entry.result.segments.length ? entry.result.segments : routeSegments(entry.result.samples),
  )
  const placedLabels: Box[] = []
  const candidates = [10, 9, 11, 8, 12, 7, 13, 6, 14, 5, 15, 4, 16]

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    const { result } = entry
    const hasTitle = entry.title.trim().length > 0

    if (hasTitle && !entry.hasManualLabel && result.samples.length > 16) {
      const primarySize = estimateEdgeLabelSize(entry.title, 'primary')
      const corners = result.vertices && result.vertices.length > 2 ? result.vertices.slice(1, -1) : []
      let bestIndex = result.choice.labelIndex
      let bestCost = Infinity

      for (const idx of candidates) {
        const pt = result.samples[idx]
        if (!pt) continue
        const box: Box = {
          x: pt.x - primarySize.width / 2,
          y: pt.y - primarySize.height / 2,
          ...primarySize,
        }
        const padded = padBox(box, 3)
        let cost = Math.abs(idx - 10) * 10
        for (const obs of obstacles) {
          if (overlaps(padded, obs)) cost += 100_000
        }
        for (const lbl of placedLabels) {
          if (overlaps(padded, lbl)) cost += 50_000
        }
        for (let j = 0; j < edgeSegments.length; j++) {
          if (j === i) continue
          if (edgeSegments[j].some(seg => segmentIntersectsBox(seg.start, seg.end, padded))) {
            cost += 2_500
          }
        }
        if (corners.some(corner =>
          corner.x >= padded.x && corner.x <= padded.x + padded.width &&
          corner.y >= padded.y && corner.y <= padded.y + padded.height,
        )) {
          cost += 5
        }
        if (cost < bestCost) {
          bestCost = cost
          bestIndex = idx
        }
      }

      const chosen = result.samples[bestIndex]
      if (chosen) {
        result.label = chosen
        result.labelBox = {
          x: chosen.x - primarySize.width / 2,
          y: chosen.y - primarySize.height / 2,
          ...primarySize,
        }
        result.choice = { ...result.choice, labelIndex: bestIndex }
        result.noteBase = add(chosen, { x: 0, y: 22 })
        if (!entry.hasManualNote) result.note = result.noteBase
      }
    }

    if (hasTitle || entry.hasManualLabel) placedLabels.push(result.labelBox)
    for (const extra of result.extraLabels) placedLabels.push(extra.box)
  }
}

export function routeFrame(
  { sourceCenter, targetCenter }: { sourceCenter: Point; targetCenter: Point },
  vertices: Point[],
): EditableRoute {
  return { sourceCenter, targetCenter, vertices }
}

export function waypointOffsets(points: Point[], source: Box, target: Box) {
  return points.map((point, index) => subtract(point, mix(boxCenter(source), boxCenter(target), (index + 1) / (points.length + 1))))
}

export function parallelLanes(links: Pick<Link, 'id' | 'source' | 'target'>[]) {
  const groups = new Map<string, typeof links>()
  for (const link of links) {
    const key = JSON.stringify([link.source, link.target].sort())
    const group = groups.get(key) ?? []
    group.push(link)
    groups.set(key, group)
  }
  return new Map([...groups.values()].flatMap(group => group.map((link, index) =>
    [link.id, link.source === link.target ? index * 25 : (index - (group.length - 1) / 2) * 34] as const)))
}
