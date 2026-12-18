import type { Point, Viewport } from '../domain/domain.ts'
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

function measureLineInnerWidth(line: string, variant: 'primary' | 'extra'): number {
  const baseAscii = variant === 'primary' ? 7.8 : 7.2
  const wideAscii = variant === 'primary' ? 9.4 : 8.6
  let width = 0
  for (const ch of line) {
    const cp = ch.codePointAt(0) ?? 0
    if (cp >= 0x1100) width += 14.5
    else if (cp > 0x7f) width += 10.5
    else if (ch >= 'A' && ch <= 'Z' || ch === '@' || ch === '%' || ch === '&' || ch === '#') width += wideAscii
    else width += baseAscii
  }
  return Math.max(24, width)
}

/**
 * Conservative edge-label bounds derived from CSS typography, explicit newlines, wide Unicode glyphs,
 * padding, and focus ring margins, avoiding synchronous DOM measurement inside spatial indexing.
 */
export function estimateEdgeLabelSize(text: string, variant: 'primary' | 'extra' = 'primary'): { width: number; height: number } {
  const padX = variant === 'primary' ? 28 : 20
  const maxInnerWidth = 196
  const maxWidth = 228
  const explicitLines = text.split(/\r?\n/)
  const lineWidths = explicitLines.map(line => measureLineInnerWidth(line, variant))
  const maxInner = Math.max(...lineWidths)
  const wrappedLines = lineWidths.reduce((sum, w) => sum + Math.max(1, Math.ceil(w / maxInnerWidth)), 0)
  const width = Math.min(maxWidth, Math.max(variant === 'primary' ? 48 : 36, Math.ceil(maxInner + padX)))
  const lineHeight = variant === 'primary' ? 16 : 14
  const padY = variant === 'primary' ? 14 : 12
  return { width, height: wrappedLines * lineHeight + padY }
}

/**
 * Conservative overhang radius for SVG endpoint markers (`viewBox 0 0 12 12`, `markerUnits="userSpaceOnUse"`,
 * `orient="auto-start-reverse"`, stroke width 1–5 px) centered around the path endpoint.
 */
export function estimateMarkerOverhang(style?: {
  width?: number
  startMarker?: string
  endMarker?: string
}): { startPad: number; endPad: number } {
  const stroke = style?.width ?? 2
  const baseCap = Math.ceil(stroke / 2 + 4)
  const markerRadius = Math.ceil(12 + stroke / 2 + 2)
  return {
    startPad: style?.startMarker && style.startMarker !== 'none' ? markerRadius : baseCap,
    endPad: style?.endMarker && style.endMarker !== 'none' ? markerRadius : baseCap,
  }
}

export function pathEndpoints(path: string): { start?: Point; end?: Point } {
  const matches = [...path.matchAll(/([MLQC])([^MLQC]+)/g)]
  if (!matches.length) return {}
  const parseCoords = (segment: string) => {
    const nums = [...segment.matchAll(/[+-]?(?:\d*\.\d+|\d+\.?\d*)(?:e[+-]?\d+)?/gi)].map(m => Number(m[0]))
    return Array.from({ length: Math.floor(nums.length / 2) }, (_, i) => ({ x: nums[i * 2], y: nums[i * 2 + 1] }))
  }
  const firstPts = parseCoords(matches[0][2])
  const lastPts = parseCoords(matches[matches.length - 1][2])
  return {
    start: firstPts[0],
    end: lastPts.at(-1),
  }
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** Compute a normalized zoom delta that makes Linux/Windows trackpad pinch responsive without exaggerating mouse wheels. */
export function computeWheelZoomDelta(deltaY: number, deltaMode: number, ctrlKey: boolean): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 0
  if (deltaMode === 1) return clamp(-deltaY * 0.05, -0.45, 0.45)
  if (deltaMode !== 0) return clamp(-deltaY * 0.5, -0.45, 0.45)
  if (ctrlKey) {
    // Non-macOS trackpad pinch gestures emit small pixel deltas with ctrlKey=true, which @xyflow scales 10x slower than macOS.
    const sensitivity = Math.abs(deltaY) <= 45 ? 0.015 : 0.003
    return clamp(-deltaY * sensitivity, -0.45, 0.45)
  }
  return clamp(-deltaY * 0.002, -0.45, 0.45)
}

/** Zoom a viewport by a binary exponent delta while keeping the world point beneath localPoint anchored. */
export function zoomViewportAtPoint(
  viewport: Viewport,
  localPoint: Point,
  zoomDelta: number,
  minZoom = 0.2,
  maxZoom = 2.5,
): Viewport {
  if (!Number.isFinite(zoomDelta) || zoomDelta === 0) return viewport
  const nextZoom = clamp(viewport.zoom * Math.pow(2, zoomDelta), minZoom, maxZoom)
  if (nextZoom === viewport.zoom) return viewport
  const scaleRatio = nextZoom / viewport.zoom
  return {
    x: localPoint.x - (localPoint.x - viewport.x) * scaleRatio,
    y: localPoint.y - (localPoint.y - viewport.y) * scaleRatio,
    zoom: nextZoom,
  }
}
