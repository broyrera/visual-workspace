import {
  MINDMAP_CARD_SIZE,
  MIN_ENTITY_SIZES,
  type Point,
  type ShapeKind,
  type Size,
  type VisualEntity,
} from './entities.ts'

export type Box = Point & Size

export function boxCenter(box: Box): Point {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

export function getEntityBounds(entity: VisualEntity, measured?: Size): Box {
  if (entity.kind === 'mindmap') {
    const size = measured ?? MINDMAP_CARD_SIZE
    return { x: entity.position.x, y: entity.position.y, width: size.width, height: size.height }
  }
  if (entity.kind === 'line') {
    const pad = 8
    const minX = Math.min(entity.position.x, entity.end.x) - pad
    const minY = Math.min(entity.position.y, entity.end.y) - pad
    const maxX = Math.max(entity.position.x, entity.end.x) + pad
    const maxY = Math.max(entity.position.y, entity.end.y) + pad
    return {
      x: minX,
      y: minY,
      width: Math.max(16, maxX - minX),
      height: Math.max(16, maxY - minY),
    }
  }
  return {
    x: entity.position.x,
    y: entity.position.y,
    width: entity.size.width,
    height: entity.size.height,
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

export function getConnectionAnchor(
  entity: Pick<VisualEntity, 'kind'> & { shape?: ShapeKind; style?: unknown },
  box: Box,
  toward: Point,
): Point {
  const middle = boxCenter(box)
  const dx = toward.x - middle.x
  const dy = toward.y - middle.y
  const rx = box.width / 2
  const ry = box.height / 2
  if (rx <= 0 || ry <= 0) return middle
  if (Math.hypot(dx, dy) < 1e-6) return { x: middle.x + rx, y: middle.y }

  if (entity.kind === 'shape') {
    if (entity.shape === 'ellipse') {
      return intersectEllipsePerimeter(middle.x, middle.y, rx, ry, dx, dy)
    }
    if (entity.shape === 'diamond') {
      const denom = Math.abs(dx) / rx + Math.abs(dy) / ry
      const t = denom > 0 ? 1 / denom : 1
      return { x: middle.x + dx * t, y: middle.y + dy * t }
    }
    if (entity.shape === 'rounded-rectangle') {
      const rectPt = getBoxAnchor(box, toward)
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
      const rectPt = getBoxAnchor(box, toward)
      const capRy = Math.min(ry * 0.24, 18)
      if (Math.abs(rectPt.y - middle.y) <= ry - capRy) return rectPt
      const capCenter = {
        x: middle.x,
        y: middle.y + Math.sign(dy) * (ry - capRy),
      }
      return intersectOffsetEllipse(middle, dx, dy, capCenter, rx, capRy) ?? rectPt
    }
  }

  return getBoxAnchor(box, toward)
}

export function pointToSegmentDistance(point: Point, a: Point, b: Point): number {
  const vx = b.x - a.x
  const vy = b.y - a.y
  const lenSq = vx * vx + vy * vy
  if (lenSq <= 1e-9) return Math.hypot(point.x - a.x, point.y - a.y)
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * vx + (point.y - a.y) * vy) / lenSq))
  return Math.hypot(point.x - (a.x + t * vx), point.y - (a.y + t * vy))
}

export function hitTestEntity(entity: VisualEntity, point: Point, measured?: Size, tolerance = 4): boolean {
  if (entity.kind === 'line') {
    return pointToSegmentDistance(point, entity.position, entity.end) <= Math.max(8, entity.style.width / 2 + tolerance)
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
