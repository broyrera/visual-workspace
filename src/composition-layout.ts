import ELK from 'elkjs/lib/elk-api.js'
import workerUrl from 'elkjs/lib/elk-worker.min.js?url'
import type { Board } from './domain'
import { computeCompositionLayout as compute, type CompositionLayoutRequest } from '@visual-workspace/document-engine/layout/composition-layout'

export type { CompositionLayoutRequest, CompositionLayoutResult, CompositionLayoutScope, ElkGraphRunner } from '@visual-workspace/document-engine/layout/composition-layout'

export async function computeCompositionLayout(board: Board, request: CompositionLayoutRequest) {
  if (request.runner || request.mode !== 'layered' && request.mode !== 'hierarchy') return compute(board, request)
  const elk = new ELK({ workerFactory: () => new Worker(workerUrl) })
  try {
    return await compute(board, { ...request, runner: elk })
  } finally {
    elk.terminateWorker()
  }
}
