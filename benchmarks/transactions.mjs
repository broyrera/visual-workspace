import { performance } from 'node:perf_hooks'
import { createMetadata, computeBoardFingerprint } from '../src/domain.ts'
import { createEditor } from '../src/editor-state.ts'
import { computeTransactionDiff, commitTransaction, prepareTransaction } from '../src/transactions.ts'
import { benchmarkBoard } from './fixture.mjs'

const round = value => Math.round(value * 100) / 100
const sizes = (process.env.BENCH_SIZES ?? '100,1000,5000').split(',').map(Number)
const viewport = { x: 110, y: -175, zoom: 0.7 }

for (const count of sizes) {
  const board = benchmarkBoard(count, Math.round(count * 0.3))
  const meta = createMetadata(`Benchmark ${count}`, '00000000-0000-4000-8000-000000000720', '2026-12-16T00:00:00.000Z')
  const editor = createEditor(board, meta, viewport)
  const fp = await computeBoardFingerprint(board)

  // Warm up single-node dispatch
  editor.getState().dispatchCommand({ type: 'updateNode', id: 'node-0', changes: { title: 'Warmup' } })
  editor.getState().back()

  const tSingle0 = performance.now()
  editor.getState().dispatchCommand({ type: 'updateNode', id: 'node-0', changes: { title: 'Updated 0' } })
  const singleNodeUpdateMs = round(performance.now() - tSingle0)
  editor.getState().back()

  const batchCreateCommands = Array.from({ length: 50 }, (_, i) => ({
    type: 'createNode',
    id: `batch-n-${i}`,
    parent: `node-${i % count}`,
    title: `Batch ${i}`,
  }))
  const tBatchCreate0 = performance.now()
  editor.getState().dispatchTransaction(batchCreateCommands)
  const batchCreate50Ms = round(performance.now() - tBatchCreate0)
  editor.getState().back()

  const batchMoves = Array.from({ length: Math.min(100, count) }, (_, i) => ({
    id: `node-${i}`,
    position: { x: board.entities[i].position.x + 25, y: board.entities[i].position.y + 15 },
  }))
  const tBatchMove0 = performance.now()
  editor.getState().dispatchCommand({ type: 'moveNodes', moves: batchMoves })
  const batchMove100Ms = round(performance.now() - tBatchMove0)
  editor.getState().back()

  const txCommands = [
    ...batchCreateCommands,
    { type: 'moveNodes', moves: batchMoves },
  ]
  const tPrep0 = performance.now()
  const prep = await prepareTransaction(
    { ...editor.getState().history.present, viewport, editorRevision: editor.getState().editorRevision },
    { actor: 'patch', commands: txCommands, baseFingerprint: fp },
  )
  const prepareWithFpMs = round(performance.now() - tPrep0)

  let diffOnlyMs = 0
  let atomicCommitMs = 0
  let undoMs = 0
  let redoMs = 0

  if (prep.ok) {
    const tCommit0 = performance.now()
    const committed = await commitTransaction(prep.prepared, {
      getCurrent: () => ({
        documentId: editor.getState().history.present.metadata.id,
        editorRevision: editor.getState().editorRevision,
        activeInteraction: editor.getState().activeInteraction,
        snapshot: { ...editor.getState().history.present, viewport },
      }),
      commit: editor.getState().commitPreparedTransaction,
    })
    atomicCommitMs = round(performance.now() - tCommit0)

    if (committed.ok) {
      const before = editor.getState().history.past.at(-1)
      const after = editor.getState().history.present
      const tDiff0 = performance.now()
      computeTransactionDiff(before, after, txCommands)
      diffOnlyMs = round(performance.now() - tDiff0)

      const tUndo0 = performance.now()
      editor.getState().back()
      undoMs = round(performance.now() - tUndo0)

      const tRedo0 = performance.now()
      editor.getState().forward()
      redoMs = round(performance.now() - tRedo0)
    }
  }

  console.log(JSON.stringify({
    nodes: count,
    relations: Math.round(count * 0.3),
    singleNodeUpdateMs,
    batchCreate50Ms,
    batchMove100Ms,
    prepareWithFpMs,
    diffOnlyMs,
    atomicCommitMs,
    undoMs,
    redoMs,
  }))
}
