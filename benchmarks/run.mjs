import { chromium } from 'playwright'
import { benchmarkBoard } from './fixture.mjs'

const base = process.env.BENCH_URL ?? 'http://localhost:4175'
const sizes = (process.env.BENCH_SIZES ?? '100,500,1000,5000').split(',').map(Number)
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE })
const round = value => Math.round(value * 10) / 10
try {
  for (const count of sizes) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    page.setDefaultTimeout(30000)
    const board = benchmarkBoard(count, count * 0.3)
    const viewport = { x: 110, y: -175, zoom: 0.7 }
    const snapshot = { board, viewport }
    let deadline
    try {
      // Closing the target interrupts even an in-page synchronous stress workload.
      deadline = setTimeout(() => void context.close(), count === 5000 ? 120000 : 180000)
      await page.addInitScript(snapshot => {
        localStorage.setItem('visual-workspace:poc:v1', JSON.stringify(snapshot))
        window.bench = { long: [], marks: {} }
        new PerformanceObserver(entries => window.bench.long.push(...entries.getEntries().map(entry => entry.duration)))
          .observe({ type: 'longtask', buffered: true })
      }, snapshot)
      // Use the same ESM dev build for both revisions. The idle callback excludes browser startup.
      await page.goto(base, { timeout: 60000 })
      const root = page.getByText('Topic 0', { exact: true })
      await root.waitFor({ timeout: 60000 })
      const ready = await page.evaluate(() => performance.now())
      const readyHeap = await context.newCDPSession(page)
      await readyHeap.send('HeapProfiler.collectGarbage')
      const initialHeap = (await readyHeap.send('Runtime.getHeapUsage')).usedSize
      const domain = await page.evaluate(async ({ board, viewport }) => {
        const { canvasModel } = await import('/src/canvas-model.ts')
        const { layoutBoard } = await import('/src/layout.ts')
        const { routeRelationship } = await import('/src/routing.ts')
        const { record, undo, redo } = await import('/src/domain.ts')
        const { saveBoard } = await import('/src/storage.ts')
        const ms = (fn, reps = 3) => {
          fn()
          const t = performance.now()
          for (let n = 0; n < reps; n++) fn()
          return (performance.now() - t) / reps
        }
        const noop = () => {}
        const handlers = { collapse: noop, select: noop, geometry: noop, add: noop, reparent: noop, label: noop }
        const opts = { selected: [], focus: null, source: null, routing: null, editingNodes: true, drag: {}, sizes: new Map(), notePreview: board.openNotes[0] }
        const model = canvasModel(board, opts, handlers)
        const result = { visible: model.nodes.length, projection: ms(() => canvasModel(board, opts, handlers)),
          routing: ms(() => { for (const route of model.routes.values()) routeRelationship(route) }),
          focusProjection: ms(() => canvasModel(board, { ...opts, focus: { kind: 'node', id: 'node-0' } }, handlers)),
          collapseProjection: ms(() => canvasModel({ ...board, collapsed: [...board.collapsed, 'node-0'] }, opts, handlers)),
        }
        let history = { past: [], present: board, future: [] }
        for (let n = 0; n < 50; n++) history = record(history, { ...history.present,
          entities: history.present.entities.map((entity, i) => i === 0 ? { ...entity, position: { x: n, y: 540 } } : entity) })
        result.historyRetained = history.past.length
        result.historyNodeRefSlots = history.past.reduce((sum, item) => sum + item.entities.length, 0)
        result.undoRedo = ms(() => redo(undo(history)), 1000)
        let time = performance.now()
        // On revision-aware builds, use the recovery transaction so this write probe
        // cannot advance the revision of the tab about to run the pointer scenario.
        await saveBoard({ board, viewport }, -1, 'benchmark-probe')
        result.autosave = performance.now() - time
        for (const scope of ['subtree', 'all']) {
          if (board.entities.length > 1000 && scope === 'all') continue
          time = performance.now()
          try {
            await layoutBoard(board, scope, ['node-0'], new Map(), 'RIGHT', 45, 125)
            result[scope + 'Layout'] = performance.now() - time
          } catch (error) {
            result[scope + 'Layout'] = null
            result[scope + 'LayoutError'] = error.name
          }
        }
        return result
      }, snapshot)
      const ui = await page.evaluate(() => {
        const measured = performance.now()
        return { navToProbe: measured, paths: document.querySelectorAll('.react-flow__edge-path').length }
      })
      const box = await root.boundingBox()
      if (!box) throw new Error('Root is not measurable')
      const x = box.x + box.width / 2, y = box.y + box.height / 2
      const click = async (locator, options) => {
        const start = performance.now()
        await locator.click(options)
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        return round(performance.now() - start)
      }
      ui.selection = await click(root)
      ui.focus = await click(root, { modifiers: ['Control'] })
      await page.keyboard.press('Escape')
      ui.collapse = await click(page.getByRole('button', { name: /^Collapse Topic 0,/ }))
      ui.expand = await click(page.getByRole('button', { name: /^Expand Topic 0,/ }))
      await page.evaluate(() => {
        window.bench.frames = []
        window.bench.sampling = true
        let previous = performance.now()
        const frame = t => { if (window.bench.sampling) { window.bench.frames.push(t - previous); previous = t; requestAnimationFrame(frame) } }
        requestAnimationFrame(frame)
      })
      let start = performance.now()
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + 80, y + 30, { steps: 24 })
      await page.mouse.up()
      ui.drag24Steps = round(performance.now() - start)
      const frames = await page.evaluate(() => { window.bench.sampling = false; return window.bench.frames.slice(1).sort((a, b) => a - b) })
      ui.dragFrameP95 = round(frames[Math.floor(frames.length * 0.95)] ?? 0)
      ui.zoom = await click(page.getByRole('button', { name: 'Zoom in' }))
      await page.getByRole('button', { name: 'Pan', exact: true }).click()
      start = performance.now()
      await page.mouse.move(1240, 500)
      await page.mouse.down()
      await page.mouse.move(1300, 520, { steps: 12 })
      await page.mouse.up()
      ui.pan12Steps = round(performance.now() - start)
      ui.undo = await click(page.getByRole('button', { name: 'Undo', exact: true }))
      ui.redo = await click(page.getByRole('button', { name: 'Redo', exact: true }))
      const cdp = await context.newCDPSession(page)
      await cdp.send('HeapProfiler.collectGarbage')
      const heap = await cdp.send('Runtime.getHeapUsage')
      const navigation = await page.evaluate(() => ({
        initialMs: performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd,
        firstPaint: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
        longTasks: window.bench.long.length, maxLongTask: Math.max(0, ...window.bench.long),
      }))
      console.log(JSON.stringify({ count, ready: round(ready), initialHeapMiB: round(initialHeap / 1048576), ...Object.fromEntries(Object.entries(domain).map(([key, value]) => [key, typeof value === 'number' ? round(value) : value])),
        ...ui, ...navigation, jsHeapMiB: round(heap.usedSize / 1048576) }))
    } catch (error) {
      console.log(JSON.stringify({ count, error: error.message }))
    } finally { clearTimeout(deadline); await context.close() }
  }
} finally { await browser.close() }
