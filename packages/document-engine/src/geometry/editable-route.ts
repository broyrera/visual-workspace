import { editableRouteSchema, type EditableRoute, type Geometry, type Point } from '../domain/entities.ts'
import type { Box } from './geometry.ts'

export interface RoutedSegment {
  index: number
  start: Point
  end: Point
  orientation: 'horizontal' | 'vertical' | 'diagonal'
}

const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y
const mid = (a: Point, b: Point, fraction = 0.5): Point => ({
  x: a.x + (b.x - a.x) * fraction,
  y: a.y + (b.y - a.y) * fraction,
})
const horizontalFirst = (a: Point, b: Point) => Math.abs(b.x - a.x) >= Math.abs(b.y - a.y)
const elbow = (a: Point, b: Point, horizontal: boolean): Point =>
  horizontal ? { x: b.x, y: a.y } : { x: a.x, y: b.y }

export function routeSegments(vertices: readonly Point[]): RoutedSegment[] {
  return vertices.slice(1).flatMap((end, index) => {
    const start = vertices[index]
    if (same(start, end)) return []
    return [{ index, start, end, orientation: start.y === end.y ? 'horizontal' : start.x === end.x ? 'vertical' : 'diagonal' }]
  })
}

export function normalizeRoute(vertices: readonly Point[], orthogonal: boolean): Point[] {
  const result: Point[] = []
  const append = (point: Point) => {
    // Stack reduction also removes a folded detour when its legs coincide.
    while (result.length) {
      const previous = result.at(-1)!
      if (same(previous, point)) return
      const earlier = result.at(-2)
      if (!earlier) break
      const ax = previous.x - earlier.x, ay = previous.y - earlier.y
      const bx = point.x - previous.x, by = point.y - previous.y
      if (ax * by !== ay * bx || (!orthogonal && ax * bx + ay * by <= 0)) break
      result.pop()
    }
    result.push(point)
  }
  for (const point of vertices) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue
    const previous = result.at(-1)
    if (orthogonal && previous && previous.x !== point.x && previous.y !== point.y) {
      append(elbow(previous, point, horizontalFirst(previous, point)))
    }
    append(point)
  }
  return result
}

export function repairRouteEndpoints(vertices: readonly Point[], start: Point, end: Point, orthogonal: boolean) {
  const interior = vertices.slice(1, -1)
  if (!orthogonal || !interior.length) return normalizeRoute([start, ...interior, end], orthogonal)
  const first = interior[0], last = interior.at(-1)!
  const firstHorizontal = vertices[0].y === first.y
  const lastHorizontal = vertices.at(-1)!.y === last.y
  return normalizeRoute([
    start, elbow(start, first, firstHorizontal), ...interior,
    elbow(last, end, !lastHorizontal), end,
  ], true)
}

export function rebaseRoute(route: EditableRoute, delta: Point): EditableRoute {
  const move = (p: Point) => ({ x: p.x + delta.x, y: p.y + delta.y })
  return {
    sourceCenter: move(route.sourceCenter),
    targetCenter: move(route.targetCenter),
    vertices: route.vertices.map(move),
  }
}

export function translateRouteGeometry(geometry: Geometry | undefined, delta: Point | undefined) {
  if (!geometry?.route || !delta || (!delta.x && !delta.y)) return geometry
  const route = editableRouteSchema.safeParse(rebaseRoute(geometry.route, delta))
  return route.success ? { ...geometry, route: route.data } : geometry
}

export function sharedRouteTranslation(a: Point, b: Point): Point | undefined {
  return Math.abs(a.x - b.x) < 1e-7 && Math.abs(a.y - b.y) < 1e-7 ? a : undefined
}

export function reverseRoute(route: EditableRoute): EditableRoute {
  return {
    sourceCenter: route.targetCenter,
    targetCenter: route.sourceCenter,
    vertices: [...route.vertices].reverse(),
  }
}

export function moveRouteSegment(vertices: readonly Point[], index: number, pointer: Point, detour = false, orthogonal = true, along = 0.5) {
  const start = vertices[index], end = vertices[index + 1]
  if (!start || !end || same(start, end)) return [...vertices]
  const horizontal = horizontalFirst(start, end)
  const align = (p: Point) => horizontal ? { x: p.x, y: pointer.y } : { x: pointer.x, y: p.y }
  const diagonal = start.x !== end.x && start.y !== end.y
  if (detour || diagonal || vertices.length === 2) {
    const middle = Math.min(0.75, Math.max(0.25, along))
    const halfSpan = along === 0.5 ? 0.25 : 0.2
    const a = elbow(start, mid(start, end, middle - halfSpan), horizontal)
    const b = elbow(mid(start, end, middle + halfSpan), end, !horizontal)
    return normalizeRoute([
      ...vertices.slice(0, index + 1), a, align(a), align(b), b, ...vertices.slice(index + 1),
    ], orthogonal)
  }
  return normalizeRoute([
    ...vertices.slice(0, index), ...(index === 0 ? [start] : []),
    align(start), align(end), ...(index === vertices.length - 2 ? [end] : []),
    ...vertices.slice(index + 2),
  ], orthogonal)
}

export function moveRouteCorner(vertices: readonly Point[], index: number, point: Point, orthogonal: boolean) {
  if (index <= 0 || index >= vertices.length - 1) return [...vertices]
  const previous = vertices[index - 1], old = vertices[index], next = vertices[index + 1]
  const before = old.y === previous.y ? { ...previous, y: point.y } : { ...previous, x: point.x }
  const after = old.y === next.y ? { ...next, y: point.y } : { ...next, x: point.x }
  if (!orthogonal) return normalizeRoute(vertices.map((p, i) => i === index ? point : p), false)
  return normalizeRoute([
    ...vertices.slice(0, index - 1), ...(index === 1 ? [previous] : []),
    before, point, after, ...(index === vertices.length - 2 ? [next] : []),
    ...vertices.slice(index + 2),
  ], true)
}

export function insertRouteBend(vertices: readonly Point[], point: Point, orthogonal: boolean) {
  let nearest: RoutedSegment | undefined
  let distance = Infinity
  let along = 0.5
  for (const segment of routeSegments(vertices)) {
    const { start, end } = segment
    const dx = end.x - start.x, dy = end.y - start.y
    const t = ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy)
    const projected = mid(start, end, Math.max(0, Math.min(1, t)))
    const cost = Math.hypot(point.x - projected.x, point.y - projected.y)
    if (cost < distance) {
      nearest = segment
      distance = cost
      along = t
    }
  }
  if (!nearest) return [...vertices]
  const { index, start, end } = nearest
  if (!orthogonal) {
    const bend = distance < 1 ? { x: point.x + (start.x === end.x ? 24 : 0), y: point.y + (start.x === end.x ? 0 : -24) } : point
    return normalizeRoute([...vertices.slice(0, index + 1), bend, ...vertices.slice(index + 1)], false)
  }
  const position = { ...point }
  const axis = horizontalFirst(start, end) ? 'y' : 'x'
  if (Math.abs(position[axis] - start[axis]) < 1) position[axis] = start[axis] - 24
  return moveRouteSegment(vertices, index, position, true, true, along)
}

export function removeRouteBend(vertices: readonly Point[], index: number, orthogonal: boolean) {
  if (index <= 0 || index >= vertices.length - 1) return [...vertices]
  if (!orthogonal) return normalizeRoute(vertices.filter((_, i) => i !== index), false)
  // Find the smallest local cut that replaces the selected corner with fewer turns.
  // The replacement elbow can only lie on the axes of the surviving ends.
  for (let removed = 1; removed <= vertices.length - 2; removed++) {
    let best: Point[] | undefined
    let bestLength = Infinity
    const first = Math.max(1, index - removed + 1)
    const last = Math.min(index, vertices.length - removed - 1)
    for (let left = first; left <= last; left++) {
      const right = left + removed
      const start = vertices[left - 1], end = vertices[right]
      for (const horizontal of [true, false]) {
        const corner = elbow(start, end, horizontal)
        if (same(corner, vertices[index]) && removed === 1) continue
        const candidate = normalizeRoute([...vertices.slice(0, left), corner, ...vertices.slice(right)], true)
        if (candidate.length >= vertices.length || candidate.length < 2) continue
        const length = routeSegments(candidate).reduce((sum, segment) =>
          sum + Math.abs(segment.end.x - segment.start.x) + Math.abs(segment.end.y - segment.start.y), 0)
        if (length < bestLength) {
          best = candidate
          bestLength = length
        }
      }
    }
    if (best) return best
  }
  return [...vertices]
}

export function snapRouteHandle(vertices: readonly Point[], index: number, point: Point, tolerance: number) {
  const near = vertices.slice(Math.max(0, index - 2), index + 4)
  const snap = (axis: 'x' | 'y') => {
    let best = point[axis], distance = tolerance
    for (const candidate of near) {
      const next = Math.abs(candidate[axis] - point[axis])
      if (next < distance) {
        distance = next
        best = candidate[axis]
      }
    }
    return best
  }
  return { x: snap('x'), y: snap('y') }
}

export function routeBounds(start: Point, end: Point): Box {
  return {
    x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
    width: Math.abs(start.x - end.x), height: Math.abs(start.y - end.y),
  }
}
