import { chromium } from 'playwright'
import { benchmarkBoard, mixedBenchmarkBoard } from './fixture.mjs'

const base = process.env.BENCH_URL ?? 'http://localhost:4192'
const mixed = process.env.BENCH_MIXED === '1'
const boardFor = mixed ? mixedBenchmarkBoard : benchmarkBoard
const sizes = (process.env.BENCH_SIZES ?? '100,500,1000,5000').split(',').map(Number)
const trials = Number(process.env.BENCH_TRIALS ?? 2)
const round = value => Math.round(value * 10) / 10
const quantile = (list, p) => [...list].sort((a, b) => a - b)[Math.max(0, Math.ceil(list.length * p) - 1)] ?? null
for (const count of sizes) for (let trial = 1; trial <= (count === 5000 ? 1 : trials); trial++) {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  const result = { count, trial, stage: 'load' }
  const deadline = setTimeout(() => void browser.close({ reason: 'Trial exceeded 75 seconds' }), 75000)
  try {
    const cdp = await context.newCDPSession(page)
    await cdp.send('Performance.enable')
    const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(x => [x.name, x.value]))
    await page.addInitScript(snapshot => {
      localStorage.setItem('visual-workspace:poc:v1', JSON.stringify(snapshot))
      window.measurements = { events: [], frames: [], tasks: [], sampling: false }
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) window.measurements.tasks.push(entry.duration)
      }).observe({ type: 'longtask', buffered: true })
      document.addEventListener('pointerup', event => {
        const start = event.timeStamp
        requestAnimationFrame(() => requestAnimationFrame(() => window.measurements.events.push(performance.now() - start)))
      }, true)
      let last = 0
      const frame = time => {
        if (window.measurements.sampling && last) window.measurements.frames.push(time - last)
        last = time
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    }, { board: boardFor(count, count * .3), viewport: { x: 110, y: -175, zoom: .7 } })
    await page.goto(base, { timeout: 30000 })
    const root = page.getByText('Topic 0', { exact: true })
    await root.waitFor({ timeout: 45000 })
    await page.locator('.react-flow__edge-path').first().waitFor({ state: 'attached' })
    const paint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await paint()
    result.ready = round(await page.evaluate(() => performance.now()))
    const dom = await page.evaluate(() => ({
      dom: document.querySelectorAll('*').length,
      svg: document.querySelectorAll('svg, path, marker, rect, line, polyline, polygon, circle').length,
      nodes: document.querySelectorAll('.react-flow__node').length,
      edges: document.querySelectorAll('.react-flow__edge-path').length,
      minimap: document.querySelectorAll('.react-flow__minimap *').length,
      labels: document.querySelectorAll('.edge-label, .hierarchy-label').length,
    }))
    Object.assign(result, dom)
    await cdp.send('HeapProfiler.collectGarbage')
    result.heapMiB = round((await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576)
    const initial = await metrics()
    const click = async (name, locator, options) => {
      result.stage = name
      const before = await page.evaluate(() => window.measurements.events.length)
      const start = performance.now()
      await locator.click(options)
      await paint()
      result[name] = round(performance.now() - start)
      const value = await page.evaluate(index => window.measurements.events[index], before)
      if (value !== undefined) result[name + 'ToFrame'] = round(value)
    }
    await click('select', root)
    await click('focus', root, { modifiers: ['Control'] })
    await page.keyboard.press('Escape')
    if (!mixed) {
      await click('collapse', page.getByRole('button', { name: /^Collapse Topic 0,/ }))
      await click('expand', page.getByRole('button', { name: /^Expand Topic 0,/ }))
    }
    result.stage = 'drag'
    const box = await root.boundingBox()
    const x = box.x + box.width / 2, y = box.y + box.height / 2
    await page.evaluate(() => { window.measurements.sampling = true; window.measurements.frames = [] })
    const start = performance.now()
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 65, y + 25, { steps: 24 })
    await page.mouse.up()
    await paint()
    result.drag = round(performance.now() - start)
    const frames = await page.evaluate(() => { window.measurements.sampling = false; return window.measurements.frames.slice(1) })
    result.frameMedian = quantile(frames, .5)
    result.frameP95 = quantile(frames, .95)
    await click('zoom', page.getByRole('button', { name: 'Zoom in' }))
    await page.getByRole('button', { name: 'Pan', exact: true }).click()
    result.stage = 'pan'
    const pan = async (delta) => {
      const start = performance.now()
      await page.mouse.move(1150, 720)
      await page.mouse.down()
      await page.mouse.move(1150 + delta, 720, { steps: 12 })
      await page.mouse.up()
      await paint()
      return round(performance.now() - start)
    }
    result.pan = await pan(50)
    if (process.env.BENCH_MINIMAP === '1') {
      await page.addStyleTag({ content: '.react-flow__minimap { display:none !important }' })
      result.panMinimapCSSHidden = await pan(-50)
    }
    result.stage = 'relationship'
    await page.getByRole('button', { name: 'Select', exact: true }).click()
    const visibleRelation = page.locator('.edge-title').filter({ visible: true })
    const available = await visibleRelation.evaluateAll(buttons => buttons.findIndex(button => {
      const box = button.getBoundingClientRect()
      return box.x > 40 && box.right < 1360 && box.y > 110 && box.bottom < 764 &&
        button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
    }))
    if (available >= 0) {
      await click('relationship', visibleRelation.nth(available))
      await page.getByRole('button', { name: 'Inspect properties' }).click()
      const title = page.getByLabel('Title', { exact: true })
      const start = performance.now()
      await title.fill('Benchmark relationship')
      await paint()
      result.relationshipEdit = round(performance.now() - start)
    } else result.relationshipUnavailable = true
    const after = await metrics()
    for (const key of ['LayoutDuration', 'RecalcStyleDuration', 'TaskDuration', 'ScriptDuration'])
      result[key] = round((after[key] - initial[key]) * 1000)
    const tasks = await page.evaluate(() => window.measurements.tasks)
    result.longTasks = tasks.length
    result.longTaskMax = Math.max(0, ...tasks)
    result.stage = 'complete'
  } catch (error) {
    result.error = error.message.split('\n')[0]
  } finally {
    clearTimeout(deadline)
    console.log(JSON.stringify(result))
    await browser.close()
  }
}
