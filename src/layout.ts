/// <reference types="vite/client" />
import ELK from 'elkjs/lib/elk-api.js'
import workerUrl from 'elkjs/lib/elk-worker.min.js?url'
import type { Board } from './domain'
import { computeHierarchyLayout } from '@visual-workspace/document-engine/layout/hierarchy-layout'
import { cardSize, type Direction, type LayoutProvider, type LayoutScope } from '@visual-workspace/document-engine/layout/contracts'

export * from '@visual-workspace/document-engine/layout/contracts'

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
  board: Board, scope: LayoutScope, ids: string[], dimensions: Map<string, typeof cardSize>,
  direction: Direction, spacing: number, levels: number, signal?: AbortSignal,
) {
  const elk = new ELK({ workerFactory: () => new Worker(workerUrl) })
  try {
    return await computeHierarchyLayout(elk, board, scope, ids, dimensions, direction, spacing, levels, signal)
  } finally {
    elk.terminateWorker()
  }
}
