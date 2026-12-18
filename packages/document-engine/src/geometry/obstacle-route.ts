import type { Point } from '../domain/entities.ts'
import { normalizeRoute, routeBounds, routeSegments } from './editable-route.ts'
import type { Box } from './geometry.ts'
import { overlaps, padBox } from './viewport.ts'

export function automaticOrthogonalRoute(
  start: Point,
  end: Point,
  preferred: Point[],
  obstacles: readonly Box[],
  intersects?: (segment: Box, clearance: number) => boolean,
): Point[] {
  const clearance = 12
  const hit = intersects ?? ((box, pad) => obstacles.some(obstacle => overlaps(padBox(box, pad), obstacle)))
  const score = (route: Point[]) => routeSegments(route).reduce((sum, { start, end }) => {
    const bounds = routeBounds(start, end)
    return sum + bounds.width + bounds.height + 18 + (hit(bounds, clearance) ? 1e10 : 0)
  }, 0)
  let best = normalizeRoute(preferred, true)
  let bestScore = score(best)
  if (bestScore < 1e10) return best

  const channels = (first: number, last: number, axis: 'x' | 'y', size: 'width' | 'height') => {
    const midpoint = (first + last) / 2
    const blocked = obstacles.flatMap(box => [box[axis] - clearance - 1, box[axis] + box[size] + clearance + 1])
      .sort((a, b) => Math.abs(a - midpoint) - Math.abs(b - midpoint) || a - b)
    return [...new Set([first, last, midpoint, ...blocked, midpoint - 64, midpoint + 64, midpoint - 160, midpoint + 160])].slice(0, 24)
  }
  const throughX = (x: number) => [start, { x, y: start.y }, { x, y: end.y }, end]
  const throughY = (y: number) => [start, { x: start.x, y }, { x: end.x, y }, end]
  for (const candidate of [
    ...channels(start.x, end.x, 'x', 'width').map(throughX),
    ...channels(start.y, end.y, 'y', 'height').map(throughY),
  ]) {
    const route = normalizeRoute(candidate, true)
    const cost = score(route)
    if (cost < bestScore) {
      best = route
      bestScore = cost
    }
  }
  return best
}
