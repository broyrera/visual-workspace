/// <reference types="vite/client" />
import ELK from 'elkjs/lib/elk-api.js'
import workerUrl from 'elkjs/lib/elk-worker.min.js?url'
import { BoxIndex } from './spatial'
import { hierarchy, isHierarchyParticipant, type Board, type Point } from './domain'
import { getEntityBounds } from './geometry'
import { resolveEntitySize } from './text-layout'

export const cardSize = { width: 178, height: 48 }
export type LayoutScope = 'all' | 'root' | 'subtree' | 'selection'
export type Direction = 'RIGHT' | 'LEFT' | 'DOWN' | 'UP'

export interface LayoutRequest {
  scope: LayoutScope
  entityIds?: string[]
  direction: Direction
  spacing: number
  levels: number
}

export interface LayoutPlan {
  positions: Map<string, Point>
  warnings: string[]
  fallbackUsed: boolean
  reason?: string
}

export interface LayoutProvider {
  compute(
    board: Board,
    request: LayoutRequest,
    dimensions?: Map<string, typeof cardSize>,
    signal?: AbortSignal,
  ): Promise<LayoutPlan>
}

export const browserElkLayoutProvider: LayoutProvider = {
  async compute(board, request, dimensions = new Map(), signal) {
    const positions = await layoutBoard(
      board,
      request.scope,
      request.entityIds ?? [],
      dimensions,
      request.direction,
      request.spacing,
      request.levels,
      signal,
    )
    return {
      positions,
      warnings: [],
      fallbackUsed: false,
    }
  },
}

export async function layoutBoard(
  board: Board,
  scope: LayoutScope,
  ids: string[],
  dimensions: Map<string, typeof cardSize>,
  direction: Direction,
  spacing: number,
  levels: number,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  const graph = hierarchy(board)
  const visibleMindmaps = board.entities.filter((entity): entity is import('./domain').MindmapEntity =>
    isHierarchyParticipant(entity) && graph.representative(entity.id) === entity.id)
  let anchor = ids.filter(id => graph.nodes.has(id)).at(-1)
  if (scope === 'root') {
    while (anchor && graph.parents.has(anchor)) anchor = graph.parents.get(anchor)
  }
  const anchored = scope === 'root' || scope === 'subtree'
  const included = new Set(anchored && anchor ? [anchor, ...graph.descendants(anchor)] : ids.filter(id => graph.nodes.has(id)))
  const nodes = visibleMindmaps.filter(node => scope === 'all' || included.has(node.id))
  const positions = new Map<string, Point>()
  if (!nodes.length) return positions
  const inLayout = new Set(nodes.map(node => node.id))
  const ordered: typeof nodes = []
  const pending = nodes.filter(node => !inLayout.has(graph.parents.get(node.id) ?? '')).reverse()
  const byId = new Map(nodes.map(node => [node.id, node]))
  while (pending.length) {
    const node = pending.pop()!
    ordered.push(node)
    const children = graph.children.get(node.id) ?? []
    for (let index = children.length - 1; index >= 0; index--) {
      const child = byId.get(children[index])
      if (child) pending.push(child)
    }
  }
  const elk = new ELK({ workerFactory: () => new Worker(workerUrl) })
  let cancel: (() => void) | undefined
  try {
    const running = elk.layout({
      id: 'canvas',
      layoutOptions: {
        'elk.algorithm': 'layered', 'elk.direction': direction,
        'elk.spacing.nodeNode': String(spacing), 'elk.layered.spacing.nodeNodeBetweenLayers': String(levels),
        ...(ordered.length <= 250 ? {
          'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
          'elk.layered.crossingMinimization.forceNodeModelOrder': 'true',
        } : {}),
      },
      children: ordered.map(node => ({ id: node.id, ...(dimensions.get(node.id) ?? resolveEntitySize(node)) })),
      edges: board.connections.filter(edge => edge.kind === 'hierarchy' && inLayout.has(edge.source) && inLayout.has(edge.target))
        .map(edge => ({ id: edge.id, sources: [edge.source], targets: [edge.target] })),
    })
    const result = signal ? await Promise.race([running, new Promise<never>((_resolve, reject) => {
      cancel = () => reject(signal.reason)
      signal.addEventListener('abort', cancel, { once: true })
      if (signal.aborted) cancel()
    })]) : await running
    const anchorBefore = anchored ? byId.get(anchor ?? '')?.position : undefined
    const anchorAfter = anchored ? result.children?.find(node => node.id === anchor) : undefined
    const offset = anchorBefore && anchorAfter
      ? { x: anchorBefore.x - (anchorAfter.x ?? 0), y: anchorBefore.y - (anchorAfter.y ?? 0) }
      : {
          x: Math.min(...nodes.map(node => node.position.x)) - Math.min(...(result.children ?? []).map(node => node.x ?? 0)),
          y: Math.min(...nodes.map(node => node.position.y)) - Math.min(...(result.children ?? []).map(node => node.y ?? 0)),
        }
    for (const node of result.children ?? []) positions.set(node.id, { x: (node.x ?? 0) + offset.x, y: (node.y ?? 0) + offset.y })
    if (scope !== 'selection') {
      for (const node of graph.nodes.values()) {
        const representative = graph.representative(node.id)
        const next = positions.get(representative)
        const previous = byId.get(representative)?.position
        if (representative !== node.id && next && previous) {
          positions.set(node.id, { x: node.position.x + next.x - previous.x, y: node.position.y + next.y - previous.y })
        }
      }
    }
    const obstacles = new BoxIndex()
    const nonLineBoxes = new Map<string, ReturnType<typeof getEntityBounds>>()
    for (const entity of board.entities) {
      if (entity.kind !== 'line') {
        nonLineBoxes.set(entity.id, getEntityBounds(entity, dimensions.get(entity.id) ?? resolveEntitySize(entity)))
      }
    }
    for (const entity of board.entities) {
      if (entity.kind === 'container' || entity.hidden) continue
      if (entity.kind === 'mindmap' && graph.representative(entity.id) !== entity.id) continue
      if (!positions.has(entity.id) || (anchored && entity.id === anchor)) {
        obstacles.add(getEntityBounds(entity, dimensions.get(entity.id) ?? resolveEntitySize(entity), id => nonLineBoxes.get(id)))
      }
    }
    const movable = nodes.filter(node => !anchored || node.id !== anchor)
    const perpendicular = direction === 'LEFT' || direction === 'RIGHT' ? 'y' : 'x'
    const offsets = [0, ...Array.from({ length: 12 }, (_, index) => (Math.floor(index / 2) + 1) *
      Math.max(48, spacing) * (index % 2 ? -1 : 1))]
    const primary = perpendicular === 'x' ? 'y' : 'x'
    const directionSign = direction === 'RIGHT' || direction === 'DOWN' ? 1 : -1
    const clearance = [0, Math.max(80, levels), Math.max(160, levels * 2), Math.max(240, levels * 3)]
    const candidates = clearance.flatMap(distance => offsets.map(delta => ({
      [perpendicular]: delta, [primary]: distance * directionSign,
    } as Point)))
    const safeOffset = candidates.find(delta => movable.every(node => {
      const point = positions.get(node.id)!
      return !obstacles.intersects({
        x: point.x + delta.x,
        y: point.y + delta.y,
        ...(dimensions.get(node.id) ?? resolveEntitySize(node)),
      }, 8)
    }))
    if (!safeOffset) {
      const error = new Error('Layout blocked by nearby nodes or drawings. Nothing was moved.')
      error.name = 'LayoutCollision'
      throw error
    }
    if (safeOffset.x || safeOffset.y) {
      for (const [id, point] of positions) {
        if (!anchored || graph.representative(id) !== anchor) positions.set(id, { x: point.x + safeOffset.x, y: point.y + safeOffset.y })
      }
    }
    return positions
  } finally {
    if (cancel) signal?.removeEventListener('abort', cancel)
    elk.terminateWorker()
  }
}
