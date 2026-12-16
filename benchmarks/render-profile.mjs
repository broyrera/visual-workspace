import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
import { benchmarkBoard } from './fixture.mjs'

// Instrumentation is deliberately separate from the uninstrumented production benchmark.
const url = process.env.BENCH_URL ?? 'http://localhost:4192'
const output = process.env.BENCH_ARTIFACTS
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE })
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  if (output) {
    await mkdir(output, { recursive: true })
    await context.tracing.start({ screenshots: true, snapshots: true })
  }
  const page = await context.newPage()
  await page.addInitScript(snapshot => {
    localStorage.setItem('visual-workspace:poc:v1', JSON.stringify(snapshot))
    window.fiberProbe = { commits: 0, renders: 0 }
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true, inject: () => 1,
      onCommitFiberRoot: (_renderer, root) => {
        window.fiberProbe.commits++
        const stack = [root.current]
        while (stack.length) {
          const fiber = stack.pop()
          // React 19 PerformedWork bit, sampled on component fibers only.
          if ([0, 1, 11, 14, 15].includes(fiber.tag) && (fiber.flags & 1)) window.fiberProbe.renders++
          if (fiber.child) stack.push(fiber.child)
          if (fiber.sibling) stack.push(fiber.sibling)
        }
      },
    }
  }, { board: benchmarkBoard(1000, 300), viewport: { x: 110, y: -175, zoom: .7 } })
  await page.goto(url)
  const root = page.getByText('Topic 0', { exact: true })
  await root.waitFor()
  await page.evaluate(() => document.fonts.ready)
  if (output) await page.screenshot({ path: output + '/board-1000.png' })
  const cdp = await context.newCDPSession(page)
  const trace = []
  cdp.on('Tracing.dataCollected', event => trace.push(...event.value))
  await cdp.send('Tracing.start', { categories: 'devtools.timeline,blink.user_timing' })
  const before = await page.evaluate(() => ({ ...window.fiberProbe }))
  await root.click()
  await root.click({ modifiers: ['Control'] })
  await page.keyboard.press('Escape')
  const box = await root.boundingBox()
  await page.mouse.move(box.x + 20, box.y + 10)
  await page.mouse.down()
  await page.mouse.move(box.x + 85, box.y + 35, { steps: 24 })
  await page.mouse.up()
  await page.getByText('Saved locally', { exact: true }).waitFor()
  const after = await page.evaluate(() => ({ ...window.fiberProbe }))
  const complete = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve))
  await cdp.send('Tracing.end')
  await complete
  const sums = {}
  for (const event of trace) if (event.ph === 'X' && ['Paint', 'Layout', 'UpdateLayoutTree', 'PrePaint'].includes(event.name)) {
    sums[event.name] = (sums[event.name] ?? 0) + event.dur / 1000
  }
  console.log(JSON.stringify({ commits: after.commits - before.commits,
    performedWorkComponentFibers: after.renders - before.renders, traceDurationMs: sums }))
  if (output) await context.tracing.stop({ path: output + '/drag-trace.zip' })
} finally { await browser.close() }
