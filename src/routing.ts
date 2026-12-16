import type { Link, Point } from './domain.ts'

export type Box = Point & { width: number; height: number }
export const add = (a: Point, b: Point) => ({ x: a.x + b.x, y: a.y + b.y })
export const subtract = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y })
const scale = (a: Point, n: number) => ({ x: a.x * n, y: a.y * n })
const mix = (a: Point, b: Point, t: number) => add(scale(a, 1 - t), scale(b, t))
const center = (box: Box) => add(box, { x: box.width / 2, y: box.height / 2 })
const coordinates = (p: Point) => `${p.x} ${p.y}`
const inside = (point: Point, box: Box, pad = 9) =>
  point.x > box.x - pad && point.x < box.x + box.width + pad &&
  point.y > box.y - pad && point.y < box.y + box.height + pad

function anchor(box: Box, toward: Point): Point {
  const middle = center(box)
  const delta = subtract(toward, middle)
  const ratio = Math.max(Math.abs(delta.x) / (box.width / 2), Math.abs(delta.y) / (box.height / 2))
  return ratio ? add(middle, scale(delta, 1 / ratio)) : add(middle, { x: box.width / 2, y: 0 })
}

export type RouteChoice = { extra: number; vertical: boolean; detour: boolean; side: number; labelIndex: number }
type RouteInput = { link: Link; source: Box; target: Box; lane: number; proxy: boolean; obstacles: Box[]; labels?: Box[]; choice?: RouteChoice; obstacleAt?: (point: Point) => boolean; labelAt?: (box: Box) => boolean }

export function routeRelationship({ link, source, target, lane, proxy, obstacles, labels = [], choice, obstacleAt, labelAt }: RouteInput) {
  const geometry = proxy ? undefined : link.geometry
  const start = center(source), end = center(target)
  const self = link.source === link.target
  const middle = mix(start, end, 0.5)
  const vector = subtract(end, start)
  const length = Math.hypot(vector.x, vector.y) || 1
  // Canonical orientation keeps reverse-direction links in separate lanes too.
  const sign = link.source < link.target ? 1 : -1
  const normal = { x: -vector.y / length * sign, y: vector.x / length * sign }
  const baseline = self ? { x: source.x + source.width + 75 + lane, y: source.y - 55 - lane } : middle
  const waypoints = geometry?.waypoints?.map((offset, index, list) =>
    add(mix(start, end, (index + 1) / (list.length + 1)), offset)) ?? []
  const candidates = self || geometry?.control || waypoints.length
    ? [0] : choice ? [choice.extra] : [0, 65, -65, 140, -140, 250, -250, 370, -370]
  const options = candidates.map(extra => {
    const control = geometry?.control ? add(baseline, geometry.control)
      : self ? baseline : add(middle, scale(normal, lane * 2 + extra));
    const points = waypoints.length ? waypoints : [control]
    const direct = !self && link.style.routing === 'straight' && !waypoints.length && !geometry?.control && lane === 0 && extra === 0
    const vertical = choice?.vertical ?? (Math.abs(vector.y) > Math.abs(vector.x))
    // A lateral detour leaves and enters on the same side near aligned endpoints.
    const lateral = vertical ? control.x - middle.x : control.y - middle.y
    const side = choice?.side ?? Math.sign(lateral)
    const detour = choice?.detour ?? (!self && !direct && !waypoints.length && Math.abs(lateral) >
      (vertical ? Math.abs(vector.x) / 2 + 20 : Math.abs(vector.y) / 2 + 20))
    const sideAnchor = (box: Box) => add(center(box), vertical
      ? { x: side * box.width / 2, y: 0 } : { x: 0, y: side * box.height / 2 })
    const a = self ? { x: source.x + source.width, y: start.y } : detour ? sideAnchor(source) : anchor(source, direct ? end : points[0])
    const b = self ? { x: start.x, y: source.y } : detour ? sideAnchor(target) : anchor(target, direct ? start : points.at(-1)!)
    let path: string
    let samples: Point[]
    if (self && !waypoints.length && link.style.routing !== 'elbow') {
      const second = { x: control.x - source.width, y: control.y - 40 }
      path = `M ${coordinates(a)} C ${coordinates(control)} ${coordinates(second)} ${coordinates(b)}`
      samples = Array.from({ length: 21 }, (_, index) => {
        const t = index / 20
        return mix(mix(mix(a, control, t), mix(control, second, t), t), mix(mix(control, second, t), mix(second, b, t), t), t)
      })
    } else if (!waypoints.length && !self && link.style.routing === 'curve') {
      path = `M ${coordinates(a)} Q ${coordinates(control)} ${coordinates(b)}`
      samples = Array.from({ length: 21 }, (_, index) => {
        const t = index / 20
        return mix(mix(a, control, t), mix(control, b, t), t)
      })
    } else {
      const stops = direct ? [a, b] : [a, ...points, b]
      const polyline = [a]
      if (link.style.routing === 'elbow' && !waypoints.length && !self) {
        const crosswise = detour === vertical
        const x = detour ? control.x : (a.x + b.x) / 2
        const y = detour ? control.y : (a.y + b.y) / 2
        polyline.push(...(crosswise
          ? [{ x, y: a.y }, { x, y: b.y }, b]
          : [{ x: a.x, y }, { x: b.x, y }, b]))
      } else for (let i = 1; i < stops.length; i++) {
        const previous = stops[i - 1], next = stops[i]
        if (link.style.routing === 'elbow') {
          polyline.push({ x: next.x, y: previous.y })
        }
        polyline.push(next)
      }
      path = 'M ' + polyline.map(coordinates).join(' L ')
      const lengths = polyline.slice(1).map((point, index) => Math.hypot(point.x - polyline[index].x, point.y - polyline[index].y))
      const total = lengths.reduce((sum, length) => sum + length, 0)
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
    const score = Math.abs(extra) / 60 + (candidates.length === 1 ? 0 : samples.reduce((sum, point) =>
      sum + ((obstacleAt?.(point) ?? obstacles.some(box => inside(point, box))) ? 3 : 0), 0))
    return { path, control, labelBase, score, samples, extra, vertical, detour, side }
  })
  const best = options.reduce((a, b) => a.score <= b.score ? a : b)
  const width = Math.min(165, Math.max(44, (link.title || 'Relationship').length * 6 + 22))
  const blocked = [...obstacles, source, target, ...labels]
  const candidatesForLabel = [10, 8, 12, 6, 14, 4, 16]
  const labelIndex = choice?.labelIndex ?? candidatesForLabel.find(index => {
    const point = best.samples[index]
    if (labelAt) return !labelAt({ x: point.x - width / 2, y: point.y - 8, width, height: 16 })
    return !blocked.some(box => Math.abs(point.x - center(box).x) < (width + box.width) / 2 + 3 &&
      Math.abs(point.y - center(box).y) < (16 + box.height) / 2 + 3)
  }) ?? 10
  const automaticLabel = best.samples[labelIndex]
  const preferred = geometry?.label ? add(best.labelBase, geometry.label) : automaticLabel
  const distance = (point: Point) => Math.hypot(point.x - preferred.x, point.y - preferred.y)
  let label = automaticLabel
  if (geometry?.label) {
    for (let i = 3; i < best.samples.length - 4; i++) {
      const start = best.samples[i], end = best.samples[i + 1]
      const delta = subtract(end, start), offset = subtract(preferred, start)
      const fraction = (delta.x * offset.x + delta.y * offset.y) / (delta.x ** 2 + delta.y ** 2 || 1)
      const nearest = mix(start, end, Math.max(0, Math.min(1, fraction)))
      if (distance(nearest) < distance(label)) label = nearest
    }
  }
  const noteBase = add(automaticLabel, { x: 0, y: 22 })
  return { ...best, choice: { extra: best.extra, vertical: best.vertical, detour: best.detour, side: best.side, labelIndex }, baseline, waypoints, label, noteBase, note: geometry?.note ? add(noteBase, geometry.note) : noteBase,
    labelBox: { x: label.x - width / 2, y: label.y - 8, width, height: 16 } }
}

export function waypointOffsets(points: Point[], source: Box, target: Box) {
  return points.map((point, index) => subtract(point, mix(center(source), center(target), (index + 1) / (points.length + 1))))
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
