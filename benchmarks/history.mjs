import { benchmarkBoard } from './fixture.mjs'
import { record } from '../src/domain.ts'

if (!globalThis.gc) throw new Error('Run with node --expose-gc')
for (const count of [100, 500, 1000, 5000]) {
  const board = benchmarkBoard(count, count * 0.3)
  let history = { past: [], present: board, future: [] }
  globalThis.gc()
  const before = process.memoryUsage().heapUsed
  for (let index = 0; index < 100; index++) {
    const previous = history.present
    history = record(history, { ...previous, nodes: previous.nodes.map((node, i) =>
      i === 0 ? { ...node, position: { x: index, y: 350 } } : node) })
  }
  globalThis.gc()
  console.log(JSON.stringify({ count, edits: 100, retained: history.past.length,
    sharedConnections: history.past.every(item => item.connections === board.connections),
    additionalKiB: Math.round((process.memoryUsage().heapUsed - before) / 1024) }))
}
