import {
  MIN_ENTITY_SIZES,
  isConnectableEntity,
  supportsCustomPorts,
  type CustomConnectionPort,
  type CustomPortPosition,
  type AnchorSpec,
  type ConnectorEndpoint,
  type Point,
  type ShapeKind,
  type Size,
  type VisualEntity,
} from '../domain/entities.ts'
import { columnPortIds, TABLE_HEADER_HEIGHT } from '../semantic/ports.ts'
import { resolveEntitySize } from './text-layout.ts'

export type Box = Point & Size

export function boxCenter(box: Box): Point {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

export function resolveEndpointPoint(
  endpoint: ConnectorEndpoint,
  resolveEntityBox?: (entityId: string) => Box | undefined,
): Point {
  if (endpoint.kind === 'free') return endpoint.point
  const box = resolveEntityBox?.(endpoint.entityId)
  if (!box) return { x: 0, y: 0 }
  if (endpoint.anchor?.mode === 'perimeter') {
    return {
      x: box.x + endpoint.anchor.nx * box.width,
      y: box.y + endpoint.anchor.ny * box.height,
    }
  }
  return boxCenter(box)
}

export function getEntityBounds(
  entity: VisualEntity,
  measured?: Size,
  resolveEntityBox?: (entityId: string) => Box | undefined,
): Box {
  if (entity.kind === 'mindmap') {
    const size = resolveEntitySize(entity, measured)
    return { x: entity.position.x, y: entity.position.y, width: size.width, height: size.height }
  }
  if (entity.kind === 'line') {
    const pad = 8
    const a = resolveEndpointPoint(entity.start, resolveEntityBox)
    const b = resolveEndpointPoint(entity.end, resolveEntityBox)
    const minX = Math.min(a.x, b.x) - pad
    const minY = Math.min(a.y, b.y) - pad
    const maxX = Math.max(a.x, b.x) + pad
    const maxY = Math.max(a.y, b.y) + pad
    return {
      x: minX,
      y: minY,
      width: Math.max(16, maxX - minX),
      height: Math.max(16, maxY - minY),
    }
  }
  const size = resolveEntitySize(entity, measured)
  return {
    x: entity.position.x,
    y: entity.position.y,
    width: size.width,
    height: size.height,
  }
}

export function getBoxAnchor(box: Box, toward: Point): Point {
  const middle = boxCenter(box)
  const dx = toward.x - middle.x
  const dy = toward.y - middle.y
  const rx = box.width / 2
  const ry = box.height / 2
  if (rx <= 0 || ry <= 0) return middle
  const ratio = Math.max(Math.abs(dx) / rx, Math.abs(dy) / ry)
  if (!ratio || !Number.isFinite(ratio)) {
    return { x: middle.x + rx, y: middle.y }
  }
  return { x: middle.x + dx / ratio, y: middle.y + dy / ratio }
}

function intersectEllipsePerimeter(cx: number, cy: number, rx: number, ry: number, dx: number, dy: number): Point {
  const denom = Math.hypot(dx / rx, dy / ry)
  if (!denom || !Number.isFinite(denom)) return { x: cx + rx, y: cy }
  const t = 1 / denom
  return { x: cx + dx * t, y: cy + dy * t }
}

function intersectOffsetEllipse(
  rayOrigin: Point,
  dx: number,
  dy: number,
  ellipseCenter: Point,
  rx: number,
  ry: number,
): Point | undefined {
  const ox = rayOrigin.x - ellipseCenter.x
  const oy = rayOrigin.y - ellipseCenter.y
  const rx2 = rx * rx
  const ry2 = ry * ry
  const a = (dx * dx) / rx2 + (dy * dy) / ry2
  if (a <= 0) return undefined
  const b = (ox * dx) / rx2 + (oy * dy) / ry2
  const c = (ox * ox) / rx2 + (oy * oy) / ry2 - 1
  const disc = b * b - a * c
  if (disc < 0) return undefined
  const t = (-b + Math.sqrt(disc)) / a
  if (!Number.isFinite(t) || t <= 0) return undefined
  return { x: rayOrigin.x + dx * t, y: rayOrigin.y + dy * t }
}

export function resolveAnchorTarget(box: Box, toward: Point, anchor?: AnchorSpec): Point {
  if (anchor?.mode === 'perimeter') {
    return {
      x: box.x + anchor.nx * box.width,
      y: box.y + anchor.ny * box.height,
    }
  }
  return toward
}

export function portPositionInBox(box: Box, position: CustomPortPosition): Point {
  if (position.mode === 'normalized') return { x: box.x + box.width * position.x, y: box.y + box.height * position.y }
  const { edge, offset } = position
  const horizontal = edge === 'top' || edge === 'bottom'
  return {
    x: box.x + box.width * (horizontal ? offset : edge === 'right' ? 1 : 0),
    y: box.y + box.height * (horizontal ? edge === 'bottom' ? 1 : 0 : offset),
  }
}

export function perimeterPortPosition(box: Box, point: Point): CustomPortPosition {
  const projected = getBoxAnchor(box, point)
  const x = Math.max(0, Math.min(1, (projected.x - box.x) / box.width))
  const y = Math.max(0, Math.min(1, (projected.y - box.y) / box.height))
  if (x < 1e-6 || x > 1 - 1e-6) return { mode: 'perimeter', edge: x < 0.5 ? 'left' : 'right', offset: y }
  return { mode: 'perimeter', edge: y < 0.5 ? 'top' : 'bottom', offset: x }
}

export function getConnectionAnchor(
  entity: Pick<VisualEntity, 'kind'> & { shape?: ShapeKind; style?: unknown; semanticType?: string; data?: Record<string, unknown>; ports?: CustomConnectionPort[] },
  box: Box,
  toward: Point,
  anchor?: AnchorSpec,
): Point {
  if (anchor?.mode === 'port') {
    const port = entity.ports?.find(item => item.id === anchor.portId)
    if (port) {
      const point = portPositionInBox(box, port.position)
      return port.position.mode === 'normalized' ? point : getConnectionAnchor(entity, box, point)
    }
  }
  if (anchor?.mode === 'port' && entity.semanticType === 'erd-table' && entity.data) {
    const ports = columnPortIds(entity.data)
    const row = ports.indexOf(anchor.portId)
    if (row !== -1) {
      const rowHeight = Math.max(0, box.height - TABLE_HEADER_HEIGHT) / ports.length
      return { x: toward.x < box.x + box.width / 2 ? box.x : box.x + box.width, y: box.y + TABLE_HEADER_HEIGHT + (row + 0.5) * rowHeight }
    }
  }
  const effectiveToward = resolveAnchorTarget(box, toward, anchor)
  const middle = boxCenter(box)
  const dx = effectiveToward.x - middle.x
  const dy = effectiveToward.y - middle.y
  const rx = box.width / 2
  const ry = box.height / 2
  if (rx <= 0 || ry <= 0) return middle
  if (Math.hypot(dx, dy) < 1e-6) return { x: middle.x + rx, y: middle.y }

  if (entity.kind === 'shape') {
    if (entity.shape === 'ellipse') {
      return intersectEllipsePerimeter(middle.x, middle.y, rx, ry, dx, dy)
    }
    if (entity.shape === 'circle') {
      const r = Math.min(rx, ry)
      return intersectEllipsePerimeter(middle.x, middle.y, r, r, dx, dy)
    }
    if (entity.shape === 'diamond') {
      const denom = Math.abs(dx) / rx + Math.abs(dy) / ry
      const t = denom > 0 ? 1 / denom : 1
      return { x: middle.x + dx * t, y: middle.y + dy * t }
    }
    if (entity.shape === 'rounded-rectangle') {
      const rectPt = getBoxAnchor(box, effectiveToward)
      const styleObj = entity.style as { cornerRadius?: number } | undefined
      const r = Math.min(styleObj?.cornerRadius ?? 18, rx, ry)
      if (r <= 0.5) return rectPt
      if (Math.abs(rectPt.x - middle.x) > rx - r && Math.abs(rectPt.y - middle.y) > ry - r) {
        const arcCenter = {
          x: middle.x + Math.sign(dx) * (rx - r),
          y: middle.y + Math.sign(dy) * (ry - r),
        }
        const hit = intersectOffsetEllipse(middle, dx, dy, arcCenter, r, r)
        if (hit) return hit
      }
      return rectPt
    }
    if (entity.shape === 'cylinder') {
      const rectPt = getBoxAnchor(box, effectiveToward)
      const capRy = Math.min(ry * 0.24, 18)
      if (Math.abs(rectPt.y - middle.y) <= ry - capRy) return rectPt
      const capCenter = {
        x: middle.x,
        y: middle.y + Math.sign(dy) * (ry - capRy),
      }
      return intersectOffsetEllipse(middle, dx, dy, capCenter, rx, capRy) ?? rectPt
    }
  }

  return getBoxAnchor(box, effectiveToward)
}

export function pointToSegmentDistance(point: Point, a: Point, b: Point): number {
  const vx = b.x - a.x
  const vy = b.y - a.y
  const lenSq = vx * vx + vy * vy
  if (lenSq <= 1e-9) return Math.hypot(point.x - a.x, point.y - a.y)
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * vx + (point.y - a.y) * vy) / lenSq))
  return Math.hypot(point.x - (a.x + t * vx), point.y - (a.y + t * vy))
}

export function hitTestLinePath(points: Point[], point: Point, tolerance: number): boolean {
  if (points.length === 0) return false
  if (points.length === 1) return Math.hypot(point.x - points[0].x, point.y - points[0].y) <= tolerance
  for (let i = 1; i < points.length; i++) {
    if (pointToSegmentDistance(point, points[i - 1], points[i]) <= tolerance) return true
  }
  return false
}

export function hitTestEntity(
  entity: VisualEntity,
  point: Point,
  measured?: Size,
  tolerance = 4,
  resolveEntityBox?: (entityId: string) => Box | undefined,
): boolean {
  if (entity.kind === 'line') {
    const a = resolveEndpointPoint(entity.start, resolveEntityBox)
    const b = resolveEndpointPoint(entity.end, resolveEntityBox)
    return pointToSegmentDistance(point, a, b) <= Math.max(8, entity.style.width / 2 + tolerance)
  }
  const box = getEntityBounds(entity, measured)
  if (
    point.x < box.x - tolerance ||
    point.x > box.x + box.width + tolerance ||
    point.y < box.y - tolerance ||
    point.y > box.y + box.height + tolerance
  ) {
    return false
  }
  if (entity.kind === 'shape') {
    const c = boxCenter(box)
    const rx = box.width / 2 + tolerance
    const ry = box.height / 2 + tolerance
    const dx = Math.abs(point.x - c.x)
    const dy = Math.abs(point.y - c.y)
    if (entity.shape === 'ellipse') {
      return (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1
    }
    if (entity.shape === 'circle') {
      const r = Math.min(box.width, box.height) / 2 + tolerance
      return dx * dx + dy * dy <= r * r
    }
    if (entity.shape === 'diamond') {
      return dx / rx + dy / ry <= 1
    }
    if (entity.shape === 'rounded-rectangle') {
      const r = Math.min(entity.style.cornerRadius ?? 18, box.width / 2, box.height / 2)
      const innerX = Math.max(0, box.width / 2 - r)
      const innerY = Math.max(0, box.height / 2 - r)
      if (dx > innerX && dy > innerY) {
        return Math.hypot(dx - innerX, dy - innerY) <= r + tolerance
      }
    }
  }
  return true
}

export function clampResize(
  kind: keyof typeof MIN_ENTITY_SIZES,
  size: Size,
  aspectLocked = false,
): Size {
  const min = MIN_ENTITY_SIZES[kind]
  const width = Math.max(min.width, Number.isFinite(size.width) ? size.width : min.width)
  const height = Math.max(min.height, Number.isFinite(size.height) ? size.height : min.height)
  if (aspectLocked) {
    const side = Math.max(min.width, min.height, Math.max(width, height))
    return { width: side, height: side }
  }
  return { width, height }
}

export interface AttachmentCandidate {
  entity: VisualEntity
  box: Box
  anchor: AnchorSpec
  snapPoint: Point
  perimeterDistance: number
  inside: boolean
  isContainer: boolean
  order: number
}

const CARDINAL_NORMALS: readonly Point[] = [
  { x: 0.5, y: 0 },
  { x: 1, y: 0.5 },
  { x: 0.5, y: 1 },
  { x: 0, y: 0.5 },
]

export function evaluateAttachmentCandidate(
  entity: VisualEntity,
  box: Box,
  pointer: Point,
  zoom: number,
  order: number,
  oppositePoint?: Point,
): AttachmentCandidate | undefined {
  if (!isConnectableEntity(entity) || box.width <= 0 || box.height <= 0) return undefined
  const safeZoom = Math.max(0.2, zoom)
  const tolerance = 14 / safeZoom
  const perimeterBand = 10 / safeZoom
  const cardinalSnap = 7 / safeZoom
  const inside = hitTestEntity(entity, pointer, box, 0)
  const near = inside || hitTestEntity(entity, pointer, box, tolerance)
  if (!near) return undefined

  let custom: AttachmentCandidate | undefined
  for (const port of supportsCustomPorts(entity) ? entity.ports ?? [] : []) {
    const anchor: AnchorSpec = { mode: 'port', portId: port.id }
    const snapPoint = getConnectionAnchor(entity, box, pointer, anchor)
    const distance = Math.hypot(pointer.x - snapPoint.x, pointer.y - snapPoint.y)
    if (distance <= 12 / safeZoom && (!custom || distance < custom.perimeterDistance)) {
      custom = { entity, box, anchor, snapPoint, perimeterDistance: distance, inside, isContainer: entity.kind === 'container', order }
    }
  }
  if (custom) return custom

  const center = boxCenter(box)
  const perimeterPt = getConnectionAnchor(entity, box, pointer)
  const perimeterDist = Math.hypot(pointer.x - perimeterPt.x, pointer.y - perimeterPt.y)

  // Containers only attach along their border band so drawing freely inside a container is unimpeded.
  if (entity.kind === 'container' && perimeterDist > tolerance) {
    return undefined
  }

  if (entity.kind === 'semantic' && entity.semanticType === 'erd-table' && pointer.y >= box.y + TABLE_HEADER_HEIGHT) {
    const ports = columnPortIds(entity.data)
    const row = Math.floor((pointer.y - box.y - TABLE_HEADER_HEIGHT) / (box.height - TABLE_HEADER_HEIGHT) * ports.length)
    const portId = ports[row]
    if (portId && Math.min(Math.abs(pointer.x - box.x), Math.abs(pointer.x - box.x - box.width)) <= tolerance) {
      const anchor: AnchorSpec = { mode: 'port', portId }
      const snapPoint = getConnectionAnchor(entity, box, pointer, anchor)
      return { entity, box, anchor, snapPoint, perimeterDistance: Math.hypot(pointer.x - snapPoint.x, pointer.y - snapPoint.y), inside, isContainer: false, order }
    }
  }

  let anchor: AnchorSpec = { mode: 'auto' }
  let snapPoint = oppositePoint ? getConnectionAnchor(entity, box, oppositePoint) : perimeterPt
  if (!inside || perimeterDist <= perimeterBand || entity.kind === 'container') {
    let bestAnchorPt: Point = perimeterPt
    let minCardinal = Infinity
    for (const c of CARDINAL_NORMALS) {
      const worldPt = getConnectionAnchor(entity, box, {
        x: box.x + c.x * box.width,
        y: box.y + c.y * box.height,
      })
      const d = Math.hypot(pointer.x - worldPt.x, pointer.y - worldPt.y)
      if (d <= cardinalSnap && d < minCardinal) {
        minCardinal = d
        bestAnchorPt = worldPt
        anchor = { mode: 'perimeter', nx: c.x, ny: c.y }
      }
    }
    if (anchor.mode === 'auto') {
      const nx = Math.max(0, Math.min(1, (perimeterPt.x - box.x) / box.width))
      const ny = Math.max(0, Math.min(1, (perimeterPt.y - box.y) / box.height))
      if (Math.hypot(nx - 0.5, ny - 0.5) > 1e-4) {
        anchor = { mode: 'perimeter', nx: Number(nx.toFixed(4)), ny: Number(ny.toFixed(4)) }
        bestAnchorPt = getConnectionAnchor(entity, box, center, anchor)
      }
    }
    snapPoint = bestAnchorPt
  }

  return {
    entity,
    box,
    anchor,
    snapPoint,
    perimeterDistance: perimeterDist,
    inside,
    isContainer: entity.kind === 'container',
    order,
  }
}

export function pickBestAttachmentCandidate(candidates: AttachmentCandidate[]): AttachmentCandidate | undefined {
  if (!candidates.length) return undefined
  return [...candidates].sort((a, b) => {
    if (a.anchor.mode === 'port' || b.anchor.mode === 'port') {
      if (a.anchor.mode !== b.anchor.mode) return a.anchor.mode === 'port' ? -1 : 1
      if (a.perimeterDistance !== b.perimeterDistance) return a.perimeterDistance - b.perimeterDistance
    }
    // 1. Foreground primitives take precedence over container borders unless container edge is much closer.
    if (a.isContainer !== b.isContainer) return a.isContainer ? 1 : -1
    // 2. Pointer strictly inside entity beats halo-only hit.
    if (a.inside !== b.inside) return a.inside ? -1 : 1
    // 3. When overlapping, smaller area (deeper nested / more specific) beats larger enclosing entity.
    const areaA = a.box.width * a.box.height
    const areaB = b.box.width * b.box.height
    if (Math.abs(areaA - areaB) > 1) return areaA - areaB
    // 4. Higher stacking order wins ties, then closer perimeter distance, then deterministic ID.
    if (a.order !== b.order) return b.order - a.order
    if (Math.abs(a.perimeterDistance - b.perimeterDistance) > 0.5) return a.perimeterDistance - b.perimeterDistance
    return a.entity.id < b.entity.id ? -1 : a.entity.id > b.entity.id ? 1 : 0
  })[0]
}
