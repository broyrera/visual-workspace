import ELK from 'elkjs'
import { hierarchy, isHierarchyParticipant, type Board, type Point } from '../domain/domain.ts'
import type { Direction, LayoutPlan, LayoutProvider, LayoutRequest } from './contracts.ts'

import type { ElkGraphRunner } from './composition-layout.ts'

export function createNodeElkRunner(): ElkGraphRunner {
  // ELK's default Node runner executes in process.
  return new ELK()
}

const cardSize = { width: 178, height: 48 }

function orderNodes(board: Board, inLayout: Set<string>) {
  const graph = hierarchy(board)
  const nodes = board.entities.filter(entity => isHierarchyParticipant(entity) && inLayout.has(entity.id))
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
  return ordered
}

export function createNodeElkLayoutProvider(): LayoutProvider {
  return {
    async compute(board: Board, request: LayoutRequest, dimensions = new Map(), signal?: AbortSignal): Promise<LayoutPlan> {
      signal?.throwIfAborted()
      const graph = hierarchy(board)
      const visible = board.entities.filter(entity =>
        isHierarchyParticipant(entity) && graph.representative(entity.id) === entity.id)
      const inLayout = new Set(
        request.scope === 'all'
          ? visible.map(node => node.id)
          : (request.entityIds ?? []).filter(id => {
              const entity = graph.entities.get(id)
              return !!entity && isHierarchyParticipant(entity)
            }),
      )
      const ordered = orderNodes(board, inLayout)
      if (!ordered.length) return { positions: new Map(), warnings: [], fallbackUsed: false }

      const elk = createNodeElkRunner()
      const direction: Direction = request.direction
      const running = elk.layout({
        id: 'canvas',
        layoutOptions: {
          'elk.algorithm': 'layered',
          'elk.direction': direction,
          'elk.spacing.nodeNode': String(request.spacing),
          'elk.layered.spacing.nodeNodeBetweenLayers': String(request.levels),
          ...(ordered.length <= 250 ? {
            'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
            'elk.layered.crossingMinimization.forceNodeModelOrder': 'true',
          } : {}),
        },
        children: ordered.map(node => ({ id: node.id, ...(dimensions.get(node.id) ?? cardSize) })),
        edges: board.connections
          .filter(edge => edge.kind === 'hierarchy' && inLayout.has(edge.source) && inLayout.has(edge.target))
          .map(edge => ({ id: edge.id, sources: [edge.source], targets: [edge.target] })),
      })

      let cancel: (() => void) | undefined
      try {
        const result = signal
          ? await Promise.race([
              running,
              new Promise<never>((_resolve, reject) => {
                cancel = () => reject(signal.reason)
                signal.addEventListener('abort', cancel, { once: true })
                if (signal.aborted) cancel()
              }),
            ])
          : await running
        const positions = new Map<string, Point>()
        for (const child of result.children ?? []) {
          positions.set(child.id, { x: child.x ?? 0, y: child.y ?? 0 })
        }
        return { positions, warnings: [], fallbackUsed: false }
      } finally {
        if (cancel) signal?.removeEventListener('abort', cancel)
      }
    },
  }
}
