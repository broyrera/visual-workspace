import type { Point, Viewport } from './domain.ts'
import type { Box } from './routing.ts'

export const visibilityPolicy = { overscan: 128, hysteresis: 56, overview: 0.42, editing: 0.8, zoomDeadband: 0.04 }
export type Detail = 'overview' | 'navigation' | 'editing'

export function detailAt(zoom: number, previous: Detail, policy = visibilityPolicy): Detail {
  const { overview, editing, zoomDeadband: gap } = policy
  if (zoom < overview + (previous === 'overview' ? gap : -gap)) return 'overview'
  if (zoom >= editing + (previous === 'editing' ? -gap : gap)) return 'editing'
  return 'navigation'
}

export const worldView = (view: Viewport, width: number, height: number): Box => ({
  x: -view.x / view.zoom, y: -view.y / view.zoom, width: width / view.zoom, height: height / view.zoom,
})
export const padBox = (box: Box, padding: number): Box => ({
  x: box.x - padding, y: box.y - padding, width: box.width + 2 * padding, height: box.height + 2 * padding,
})
export const overlaps = (a: Box, b: Box) => a.x <= b.x + b.width && a.x + a.width >= b.x &&
  a.y <= b.y + b.height && a.y + a.height >= b.y
export const contains = (outer: Box, inner: Box) => outer.x <= inner.x && outer.y <= inner.y &&
  outer.x + outer.width >= inner.x + inner.width && outer.y + outer.height >= inner.y

export function enclosing(boxes: Iterable<Box>): Box | undefined {
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
  for (const box of boxes) {
    x = Math.min(x, box.x); y = Math.min(y, box.y)
    right = Math.max(right, box.x + box.width); bottom = Math.max(bottom, box.y + box.height)
  }
  return Number.isFinite(x) ? { x, y, width: right - x, height: bottom - y } : undefined
}

function hull(points: Point[]): Box {
  const xs = points.map(p => p.x), ys = points.map(p => p.y)
  const x = Math.min(...xs), y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

function segmentBounds(points: Point[], result: Box[], depth = 0) {
  const box = hull(points)
  // Subdivide broad diagonal hulls to avoid mounting every cross-board edge in their rectangle.
  if (depth === 3 || box.width <= 256 || box.height <= 256) {
    result.push(padBox(box, 18))
    return
  }
  const first = [points[0]], second = [points.at(-1)!]
  let row = points
  while (row.length > 1) {
    row = row.slice(1).map((point, i) => ({ x: (point.x + row[i].x) / 2, y: (point.y + row[i].y) / 2 }))
    first.push(row[0]); second.unshift(row.at(-1)!)
  }
  segmentBounds(first, result, depth + 1)
  segmentBounds(second, result, depth + 1)
}

/** The router and hierarchy renderer emit absolute M/L/Q/C. Béziers stay inside their control hulls. */
export function pathBounds(path: string): Box[] {
  const commands = path.matchAll(/([MLQC])([^MLQC]+)/g)
  const result: Box[] = []
  let previous: Point | undefined
  for (const [, kind, operands] of commands) {
    const coords = [...operands.matchAll(/[+-]?(?:\d*\.\d+|\d+\.?\d*)(?:e[+-]?\d+)?/gi)].map(match => Number(match[0]))
    const points = Array.from({ length: coords.length / 2 }, (_, i) => ({ x: coords[i * 2], y: coords[i * 2 + 1] }))
    if (kind !== 'M' && previous && points.length) segmentBounds([previous, ...points], result)
    previous = points.at(-1)
  }
  return result
}

type Entry = { id: string; boxes: Box[]; keys: Set<string> }
export class VisibilityGrid {
  private readonly entries = new Map<string, Entry>()
  private readonly cells = new Map<string, Set<Entry>>()
  private readonly broad = new Set<Entry>()

  private keys(box: Box) {
    const [x, y, right, bottom] = [box.x, box.y, box.x + box.width, box.y + box.height].map(value => Math.floor(value / 384))
    if (![x, y, right, bottom].every(Number.isSafeInteger) || (right - x + 1) * (bottom - y + 1) > 48) return undefined
    const keys = []
    for (let column = x; column <= right; column++) for (let row = y; row <= bottom; row++) keys.push(column + ',' + row)
    return keys
  }

  set(id: string, boxes: Box[]) {
    if (this.entries.get(id)?.boxes === boxes) return
    this.delete(id)
    const entry: Entry = { id, boxes, keys: new Set() }
    this.entries.set(id, entry)
    for (const box of boxes) {
      const keys = this.keys(box)
      if (!keys) { this.broad.add(entry); continue }
      for (const key of keys) entry.keys.add(key)
    }
    for (const key of entry.keys) {
      const cell = this.cells.get(key) ?? new Set<Entry>()
      cell.add(entry); this.cells.set(key, cell)
    }
  }

  delete(id: string) {
    const entry = this.entries.get(id)
    if (!entry) return
    for (const key of entry.keys) {
      const cell = this.cells.get(key)!
      cell.delete(entry)
      if (!cell.size) this.cells.delete(key)
    }
    this.broad.delete(entry)
    this.entries.delete(id)
  }

  query(view: Box) {
    const keys = this.keys(view)
    const candidates = keys ? new Set(this.broad) : this.entries.values()
    if (candidates instanceof Set) for (const key of keys ?? []) {
      for (const entry of this.cells.get(key) ?? []) candidates.add(entry)
    }
    const result = new Set<string>()
    for (const entry of candidates) if (entry.boxes.some(box => overlaps(box, view))) result.add(entry.id)
    return result
  }
}
