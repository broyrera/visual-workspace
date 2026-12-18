import { expect, test, type Locator, type Page } from '@playwright/test'
import { createDefaultEntity, type Board } from '../src/domain'
import { savedBoard } from './storage'

const empty: Board = { version: 4, entities: [], connections: [], collapsed: [], openNotes: [] }

async function install(page: Page, board: Board) {
  await page.addInitScript(snapshot => localStorage.setItem('visual-workspace:poc:v1', JSON.stringify(snapshot)), {
    board, viewport: { x: 0, y: 0, zoom: 1 },
  })
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
}

async function drag(page: Page, handle: Locator, dx: number, dy: number, shift = false) {
  await expect(handle).toBeVisible()
  const { x, y, width, height } = (await handle.boundingBox())!
  const centerX = x + width / 2, centerY = y + height / 2
  if (shift) await page.keyboard.down('Shift')
  await page.mouse.move(centerX, centerY)
  await page.mouse.down()
  await page.mouse.move(centerX + dx, centerY + dy, { steps: 10 })
  await page.mouse.up()
  if (shift) await page.keyboard.up('Shift')
}

test('select, delete, collapse and reset orthogonal bends', async ({ page }, testInfo) => {
  await install(page, { ...empty, entities: [{
    id: 'route', kind: 'line', start: { kind: 'free', point: { x: 240, y: 420 } },
    end: { kind: 'free', point: { x: 960, y: 420 } },
    style: { routing: 'straight', pattern: 'dashed', width: 2, opacity: 1, color: '#c2abd7', startMarker: 'none', endMarker: 'arrow' },
  }] })
  const current = async () => {
    const line = (await savedBoard(page)).board.entities.find(item => item.id === 'route')
    if (line?.kind !== 'line') throw new Error('The connector was deleted')
    return line
  }
  await page.getByTestId('rf__edge-route').press('Enter')
  const midpoint = page.getByRole('button', { name: 'Move horizontal segment 1', exact: true })
  const bends = page.locator('[data-relation="route"][data-bend]')
  await drag(page, midpoint, 0, -110)
  await drag(page, midpoint, 0, 65, true)
  expect((await current()).geometry?.route?.vertices.length).toBeGreaterThan(6)
  const bend = bends.nth(1)
  await bend.click()
  await expect(bend).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(bend).toHaveAttribute('aria-pressed', 'false')
  await bend.click()
  await page.screenshot({ path: testInfo.outputPath('bend-before.png') })
  const count = (await current()).geometry!.route!.vertices.length
  await page.keyboard.press('Delete')
  const afterDelete = await current()
  expect(afterDelete.geometry!.route!.vertices.length).toBeLessThan(count)
  await page.screenshot({ path: testInfo.outputPath('bend-after.png') })
  await bends.first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Remove bend', exact: true }).click()
  expect((await current()).geometry!.route!.vertices.length).toBeLessThan(afterDelete.geometry!.route!.vertices.length)

  const routeControl = page.getByRole('button', { name: 'Line routing', exact: true })
  await routeControl.click()
  await page.getByRole('menuitem', { name: 'Reset to straight', exact: true }).click()
  expect((await current()).style.routing).toBe('straight')
  await drag(page, midpoint, 0, -120)
  await drag(page, page.getByRole('button', { name: 'Move horizontal segment 3', exact: true }), 0, 117)
  expect((await current()).geometry!.route!.vertices).toHaveLength(2)
  await routeControl.click()
  await page.getByRole('menuitem', { name: 'Reset to automatic', exact: true }).click()
  expect((await current()).style.routing).toBe('orthogonal')
  const hit = page.getByTestId('rf__edge-route').locator('.react-flow__edge-interaction')
  const start = await hit.evaluate(element => {
    const path = element as SVGPathElement
    const hitPoint = path.getPointAtLength(path.getTotalLength() * 0.2).matrixTransform(path.getScreenCTM()!)
    return { x: hitPoint.x, y: hitPoint.y }
  })
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x, start.y + 74, { steps: 8 })
  await page.mouse.up()
  expect((await current()).style.routing).toBe('manual-orthogonal')
})

test('edit custom ports, attach two lines, resize and reassign with persistence', async ({ page }, testInfo) => {
  const item = createDefaultEntity('shape', 'port-shape', { x: 460, y: 340 }, { shape: 'rectangle', title: 'Gateway' })
  await install(page, { ...empty, entities: [item] })
  const node = page.locator('.react-flow__node[data-id="port-shape"]')
  const panel = page.getByRole('complementary', { name: 'Edit ports' })
  const openPorts = async () => {
    await node.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Edit ports' }).click()
    await expect(panel).toBeVisible()
  }
  await openPorts()
  const placement = page.getByRole('button', { name: 'Click the object to add a port' })
  const placementBox = (await placement.boundingBox())!
  await placement.click({ position: { x: 3, y: placementBox.height / 2 } })
  await panel.getByRole('button', { name: 'Add right' }).click()
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)

  const bounds = (await node.boundingBox())!
  for (const side of ['left', 'right'] as const) {
    await page.getByLabel('Creation tools').getByRole('button', { name: 'Line', exact: true }).click()
    const x = side === 'left' ? bounds.x : bounds.x + bounds.width
    const y = bounds.y + bounds.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + (side === 'left' ? -170 : 170), y, { steps: 8 })
    await page.mouse.up()
  }
  const read = async () => (await savedBoard(page)).board
  const attached = (board: Board) => board.entities.flatMap(entity =>
    entity.kind === 'line' && entity.start.kind === 'entity' && entity.start.anchor?.mode === 'port' ? [entity.start.anchor.portId] : [])
  const original = await read()
  expect(new Set(attached(original)).size).toBe(2)
  const inbound = original.entities.find(entity => entity.kind === 'line')!
  const visiblePath = page.getByTestId(`rf__edge-${inbound.id}`).locator('.react-flow__edge-path')
  const originalPath = await visiblePath.getAttribute('d')
  await openPorts()
  await page.screenshot({ path: testInfo.outputPath('ports-before.png') })
  await page.keyboard.press('Escape')
  await drag(page, node, 40, 40)
  await node.click()
  const resize = node.getByRole('button', { name: 'Resize SE' })
  await drag(page, resize, 38, 24)
  expect(attached(await read())).toEqual(attached(original))
  const movedPath = await visiblePath.getAttribute('d')
  expect(movedPath).not.toBe(originalPath)

  await openPorts()
  const initialPosition = (await read()).entities.find(entity => entity.id === 'port-shape')
  await drag(page, page.getByRole('button', { name: 'Select port Port 1', exact: true }), 30, -42)
  const repositioned = (await read()).entities.find(entity => entity.id === 'port-shape')
  expect(repositioned?.kind === 'shape' && repositioned.ports?.[0].position).not.toEqual(
    initialPosition?.kind === 'shape' && initialPosition.ports?.[0].position,
  )
  expect(await visiblePath.getAttribute('d')).not.toBe(movedPath)
  await panel.getByLabel('Port name').fill('Inbound')
  await panel.getByRole('button', { name: 'Save name' }).click()
  expect(attached(await read())).toEqual(attached(original))
  await page.screenshot({ path: testInfo.outputPath('ports-after.png') })
  await panel.getByRole('button', { name: 'Delete port', exact: true }).click()
  await panel.getByLabel('Destination').selectOption({ label: 'Port 2' })
  await panel.getByRole('button', { name: 'Delete and reattach' }).click()
  expect(new Set(attached(await read())).size).toBe(1)
  await page.reload()
  expect(new Set(attached(await read())).size).toBe(1)
})

test('placeholder label and context toolbar avoid overlapping tall orthogonal route handles', async ({ page }) => {
  const topBox = createDefaultEntity('shape', 'top-box', { x: 420, y: 30 }, { shape: 'rectangle', title: 'Top' })
  const botBox = createDefaultEntity('shape', 'bot-box', { x: 560, y: 580 }, { shape: 'rectangle', title: 'Bottom' })
  const route = {
    sourceCenter: { x: 490, y: 65 },
    targetCenter: { x: 630, y: 615 },
    vertices: [
      { x: 490, y: 100 },
      { x: 490, y: 340 },
      { x: 630, y: 340 },
      { x: 630, y: 580 },
    ],
  }
  await install(page, {
    version: 4,
    entities: [topBox, botBox],
    connections: [{
      id: 'tall-rel',
      kind: 'relation',
      source: 'top-box',
      target: 'bot-box',
      title: '',
      notes: '',
      category: '',
      semantics: { type: 'related', direction: 'forward' },
      style: { routing: 'manual-orthogonal', pattern: 'solid', color: '#8ab8be', width: 2, opacity: 1, startMarker: 'none', endMarker: 'arrow' },
      labels: [],
      geometry: { route },
    }],
    collapsed: [],
    openNotes: [],
  })

  await page.getByTestId('rf__edge-tall-rel').press('Enter')
  const toolbar = page.locator('.context-bar')
  await expect(toolbar).toBeVisible()
  const placeholder = page.locator('.edge-label[data-relation="tall-rel"] .edge-title')
  await expect(placeholder).toBeVisible()

  const boxesOverlap = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
    a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y

  const barBox = (await toolbar.boundingBox())!
  const labelBox = (await placeholder.boundingBox())!
  const grips = await page.locator('[data-relation="tall-rel"].route-grip').all()
  expect(grips.length).toBeGreaterThanOrEqual(4)
  for (const grip of grips) {
    const gripBox = (await grip.boundingBox())!
    expect(boxesOverlap(barBox, gripBox)).toBe(false)
    expect(boxesOverlap(labelBox, gripBox)).toBe(false)
  }
})
