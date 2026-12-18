import { expect, test, type Page } from '@playwright/test'
import { seed } from '../src/seed'
import type { Board, Geometry, Viewport } from '../src/domain'
import { savedBoard } from './storage'

const vacuum: Board = { version: 4, entities: [], connections: [], collapsed: [], openNotes: [] }
async function open(page: Page, board: Board, viewport: Viewport = { x: 0, y: 0, zoom: 1 }) {
  await page.addInitScript(snapshot => localStorage.setItem('visual-workspace:poc:v1', JSON.stringify(snapshot)), { board, viewport })
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
}
const node = (id: string, x: number, y: number): Board['entities'][number] => ({
  kind: 'mindmap', id, title: id, tone: 'blue', position: { x, y },
})
const relation = (source: string, target: string, geometry: Geometry, routing: 'curve' | 'elbow' = 'curve') => ({
  ...seed.connections.at(-1)!, id: 'offscreen-link', title: 'Crosses screen', source, target, geometry,
  style: { ...seed.connections.at(-1)!.style, routing },
})

for (const routing of ['curve', 'elbow', 'self-loop', 'proxy'] as const) {
  test(`keeps ${routing} routing with both endpoints outside the viewport`, async ({ page }) => {
    const entities = [node('Outside A', -710, 140), node('Outside B', -680, 470), node('Collapsed child', -930, 200)]
    const self = routing === 'self-loop'
    const proxy = routing === 'proxy'
    const geometry: Geometry = routing === 'elbow'
      ? { waypoints: [{ x: 1140, y: 0 }, { x: 1290, y: 0 }] } : { control: { x: 1910, y: 0 } }
    const edge = relation(proxy ? 'Collapsed child' : 'Outside A', self ? 'Outside A' : 'Outside B', geometry, routing === 'elbow' ? 'elbow' : 'curve')
    if (proxy) {
      // Proxy routes ignore manual geometry, so a far right endpoint makes the automatic route enter.
      const second = entities[1]
      if (second.kind !== 'line') second.position.x = 2100
    }
    const board: Board = { ...vacuum, entities, collapsed: proxy ? ['Outside A'] : [], connections: [
      ...(proxy ? [{ ...seed.connections[0], id: 'parent', source: 'Outside A', target: 'Collapsed child' }] : []),
      edge,
    ] }
    await open(page, board)
    await expect(page.locator('.react-flow__node')).toHaveCount(0)
    const path = page.getByTestId('rf__edge-offscreen-link').locator('.react-flow__edge-path')
    await expect(path).toHaveCount(1)
    const crosses = await path.evaluate(element => {
      const path = element as SVGPathElement, matrix = path.getScreenCTM()!
      const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(matrix)
      return point.x >= 0 && point.x < innerWidth && point.y >= 0 && point.y < innerHeight
    })
    expect(crosses).toBe(true)
    const title = page.getByRole('button', { name: proxy ? 'Crosses screen · proxy' : 'Crosses screen', exact: true })
    await title.click()
    await page.getByRole('button', { name: 'Inspect properties' }).click()
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Crosses screen')
    expect((await savedBoard(page)).board.connections.at(-1)?.geometry).toEqual(geometry)
  })
}

test('minimap shows unmounted nodes, can navigate, and semantic detail preserves selection and collapse', async ({ page }) => {
  const entities = [node('Visible root', 350, 350), node('Visible child', 700, 350), node('Remote node', 8000, 350)]
  const hierarchy = { ...seed.connections[0], id: 'h', source: 'Visible root', target: 'Visible child', title: 'Sub-branch' }
  await open(page, { ...vacuum, entities, connections: [hierarchy] }, { x: 40, y: 30, zoom: .35 })
  const region = page.getByRole('region', { name: 'Visual board' })
  await expect(region).toHaveAttribute('data-detail', 'overview')
  await expect(page.locator('.react-flow__node')).toHaveCount(2)
  await expect(page.locator('.hierarchy-label')).toHaveCount(0)
  await page.locator('.react-flow__node[data-id="Visible root"]').click()
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(1)
  await expect(page.locator('.react-flow__node.selected .card-title')).toHaveCSS('opacity', '1')
  await page.getByRole('button', { name: 'Collapse Visible root, 1/1' }).click()
  await expect(page.locator('.react-flow__node')).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Expand Visible root, 1/1' })).toBeVisible()
  await page.getByRole('button', { name: 'Expand Visible root, 1/1' }).click()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await expect(region).toHaveAttribute('data-detail', 'navigation')
  await expect(page.locator('.hierarchy-label')).toHaveCount(1)
  const map = page.getByRole('img', { name: 'Board minimap' })
  const d = await page.getByTestId('minimap-nodes').getAttribute('d')
  expect(d).toContain('8000')
  const location = await map.evaluate(element => {
    const svg = element as SVGSVGElement
    const world = new DOMPoint(8089, 374).matrixTransform(svg.getScreenCTM()!)
    const rect = svg.getBoundingClientRect()
    return { x: world.x - rect.x, y: world.y - rect.y }
  })
  await map.click({ position: location })
  await expect(page.getByText('Remote node', { exact: true })).toBeVisible()
  // Selection is pinned when it leaves the viewport, until explicitly cleared.
  await expect(page.locator('.react-flow__node.selected[data-id="Visible root"]')).toHaveCount(1)
  await expect(page.locator('.react-flow__node[data-id="Visible child"]')).toHaveCount(0)
  await page.getByRole('button', { name: 'Show minimap' }).click()
  await expect(map).toHaveCount(0)
  expect((await savedBoard(page)).board.entities).toHaveLength(3)
})

test('an explicit node drag commits once while the viewport shifts under the captured pointer', async ({ page }) => {
  await open(page, { ...vacuum, entities: [node('Carry', 1010, 340), node('Destination', 1560, 340)] })
  const transform = await page.locator('.react-flow__viewport').getAttribute('style')
  const card = page.getByText('Carry', { exact: true })
  const position = (await card.boundingBox())!
  await page.mouse.move(position.x + 15, position.y + 10)
  await page.mouse.down()
  await page.mouse.move(1427, position.y + 15, { steps: 12 })
  // Move a captured drag along the right gutter where React Flow auto-pans.
  await expect.poll(async () => page.locator('.react-flow__viewport').getAttribute('style')).not.toBe(transform)
  await expect(page.locator('.react-flow__node[data-id="Carry"]')).toHaveCount(1)
  await page.mouse.up()
  const carryX = (snap: Awaited<ReturnType<typeof savedBoard>>) => {
    const e = snap.board.entities[0]
    return e.kind !== 'line' ? e.position.x : -Infinity
  }
  expect(carryX(await savedBoard(page))).toBeGreaterThan(1010)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  expect(carryX(await savedBoard(page))).toBe(1010)
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
})

test('a detached note remains visible after panning beyond the route and its endpoints', async ({ page }) => {
  const edge = relation('Start', 'End', { note: { x: 3600, y: 0 } })
  await open(page, { ...vacuum, entities: [node('Start', 125, 280), node('End', 650, 280), node('Far node', 4100, 280)], connections: [edge] })
  await page.getByRole('button', { name: 'Crosses screen', exact: true }).click()
  await page.getByRole('button', { name: 'Notes', exact: true }).click()
  await page.getByRole('button', { name: 'Show note on canvas' }).click()
  const map = page.getByRole('img', { name: 'Board minimap' })
  await map.click({ position: await map.evaluate(element => {
    const svg = element as SVGSVGElement
    const point = new DOMPoint(4100, 304).matrixTransform(svg.getScreenCTM()!)
    const rect = svg.getBoundingClientRect()
    return { x: point.x - rect.x, y: point.y - rect.y }
  }) })
  await expect(page.getByText('Far node', { exact: true })).toBeInViewport()
  await expect(page.locator('.react-flow__node[data-id="Start"], .react-flow__node[data-id="End"]')).toHaveCount(0)
  await expect(page.locator('.edge-note[data-relation="offscreen-link"]')).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Crosses screen', exact: true })).not.toBeInViewport()
  expect((await savedBoard(page)).board.connections[0].geometry).toEqual(edge.geometry)
})

test('trackpad pinch zoom responds smoothly around the cursor and commits once settled', async ({ page }) => {
  await open(page, { ...vacuum, entities: [node('Center', 400, 300)] }, { x: 0, y: 0, zoom: 1 })
  const canvas = page.locator('section.canvas')
  const box = (await canvas.boundingBox())!
  const cx = box.x + box.width * 0.5
  const cy = box.y + box.height * 0.5

  // Simulate 5 trackpad pinch-in ticks (small negative deltaY with ctrlKey=true)
  await page.evaluate(({ x, y }) => {
    const target = document.querySelector('section.canvas .react-flow__pane') ?? document.querySelector('section.canvas')!
    for (let i = 0; i < 5; i += 1) {
      target.dispatchEvent(new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
        deltaY: -10,
        deltaMode: 0,
        clientX: x,
        clientY: y,
      }))
    }
  }, { x: cx, y: cy })

  // With responsive pinch scaling, total deltaY=-50 produces zoom ~= 2^(0.75) ~= 1.68 (vs ~1.07 before)
  await expect.poll(async () => (await savedBoard(page)).viewport.zoom).toBeGreaterThan(1.45)
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
})

test('hovering an edge label still allows trackpad pan and pinch zoom', async ({ page }) => {
  const edge = relation('Start', 'End', {})
  await open(page, { ...vacuum, entities: [node('Start', 160, 260), node('End', 640, 260)], connections: [edge] }, { x: 0, y: 0, zoom: 1 })
  const label = page.getByRole('button', { name: 'Crosses screen', exact: true })
  await expect(label).toBeVisible()
  const box = (await label.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)

  // Two-finger trackpad scroll (panOnScroll) while hovering the edge label
  await page.mouse.wheel(120, 80)
  await expect.poll(async () => {
    const vp = (await savedBoard(page)).viewport
    return vp.x !== 0 || vp.y !== 0
  }).toBe(true)

  // Two-finger trackpad pinch zoom while hovering the edge label
  const nextBox = (await label.boundingBox())!
  await page.evaluate(({ x, y }) => {
    const target = document.elementFromPoint(x, y) ?? document.querySelector('section.canvas')!
    target.dispatchEvent(new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY: -16,
      deltaMode: 0,
      clientX: x,
      clientY: y,
    }))
  }, { x: nextBox.x + nextBox.width / 2, y: nextBox.y + nextBox.height / 2 })
  await expect.poll(async () => (await savedBoard(page)).viewport.zoom).toBeGreaterThan(1.1)
})
