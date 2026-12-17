import { expect, test, type Locator, type Page } from '@playwright/test'
import { savedBoard } from './storage'
import { seed } from '../src/seed'

const card = (page: Page, title: string) => page.locator('.card').filter({ has: page.getByText(title, { exact: true }) })
const item = (page: Page, name: string | RegExp) => page.getByRole('menuitem', { name })
async function drag(page: Page, locator: Locator, dx: number, dy: number) {
  await expect(locator).toBeVisible()
  const box = (await locator.boundingBox())!
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 8 })
  await page.mouse.up()
}
async function nameNode(page: Page, title: string) {
  await page.getByLabel('Node title').fill(title)
  await page.getByRole('button', { name: 'Create node' }).click()
  await expect(card(page, title)).toBeVisible()
}

test('creates nodes, edits hierarchy, and supports context menus and keyboard shortcuts', async ({ page }) => {
  await page.goto('/')
  const pane = page.locator('.react-flow__pane')
  await pane.click({ button: 'right', position: { x: 205, y: 315 } })
  await expect(item(page, /Add root node/)).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await nameNode(page, 'Research')
  await card(page, 'Research').click()
  await page.keyboard.press('Tab')
  await nameNode(page, 'Library')
  await card(page, 'Library').click()
  await page.keyboard.press('Enter')
  await nameNode(page, 'Notes')
  await expect(page.getByRole('button', { name: 'Collapse Research, 2/2' })).toBeVisible()

  await card(page, 'Visual workspace').click({ button: 'right' })
  await item(page, 'Move to parent').click()
  await card(page, 'Canvas engine').click()
  await expect(page.getByText('Choose a different parent outside this subtree')).toBeVisible()
  await card(page, 'Research').click()
  await expect(page.getByRole('button', { name: 'Collapse Research, 3/8' })).toBeVisible()
  expect((await savedBoard(page)).board.connections.find(link => link.id === 'model-schema')?.source).toBe('model')

  await card(page, 'Library').click({ button: 'right' })
  await item(page, 'Move to parent').click()
  const from = (await card(page, 'Library').boundingBox())!, to = (await card(page, 'Local data').boundingBox())!
  await drag(page, card(page, 'Library'), to.x + to.width / 2 - from.x - from.width / 2, to.y + to.height / 2 - from.y - from.height / 2)
  await expect(page.getByRole('button', { name: 'Collapse Local data, 3/3' })).toBeVisible()

  await card(page, 'Visual workspace').click()
  await page.keyboard.press('Delete')
  await page.getByRole('button', { name: 'Delete selected, keep children' }).click()
  await expect(card(page, 'Visual workspace')).toHaveCount(0)
  await expect(card(page, 'Canvas engine')).toBeVisible()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(card(page, 'Visual workspace')).toBeVisible()
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect(card(page, 'Visual workspace')).toHaveCount(0)

  await pane.click({ position: { x: 50, y: 460 } })
  await page.keyboard.press('p')
  await expect(page.getByLabel('Freehand drawing area')).toBeVisible()
  await page.keyboard.down('Space')
  await expect(page.getByRole('button', { name: 'Pan', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.up('Space')
  await expect(page.getByLabel('Freehand drawing area')).toBeVisible()
  await page.keyboard.press('v')
  await expect(page.getByLabel('Freehand drawing area')).toHaveCount(0)
  await card(page, 'Research').click()
  await page.keyboard.press('F2')
  await page.getByLabel('Node title').press('End')
  await page.getByLabel('Node title').press('p')
  await expect(page.getByLabel('Freehand drawing area')).toHaveCount(0)
  await page.getByRole('button', { name: 'Save name' }).click()
  await expect(card(page, 'Researchp')).toBeVisible()
})

test('manual path, notes and labels persist independently, with undo and reconnect', async ({ page }) => {
  await page.goto('/')
  const title = page.getByRole('button', { name: 'Persists to', exact: true })
  await title.click({ button: 'right' })
  await item(page, 'Edit path').click()
  const grip = page.getByRole('button', { name: 'Curve control point' })
  await expect(grip).toBeVisible()
  await drag(page, grip, 95, -60)
  const link = async () => (await savedBoard(page)).board.connections.find(link => link.id === 'model-schema')!
  const controlled = await link()
  expect(controlled.geometry?.control).toBeDefined()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  expect((await link()).geometry).toBeUndefined()
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  expect((await link()).geometry).toEqual(controlled.geometry)

  await drag(page, title, 62, 30)
  await page.getByRole('button', { name: 'Notes', exact: true }).click()
  await page.getByRole('button', { name: 'Show note on canvas' }).click()
  await drag(page, page.getByRole('button', { name: 'Drag notes' }), 85, 48)
  const moved = await link()
  expect(moved.geometry?.label).toBeDefined()
  expect(moved.geometry?.note).toBeDefined()
  await title.click({ button: 'right' })
  await item(page, 'Add waypoint').click()
  const waypoint = page.getByRole('button', { name: 'Waypoint 1' })
  await drag(page, waypoint, -26, 52)
  const modified = await link()
  expect(modified.geometry?.waypoints).toHaveLength(1)
  await page.getByRole('button', { name: 'Collapse Visual workspace, 3/5' }).click()
  await expect(page.getByRole('button', { name: 'Persists to · proxy' })).toBeVisible()
  expect((await link()).geometry).toEqual(modified.geometry)
  await page.getByRole('button', { name: 'Expand Visual workspace, 3/5' }).click()
  await savedBoard(page)
  await page.reload()
  await expect(title).toBeVisible()
  expect((await link()).geometry).toEqual(modified.geometry)
  await title.click({ button: 'right' })
  await item(page, 'Edit path').click()
  await waypoint.click({ button: 'right' })
  await item(page, 'Remove waypoint').click()
  expect((await link()).geometry?.waypoints).toHaveLength(0)
  await title.click({ button: 'right' })
  await item(page, 'Reconnect target').click()
  await card(page, 'Autosave').click()
  expect((await link()).target).toBe('autosave')
})

test('ELK anchors scoped layout, translates collapsed descendants, and supports undo', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Collapse Canvas engine, 2/2' }).click()
  const before = (await savedBoard(page)).board
  await card(page, 'Visual workspace').click({ button: 'right' })
  await item(page, /Auto layout subtree/).click()
  await page.getByLabel('Direction').selectOption('DOWN')
  await page.getByRole('button', { name: 'Apply layout' }).click()
  await expect(page.getByText('Layout applied', { exact: true })).toBeVisible()
  const after = (await savedBoard(page)).board
  const position = (board: typeof before, id: string) => {
    const e = board.entities.find(node => node.id === id)!
    if (e.kind === 'line') throw new Error(`Expected positioned entity for ${id}`)
    return e.position
  }
  expect(position(after, 'workspace')).toEqual(position(before, 'workspace'))
  expect(position(after, 'storage')).toEqual(position(before, 'storage'))
  expect(position(after, 'canvas')).not.toEqual(position(before, 'canvas'))
  expect(position(after, 'coordinates').x - position(after, 'canvas').x).toBeCloseTo(
    position(before, 'coordinates').x - position(before, 'canvas').x)
  expect(position(after, 'coordinates').y - position(after, 'canvas').y).toBeCloseTo(
    position(before, 'coordinates').y - position(before, 'canvas').y)
  expect(after.connections).toEqual(before.connections)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  expect((await savedBoard(page)).board).toEqual(before)
})

test('migrates a POC board and preserves the original localStorage backup', async ({ page }) => {
  const legacyBoard = {
    version: 1,
    nodes: seed.entities.filter(e => e.kind === 'mindmap').map(({ id, position, title, tone, notes, color }) => ({
      id, position, title, tone, ...(notes ? { notes } : {}), ...(color ? { color } : {}),
    })),
    connections: seed.connections.map(({ id, source, target, kind, title, notes, category }) => ({
      id, source, target, kind, title, notes, category,
      style: { pattern: 'dashed', routing: 'curve', color: '#b4a0ce', width: 2, arrows: 'end' },
    })),
    strokes: [],
    collapsed: ['canvas'],
    openNotes: ['model-schema'],
  }
  const legacy = JSON.stringify({ board: legacyBoard, viewport: { x: 210, y: 35, zoom: 0.85 } })
  await page.addInitScript(raw => localStorage.setItem('visual-workspace:poc:v1', raw), legacy)
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Expand Canvas engine, 2/2' })).toBeVisible()
  expect((await savedBoard(page)).board.version).toBe(4)
  expect((await savedBoard(page)).viewport.zoom).toBe(0.85)
  expect(await page.evaluate(() => localStorage.getItem('visual-workspace:poc:v1'))).toBe(legacy)
  await page.getByRole('button', { name: 'Expand Canvas engine, 2/2' }).click()
  await savedBoard(page)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Collapse Canvas engine, 2/2' })).toBeVisible()
})

test('reads invalid legacy data without overwriting it or initializing IndexedDB boards', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('visual-workspace:poc:v1', 'invalid-json'))
  await page.goto('/')
  await expect(page.getByText('Local data unavailable · saving paused')).toBeVisible()
  await page.getByRole('button', { name: 'Collapse Canvas engine, 2/2' }).click()
  expect(await page.evaluate(() => localStorage.getItem('visual-workspace:poc:v1'))).toBe('invalid-json')
})

test('parallel edges separate and a self-loop can be edited', async ({ page }) => {
  await page.goto('/')
  await expect(card(page, 'Canvas engine')).toBeVisible()
  await page.keyboard.press('c')
  for (let i = 0; i < 2; i++) {
    await card(page, 'Canvas engine').click()
    await card(page, 'Autosave').click()
  }
  const links = (await savedBoard(page)).board.connections.filter(link => link.source === 'canvas' && link.target === 'autosave')
  expect(links).toHaveLength(2)
  const paths = await Promise.all(links.map(link => page.locator(`[data-testid="rf__edge-${link.id}"] .react-flow__edge-path`).getAttribute('d')))
  expect(paths[0]).not.toBe(paths[1])
  await card(page, 'Canvas engine').click()
  await card(page, 'Canvas engine').click()
  const loop = (await savedBoard(page)).board.connections.find(link => link.kind === 'relation' && link.source === link.target)!
  await expect(page.locator(`[data-relation="${loop.id}"] .edge-title`)).toBeVisible()
})

test('left-drag box selection multi-selects nodes and Delete removes them', async ({ page }) => {
  await page.goto('/')
  const first = await card(page, 'Autosave').boundingBox()
  const second = await card(page, 'Board schema').boundingBox()
  expect(first).not.toBeNull()
  expect(second).not.toBeNull()
  const minX = Math.min(first!.x, second!.x) - 24
  const minY = Math.min(first!.y, second!.y) - 24
  const maxX = Math.max(first!.x + first!.width, second!.x + second!.width) + 24
  const maxY = Math.max(first!.y + first!.height, second!.y + second!.height) + 24

  await page.mouse.move(maxX, maxY)
  await page.mouse.down()
  await page.mouse.move(minX, minY, { steps: 6 })
  await page.mouse.up()

  await expect(page.getByRole('toolbar', { name: 'Selection actions' })).toBeVisible()
  await page.keyboard.press('Delete')
  await expect(card(page, 'Autosave')).toHaveCount(0)
  await expect(card(page, 'Board schema')).toHaveCount(0)
})
