import type { Point } from '../domain/entities.ts'
import { normalizeRoute, routeBounds, routeSegments } from './editable-route.ts'
import type { Box } from './geometry.ts'
import { overlaps, padBox } from './viewport.ts'

export type CardinalDirection = 'N' | 'E' | 'S' | 'W'

export interface OrthogonalRouteContext {
  start: Point
  end: Point
  startDir?: CardinalDirection
  endDir?: CardinalDirection
  sourceBox?: Box
  targetBox?: Box
  preferred: Point[]
  obstacles: readonly Box[]
  intersects?: (segment: Box, clearance: number) => boolean
  lane?: number
}

const DEFAULT_CLEARANCE = 12
const STUB_LENGTH = 18
const TURN_PENALTY = 48

export function directionVector(dir: CardinalDirection): Point {
  switch (dir) {
    case 'N': return { x: 0, y: -1 }
    case 'E': return { x: 1, y: 0 }
    case 'S': return { x: 0, y: 1 }
    case 'W': return { x: -1, y: 0 }
  }
}

export function oppositeDirection(dir: CardinalDirection): CardinalDirection {
  switch (dir) {
    case 'N': return 'S'
    case 'E': return 'W'
    case 'S': return 'N'
    case 'W': return 'E'
  }
}

function directionMatches(from: Point, to: Point, dir: CardinalDirection): boolean {
  const dx = to.x - from.x
  const dy = to.y - from.y
  switch (dir) {
    case 'N': return Math.abs(dx) < 1e-6 && dy < -1e-6
    case 'E': return Math.abs(dy) < 1e-6 && dx > 1e-6
    case 'S': return Math.abs(dx) < 1e-6 && dy > 1e-6
    case 'W': return Math.abs(dy) < 1e-6 && dx < -1e-6
  }
}

function hasPositiveBox(box: Box | undefined): box is Box {
  return Boolean(box && box.width > 0 && box.height > 0)
}

function stubExitCoord(point: Point, box: Box | undefined, dir: CardinalDirection, stub: number): Point {
  const v = directionVector(dir)
  if (!hasPositiveBox(box)) return { x: point.x + v.x * stub, y: point.y + v.y * stub }
  switch (dir) {
    case 'N': return { x: point.x, y: Math.min(point.y, box.y) - stub }
    case 'S': return { x: point.x, y: Math.max(point.y, box.y + box.height) + stub }
    case 'W': return { x: Math.min(point.x, box.x) - stub, y: point.y }
    case 'E': return { x: Math.max(point.x, box.x + box.width) + stub, y: point.y }
  }
}

function segmentCrossesInterior(a: Point, b: Point, box: Box | undefined): boolean {
  if (!hasPositiveBox(box)) return false
  const inner = padBox(box, -0.5)
  if (inner.width <= 0 || inner.height <= 0) return false
  return overlaps(routeBounds(a, b), inner)
}

function isRouteClean(
  route: Point[],
  startDir: CardinalDirection | undefined,
  endDir: CardinalDirection | undefined,
  sourceBox: Box | undefined,
  targetBox: Box | undefined,
  hitObstacle: (bounds: Box, clearance: number) => boolean,
  clearance: number,
): boolean {
  if (route.length < 2) return false
  const segs = routeSegments(route)
  if (!segs.length) return false
  if (segs.some(seg => seg.orientation === 'diagonal')) return false
  if (startDir && !directionMatches(segs[0].start, segs[0].end, startDir)) return false
  const last = segs[segs.length - 1]
  if (endDir && !directionMatches(last.end, last.start, endDir)) return false

  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i]
    const bounds = routeBounds(seg.start, seg.end)
    if (hitObstacle(bounds, clearance)) return false
    // Allow terminal legs to exit/enter their own shape contour; interior segments must not cut through either box.
    const isFirst = i === 0
    const isLast = i === segs.length - 1
    if (!isFirst && segmentCrossesInterior(seg.start, seg.end, sourceBox)) return false
    if (!isLast && segmentCrossesInterior(seg.start, seg.end, targetBox)) return false
    // For single-segment straight lines, ensure it doesn't slice through source/target bodies if non-facing.
    if (isFirst && isLast) {
      if (hasPositiveBox(sourceBox) && segmentCrossesInterior(seg.start, seg.end, sourceBox)) {
        const mid = { x: (seg.start.x + seg.end.x) / 2, y: (seg.start.y + seg.end.y) / 2 }
        if (overlaps({ ...mid, width: 0, height: 0 }, padBox(sourceBox, -0.5))) return false
      }
      if (hasPositiveBox(targetBox) && segmentCrossesInterior(seg.start, seg.end, targetBox)) {
        const mid = { x: (seg.start.x + seg.end.x) / 2, y: (seg.start.y + seg.end.y) / 2 }
        if (overlaps({ ...mid, width: 0, height: 0 }, padBox(targetBox, -0.5))) return false
      }
    }
  }
  return true
}

function dedupeSorted(values: number[], keepExact: readonly number[]): number[] {
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b)
  const out: number[] = []
  for (const val of sorted) {
    const prev = out.at(-1)
    if (prev !== undefined && Math.abs(val - prev) < 0.75) {
      if (keepExact.some(k => Math.abs(k - val) < 1e-6) && !keepExact.some(k => Math.abs(k - prev) < 1e-6)) {
        out[out.length - 1] = val
      }
      continue
    }
    out.push(val)
  }
  return out
}

function addCorridorMidpoints(sorted: number[], keepExact: readonly number[]): number[] {
  const extra: number[] = [...sorted]
  for (let i = 0; i < sorted.length - 1; i++) {
    const gap = sorted[i + 1] - sorted[i]
    if (gap > 28) extra.push((sorted[i] + sorted[i + 1]) / 2)
  }
  return dedupeSorted(extra, keepExact)
}

function buildGridCoords(
  a: number,
  b: number,
  aStub: number | undefined,
  bStub: number | undefined,
  boxes: readonly Box[],
  axis: 'x' | 'y',
  size: 'width' | 'height',
  clearance: number,
  lane: number,
): number[] {
  const exact = [a, b, ...(aStub !== undefined ? [aStub] : []), ...(bStub !== undefined ? [bStub] : [])]
  const raw = [...exact, (a + b) / 2]
  if (lane !== 0) raw.push((a + b) / 2 + lane)
  for (const box of boxes) {
    if (box[size] <= 0) continue
    raw.push(box[axis] - clearance - 1, box[axis] + box[size] + clearance + 1)
  }
  const base = dedupeSorted(raw, exact)
  const withMidpoints = addCorridorMidpoints(base, exact)
  if (withMidpoints.length <= 56) return withMidpoints
  // Keep exact endpoints/stubs and nearest coordinates around start/end if dense.
  const keepSet = new Set(exact)
  const mid = (a + b) / 2
  const ranked = withMidpoints
    .filter(v => !keepSet.has(v))
    .sort((u, v) => Math.abs(u - mid) - Math.abs(v - mid))
    .slice(0, 52)
  return dedupeSorted([...exact, ...ranked], exact)
}

function nearestIndex(coords: readonly number[], value: number): number {
  let best = 0
  let bestDist = Infinity
  for (let i = 0; i < coords.length; i++) {
    const d = Math.abs(coords[i] - value)
    if (d < bestDist) {
      bestDist = d
      best = i
    }
  }
  return best
}

function searchGrid(
  start: Point,
  end: Point,
  startDir: CardinalDirection | undefined,
  endDir: CardinalDirection | undefined,
  sourceBox: Box | undefined,
  targetBox: Box | undefined,
  obstacles: readonly Box[],
  hitObstacle: (bounds: Box, clearance: number) => boolean,
  clearance: number,
  lane: number,
): Point[] | undefined {
  const aExit = startDir ? stubExitCoord(start, sourceBox, startDir, STUB_LENGTH) : undefined
  const bExit = endDir ? stubExitCoord(end, targetBox, endDir, STUB_LENGTH) : undefined
  const allBoxes = [
    ...obstacles,
    ...(hasPositiveBox(sourceBox) ? [sourceBox] : []),
    ...(hasPositiveBox(targetBox) ? [targetBox] : []),
  ]
  const xs = buildGridCoords(start.x, end.x, aExit?.x, bExit?.x, allBoxes, 'x', 'width', clearance, lane)
  const ys = buildGridCoords(start.y, end.y, aExit?.y, bExit?.y, allBoxes, 'y', 'height', clearance, lane)

  const sx = nearestIndex(xs, start.x)
  const sy = nearestIndex(ys, start.y)
  const ex = nearestIndex(xs, end.x)
  const ey = nearestIndex(ys, end.y)
  const nx = xs.length
  const ny = ys.length

  // State index: ((iy * nx + ix) * 5 + dirState), dirState: 0=N, 1=E, 2=S, 3=W, 4=none
  const dirIndex = (dir: CardinalDirection): number =>
    dir === 'N' ? 0 : dir === 'E' ? 1 : dir === 'S' ? 2 : 3
  const dirs: readonly CardinalDirection[] = ['N', 'E', 'S', 'W']
  const totalStates = nx * ny * 5
  const dist = new Float64Array(totalStates).fill(Infinity)
  const prev = new Int32Array(totalStates).fill(-1)
  const visited = new Uint8Array(totalStates)

  const stateId = (ix: number, iy: number, d: number) => (iy * nx + ix) * 5 + d
  const startState = stateId(sx, sy, 4)
  dist[startState] = 0

  // Min-heap of [cost, state]
  const heapCost: number[] = [0]
  const heapState: number[] = [startState]
  const push = (c: number, s: number) => {
    heapCost.push(c)
    heapState.push(s)
    let i = heapCost.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (heapCost[p] <= heapCost[i]) break
      ;[heapCost[p], heapCost[i]] = [heapCost[i], heapCost[p]]
      ;[heapState[p], heapState[i]] = [heapState[i], heapState[p]]
      i = p
    }
  }
  const pop = (): [number, number] | undefined => {
    if (!heapCost.length) return undefined
    const topC = heapCost[0], topS = heapState[0]
    const lastC = heapCost.pop()!, lastS = heapState.pop()!
    if (heapCost.length) {
      heapCost[0] = lastC
      heapState[0] = lastS
      let i = 0
      const len = heapCost.length
      while (true) {
        let smallest = i
        const l = i * 2 + 1, r = l + 1
        if (l < len && heapCost[l] < heapCost[smallest]) smallest = l
        if (r < len && heapCost[r] < heapCost[smallest]) smallest = r
        if (smallest === i) break
        ;[heapCost[i], heapCost[smallest]] = [heapCost[smallest], heapCost[i]]
        ;[heapState[i], heapState[smallest]] = [heapState[smallest], heapState[i]]
        i = smallest
      }
    }
    return [topC, topS]
  }

  const requiredEndArrival = endDir ? dirIndex(oppositeDirection(endDir)) : -1
  let bestEndState = -1
  let bestEndCost = Infinity

  const segAllowed = (
    p0: Point,
    p1: Point,
    stepDir: CardinalDirection,
    fromStart: boolean,
    toEnd: boolean,
  ): { ok: boolean; penalty: number } => {
    const bounds = routeBounds(p0, p1)
    if (hitObstacle(bounds, clearance)) {
      // Allow exiting/entering a tight endpoint only if it doesn't hit the unpadded obstacle body.
      if ((fromStart || toEnd) && !hitObstacle(bounds, 1)) {
        // Check self boxes too before permitting tight endpoint step.
      } else {
        return { ok: false, penalty: 0 }
      }
    }
    let penalty = hitObstacle(bounds, clearance) ? 120 : 0

    // Self-box clearance & interior exclusion
    const checkSelf = (box: Box | undefined, isTerminalEnd: boolean, portDir: CardinalDirection | undefined) => {
      if (!hasPositiveBox(box)) return true
      if (isTerminalEnd) {
        // Must move outward from the port face along portDir (or opposite for arrival) and not cut inward.
        if (portDir && stepDir === (fromStart ? portDir : oppositeDirection(portDir))) {
          return true
        }
        return !segmentCrossesInterior(p0, p1, box)
      }
      if (segmentCrossesInterior(p0, p1, box)) return false
      if (overlaps(bounds, padBox(box, clearance))) penalty += 14
      return true
    }

    if (!checkSelf(sourceBox, fromStart, startDir)) return { ok: false, penalty: 0 }
    if (!checkSelf(targetBox, toEnd, endDir)) return { ok: false, penalty: 0 }
    return { ok: true, penalty }
  }

  while (heapCost.length) {
    const popped = pop()
    if (!popped) break
    const [cost, cur] = popped
    if (visited[cur]) continue
    visited[cur] = 1
    if (cost >= bestEndCost) break

    const curDir = cur % 5
    const cell = (cur - curDir) / 5
    const ix = cell % nx
    const iy = (cell - ix) / nx

    if (ix === ex && iy === ey && curDir !== 4) {
      if (requiredEndArrival === -1 || curDir === requiredEndArrival) {
        bestEndState = cur
        bestEndCost = cost
        break
      }
    }

    const p0 = { x: xs[ix], y: ys[iy] }
    const fromStart = ix === sx && iy === sy && curDir === 4

    for (let d = 0; d < 4; d++) {
      const dir = dirs[d]
      if (fromStart && startDir && dir !== startDir) continue
      // Don't allow immediate 180-degree reversal
      if (curDir !== 4 && ((curDir + 2) % 4) === d) continue

      const stepX = dir === 'E' ? 1 : dir === 'W' ? -1 : 0
      const stepY = dir === 'S' ? 1 : dir === 'N' ? -1 : 0
      const jx = ix + stepX
      const jy = iy + stepY
      if (jx < 0 || jx >= nx || jy < 0 || jy >= ny) continue

      const p1 = { x: xs[jx], y: ys[jy] }
      const toEnd = jx === ex && jy === ey
      if (toEnd && requiredEndArrival !== -1 && d !== requiredEndArrival) continue

      const { ok, penalty } = segAllowed(p0, p1, dir, fromStart, toEnd)
      if (!ok) continue

      const segLen = Math.abs(p1.x - p0.x) + Math.abs(p1.y - p0.y)
      const turned = curDir !== 4 && curDir !== d ? TURN_PENALTY : 0
      const nextCost = cost + segLen + turned + penalty
      const nextState = stateId(jx, jy, d)
      if (nextCost < dist[nextState]) {
        dist[nextState] = nextCost
        prev[nextState] = cur
        push(nextCost, nextState)
      }
    }
  }

  if (bestEndState === -1) return undefined

  const reversed: Point[] = []
  let cursor = bestEndState
  while (cursor !== -1) {
    const d = cursor % 5
    const cell = (cursor - d) / 5
    const ix = cell % nx
    const iy = (cell - ix) / nx
    reversed.push({ x: xs[ix], y: ys[iy] })
    cursor = prev[cursor]
  }
  reversed.reverse()
  return normalizeRoute(reversed, true)
}

export function automaticOrthogonalRoute(
  start: Point,
  end: Point,
  preferred: Point[],
  obstacles: readonly Box[],
  intersects?: (segment: Box, clearance: number) => boolean,
  context?: Omit<OrthogonalRouteContext, 'start' | 'end' | 'preferred' | 'obstacles' | 'intersects'>,
): Point[] {
  const clearance = DEFAULT_CLEARANCE
  const hit = intersects ?? ((box, pad) => obstacles.some(obstacle => overlaps(padBox(box, pad), obstacle)))
  const startDir = context?.startDir
  const endDir = context?.endDir
  const sourceBox = context?.sourceBox
  const targetBox = context?.targetBox
  const lane = context?.lane ?? 0

  const normalizedPreferred = normalizeRoute(preferred, true)
  if (isRouteClean(normalizedPreferred, startDir, endDir, sourceBox, targetBox, hit, clearance)) {
    return normalizedPreferred
  }

  for (const activeClearance of [clearance, 4, 0]) {
    const found = searchGrid(
      start, end, startDir, endDir, sourceBox, targetBox, obstacles, hit, activeClearance, lane,
    )
    if (found && found.length >= 2) return found
  }

  // Fallback: simple channel search preserving orthogonality
  const channels = (first: number, last: number, axis: 'x' | 'y', size: 'width' | 'height') => {
    const midpoint = (first + last) / 2
    const blocked = obstacles.flatMap(box => [box[axis] - clearance - 1, box[axis] + box[size] + clearance + 1])
      .sort((a, b) => Math.abs(a - midpoint) - Math.abs(b - midpoint) || a - b)
    return [...new Set([first, last, midpoint, ...blocked, midpoint - 64, midpoint + 64, midpoint - 160, midpoint + 160])].slice(0, 24)
  }
  const throughX = (x: number) => [start, { x, y: start.y }, { x, y: end.y }, end]
  const throughY = (y: number) => [start, { x: start.x, y }, { x: end.x, y }, end]
  let best = normalizedPreferred
  let bestScore = Infinity
  for (const candidate of [
    ...channels(start.x, end.x, 'x', 'width').map(throughX),
    ...channels(start.y, end.y, 'y', 'height').map(throughY),
  ]) {
    const route = normalizeRoute(candidate, true)
    const cost = routeSegments(route).reduce((sum, { start: s, end: e }) => {
      const bounds = routeBounds(s, e)
      return sum + bounds.width + bounds.height + 18 + (hit(bounds, clearance) ? 1e10 : 0)
    }, 0)
    if (cost < bestScore) {
      best = route
      bestScore = cost
    }
  }
  return best
}
