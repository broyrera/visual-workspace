import {
  isCompositionParent,
  type Board,
  type ContainerEntity,
  type GroupEntity,
  type Link,
  type Point,
  type Size,
  type VisualEntity,
} from './domain.ts'
import { getEntityBounds, type Box } from '../geometry/geometry.ts'
import { getContainerHeaderReserve } from '../geometry/text-layout.ts'

export interface CompositionIndex {
  entityMap: Map<string, VisualEntity>
  entityOrder: Map<string, number>
  connectionMap: Map<string, Link>
  parentById: Map<string, string | undefined>
  childrenByParent: Map<string, string[]>
  connectionChildrenByParent: Map<string, string[]>
  roots: string[]
  depthById: Map<string, number>
  preorder: string[]
  cycleIds: Set<string>
}

/**
 * Builds an iterative composition tree over entities and connections without recursion,
 * safe on arbitrarily deep chains or invalid cyclic parentId references.
 */
export function indexComposition(board: Board): CompositionIndex {
  const entityMap = new Map<string, VisualEntity>()
  const entityOrder = new Map<string, number>()
  const connectionMap = new Map<string, Link>()
  const parentById = new Map<string, string | undefined>()
  const childrenByParent = new Map<string, string[]>()
  const connectionChildrenByParent = new Map<string, string[]>()
  const roots: string[] = []
  const cycleIds = new Set<string>()

  board.entities.forEach((entity, idx) => {
    entityMap.set(entity.id, entity)
    entityOrder.set(entity.id, idx)
  })
  board.connections.forEach(conn => {
    connectionMap.set(conn.id, conn)
  })

  for (const entity of board.entities) {
    const parentId = entity.parentId
    const validParent = parentId !== undefined && parentId !== entity.id && entityMap.has(parentId)
      ? entityMap.get(parentId)
      : undefined
    if (validParent && isCompositionParent(validParent)) {
      parentById.set(entity.id, validParent.id)
      const list = childrenByParent.get(validParent.id) ?? []
      list.push(entity.id)
      childrenByParent.set(validParent.id, list)
    } else {
      parentById.set(entity.id, undefined)
      roots.push(entity.id)
    }
  }

  for (const conn of board.connections) {
    if (!conn.parentId) continue
    const parent = entityMap.get(conn.parentId)
    if (parent && isCompositionParent(parent)) {
      const list = connectionChildrenByParent.get(parent.id) ?? []
      list.push(conn.id)
      connectionChildrenByParent.set(parent.id, list)
    }
  }

  // Iterative cycle detection over parentById pointers before preorder traversal.
  for (const entity of board.entities) {
    const seen = new Set<string>()
    let cur: string | undefined = entity.id
    while (cur !== undefined) {
      if (seen.has(cur)) {
        for (const node of seen) cycleIds.add(node)
        break
      }
      seen.add(cur)
      cur = parentById.get(cur)
    }
  }

  // Iterative preorder DFS using explicit stack so container/group depth computes in one pass.
  const depthById = new Map<string, number>()
  const preorder: string[] = []
  const visited = new Set<string>()
  const stack: Array<{ id: string; depth: number }> = []
  for (let i = roots.length - 1; i >= 0; i--) {
    stack.push({ id: roots[i], depth: 0 })
  }
  while (stack.length) {
    const { id, depth } = stack.pop()!
    if (visited.has(id)) continue
    visited.add(id)
    depthById.set(id, depth)
    preorder.push(id)
    const children = childrenByParent.get(id) ?? []
    for (let i = children.length - 1; i >= 0; i--) {
      if (!visited.has(children[i])) stack.push({ id: children[i], depth: depth + 1 })
    }
  }

  return {
    entityMap,
    entityOrder,
    connectionMap,
    parentById,
    childrenByParent,
    connectionChildrenByParent,
    roots,
    depthById,
    preorder,
    cycleIds,
  }
}

export function compositionDescendants(index: CompositionIndex, rootId: string): string[] {
  const result: string[] = []
  const visited = new Set<string>([rootId])
  const queue = [...(index.childrenByParent.get(rootId) ?? [])]
  let head = 0
  while (head < queue.length) {
    const id = queue[head++]
    if (visited.has(id)) continue
    visited.add(id)
    result.push(id)
    const next = index.childrenByParent.get(id)
    if (next) {
      for (const childId of next) {
        if (!visited.has(childId)) queue.push(childId)
      }
    }
  }
  return result
}

export function compositionAncestors(index: CompositionIndex, id: string): string[] {
  const result: string[] = []
  const seen = new Set<string>([id])
  let cur = index.parentById.get(id)
  while (cur !== undefined) {
    if (seen.has(cur)) break
    seen.add(cur)
    result.push(cur)
    cur = index.parentById.get(cur)
  }
  return result
}

export function isCompositionAncestor(index: CompositionIndex, maybeAncestorId: string, id: string): boolean {
  if (maybeAncestorId === id) return false
  const seen = new Set<string>([id])
  let cur = index.parentById.get(id)
  while (cur !== undefined) {
    if (cur === maybeAncestorId) return true
    if (seen.has(cur)) return false
    seen.add(cur)
    cur = index.parentById.get(cur)
  }
  return false
}

/**
 * Given a mixed selection of ancestors and descendants, keeps only the top-most selected units
 * so moving/transforming a container or group plus its children moves every descendant once.
 */
export function deduplicateTransformIds(index: CompositionIndex, ids: readonly string[]): string[] {
  const selected = new Set(ids)
  return ids.filter(id => {
    const seen = new Set<string>([id])
    let cur = index.parentById.get(id)
    while (cur !== undefined) {
      if (selected.has(cur)) return false
      if (seen.has(cur)) break
      seen.add(cur)
      cur = index.parentById.get(cur)
    }
    return true
  })
}

export function resolveEntityBoxFromMap(
  entityMap: ReadonlyMap<string, VisualEntity>,
  sizes?: ReadonlyMap<string, Size>,
): (entityId: string) => Box | undefined {
  return entityId => {
    const target = entityMap.get(entityId)
    if (!target || target.kind === 'line') return undefined
    return getEntityBounds(target, sizes?.get(target.id))
  }
}

export function computeGroupBounds(
  board: Board,
  groupId: string,
  index: CompositionIndex = indexComposition(board),
  sizes?: ReadonlyMap<string, Size>,
  overridePositions?: ReadonlyMap<string, Point>,
): { position: Point; size: Size } | null {
  const childIds = index.childrenByParent.get(groupId) ?? []
  if (!childIds.length) return null

  const effectiveBox = (entityId: string): Box | undefined => {
    const entity = index.entityMap.get(entityId)
    if (!entity) return undefined
    if (entity.kind === 'line') {
      return getEntityBounds(entity, undefined, id => effectiveBox(id))
    }
    const base = getEntityBounds(entity, sizes?.get(entity.id))
    const over = overridePositions?.get(entity.id)
    return over ? { x: over.x, y: over.y, width: base.width, height: base.height } : base
  }

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let any = false
  for (const childId of childIds) {
    const box = effectiveBox(childId)
    if (!box) continue
    any = true
    minX = Math.min(minX, box.x)
    minY = Math.min(minY, box.y)
    maxX = Math.max(maxX, box.x + box.width)
    maxY = Math.max(maxY, box.y + box.height)
  }
  if (!any) return null
  return {
    position: { x: minX, y: minY },
    size: { width: Math.max(16, maxX - minX), height: Math.max(16, maxY - minY) },
  }
}

/**
 * Recomputes bounds for every group bottom-up (deepest groups first) so nested groups
 * automatically reflect child additions, removals, moves, or resizes.
 */
export function reconcileGroupBounds(board: Board, sizes?: ReadonlyMap<string, Size>): Board {
  const hasGroup = board.entities.some(e => e.kind === 'group')
  if (!hasGroup) return board
  const index = indexComposition(board)
  const working = new Map<string, VisualEntity>(board.entities.map(e => [e.id, e]))
  const groupsByDepth = board.entities
    .filter((e): e is GroupEntity => e.kind === 'group')
    .sort((a, b) => (index.depthById.get(b.id) ?? 0) - (index.depthById.get(a.id) ?? 0))

  let changed = false
  const boxOf = (entityId: string): Box | undefined => {
    const target = working.get(entityId)
    if (!target || target.kind === 'line') return undefined
    return getEntityBounds(target, sizes?.get(target.id))
  }

  for (const group of groupsByDepth) {
    const childIds = index.childrenByParent.get(group.id) ?? []
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    let any = false
    for (const childId of childIds) {
      const child = working.get(childId)
      if (!child) continue
      const box = child.kind === 'line'
        ? getEntityBounds(child, undefined, boxOf)
        : getEntityBounds(child, sizes?.get(child.id))
      any = true
      minX = Math.min(minX, box.x)
      minY = Math.min(minY, box.y)
      maxX = Math.max(maxX, box.x + box.width)
      maxY = Math.max(maxY, box.y + box.height)
    }
    if (!any) continue
    const nextPos = { x: minX, y: minY }
    const nextSize = { width: Math.max(16, maxX - minX), height: Math.max(16, maxY - minY) }
    const cur = working.get(group.id) as GroupEntity
    if (cur.position.x !== nextPos.x || cur.position.y !== nextPos.y ||
        cur.size.width !== nextSize.width || cur.size.height !== nextSize.height) {
      changed = true
      working.set(group.id, { ...cur, position: nextPos, size: nextSize })
    }
  }
  if (!changed) return board
  return {
    ...board,
    entities: board.entities.map(e => working.get(e.id) ?? e),
  }
}

export function findDeepestContainerAt(
  point: Point,
  board: Board,
  sizes?: ReadonlyMap<string, Size>,
  excludedIds?: ReadonlySet<string>,
  index: CompositionIndex = indexComposition(board),
): ContainerEntity | undefined {
  let best: { container: ContainerEntity; depth: number; order: number } | undefined
  for (let i = 0; i < board.entities.length; i++) {
    const entity = board.entities[i]
    if (entity.kind !== 'container') continue
    if (excludedIds?.has(entity.id)) continue
    if (entity.hidden || entity.locked) continue
    const box = getEntityBounds(entity, sizes?.get(entity.id))
    if (point.x < box.x || point.x > box.x + box.width || point.y < box.y || point.y > box.y + box.height) {
      continue
    }
    const depth = index.depthById.get(entity.id) ?? 0
    if (!best || depth > best.depth || (depth === best.depth && i > best.order)) {
      best = { container: entity, depth, order: i }
    }
  }
  return best?.container
}

/** Ensures a container's own bounding box encloses all descendant boxes with at least `padding`. */
export function fitContainerToDescendants(
  board: Board,
  containerId: string,
  padding: number,
  sizes?: ReadonlyMap<string, Size>,
  index: CompositionIndex = indexComposition(board),
): { position: Point; size: Size } | null {
  const descIds = compositionDescendants(index, containerId)
  if (!descIds.length) return null
  const resolver = resolveEntityBoxFromMap(index.entityMap, sizes)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let any = false
  for (const id of descIds) {
    const entity = index.entityMap.get(id)
    if (!entity || entity.kind === 'group') continue
    const box = getEntityBounds(entity, sizes?.get(entity.id), resolver)
    any = true
    minX = Math.min(minX, box.x)
    minY = Math.min(minY, box.y)
    maxX = Math.max(maxX, box.x + box.width)
    maxY = Math.max(maxY, box.y + box.height)
  }
  if (!any) return null
  const container = index.entityMap.get(containerId)
  const headerReserve = container?.kind === 'container' ? getContainerHeaderReserve(container) : 36
  const topPad = Math.max(padding, headerReserve) // reserve header/description clearance inside container frame
  return {
    position: { x: minX - padding, y: minY - topPad },
    size: {
      width: Math.max(160, maxX - minX + padding * 2),
      height: Math.max(100, maxY - minY + topPad + padding),
    },
  }
}
