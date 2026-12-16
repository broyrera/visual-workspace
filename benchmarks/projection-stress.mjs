import { chromium } from 'playwright'
import { benchmarkBoard } from './fixture.mjs'

// Isolate projection from mounting thousands of React Flow DOM elements.
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE })
try {
  const page = await browser.newPage()
  await page.route('**/src/main.tsx*', route => route.fulfill({ contentType: 'text/javascript', body: '' }))
  await page.goto(process.env.BENCH_URL ?? 'http://localhost:4175')
  const result = await page.evaluate(async board => {
    const { canvasModel } = await import('/src/canvas-model.ts')
    const noop = () => {}
    const opts = { selected: [], focus: null, source: null, routing: null, editingNodes: true, drag: {}, sizes: new Map(), notePreview: board.openNotes[0] }
    const events = { collapse: noop, select: noop, geometry: noop, add: noop, reparent: noop, label: noop }
    const started = performance.now()
    const model = canvasModel(board, opts, events)
    const coldMs = performance.now() - started
    const focusStart = performance.now()
    canvasModel(board, { ...opts, focus: { kind: 'node', id: 'node-0' } }, events)
    return { count: board.entities.length, visible: model.nodes.length, edges: model.edges.length,
      coldMs, focusMs: performance.now() - focusStart }
  }, benchmarkBoard(5000, 1500))
  console.log(JSON.stringify(result))
} finally { await browser.close() }
