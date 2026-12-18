import { expect, test } from '@playwright/test'
import { exportDocument } from '../src/exchange'
import { createMetadata, type Board } from '../src/domain'
import { seed } from '../src/seed'

const origin = process.env.PLAYWRIGHT_HOSTED_URL

async function registerAndImport(page: import('@playwright/test').Page, board: Board, title: string) {
  await page.goto(origin + '/')
  await page.getByRole('button', { name: 'Create an account' }).click()
  await page.getByLabel('Display name').fill('Canvas regression tester')
  await page.getByLabel('Email').fill(`canvas-${crypto.randomUUID()}@example.test`)
  await page.getByLabel('Password', { exact: true }).fill('workspace-canvas-test-password')
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Personal' })).toBeVisible()
  const payload = await exportDocument({ board, metadata: createMetadata(title), viewport: { x: 0, y: 0, zoom: 1 } })
  await page.getByLabel('Import JSON').setInputFiles({ name: 'canvas.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(payload)) })
  await expect(page.getByText('Saved to workspace', { exact: true })).toBeVisible()
}

test('hosted hierarchy, focus, visibility, and persistence use the server document', async ({ page }) => {
  test.skip(!origin, 'Set PLAYWRIGHT_HOSTED_URL to the running hosted application.')
  await registerAndImport(page, seed, 'Hosted canvas checks')
  const documentUrl = page.url()

  await page.getByRole('button', { name: 'Collapse Canvas engine, 2/2' }).click()
  await expect(page.getByText('Shared coordinates', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Saved to workspace', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Expand Canvas engine, 2/2' })).toBeVisible()
  await expect(page.getByText('Shared coordinates', { exact: true })).toHaveCount(0)

  await page.getByRole('button', { name: 'Expand Canvas engine, 2/2' }).click()
  await expect(page.getByText('Shared coordinates', { exact: true })).toBeVisible()
  await expect(page.getByText('Saved to workspace', { exact: true })).toBeVisible()
  await page.getByText('Knowledge model', { exact: true }).click({ modifiers: ['Control'] })
  await expect(page.locator('.card.active')).toHaveCount(3)
  await page.keyboard.press('Escape')
  await expect(page.locator('.card.dim')).toHaveCount(0)
  const undoButton = page.getByRole('button', { name: 'Undo', exact: true })
  const redoButton = page.getByRole('button', { name: 'Redo', exact: true })
  await expect(undoButton).toBeEnabled()
  await undoButton.click()
  await expect(page.getByText('Shared coordinates', { exact: true })).toHaveCount(0)
  await expect(redoButton).toBeEnabled()
  await redoButton.click()
  await expect(page.getByText('Shared coordinates', { exact: true })).toBeVisible()
  await expect(page.getByText('Saved to workspace', { exact: true })).toBeVisible()

  // Drag a node, undo the accidental drag, verify persistence across reload, and redo
  const focusNode = page.locator('.react-flow__node[data-id="workspace"]')
  const beforeBox = await focusNode.boundingBox()
  if (!beforeBox) throw new Error('Expected workspace node bounding box')
  await page.mouse.move(beforeBox.x + beforeBox.width / 2, beforeBox.y + beforeBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(beforeBox.x + beforeBox.width / 2 + 140, beforeBox.y + beforeBox.height / 2 + 80, { steps: 8 })
  await page.mouse.up()
  await expect(page.getByText('Saved to workspace', { exact: true })).toBeVisible()
  const movedBox = await focusNode.boundingBox()
  if (!movedBox) throw new Error('Expected moved workspace node bounding box')
  expect(Math.abs(movedBox.x - beforeBox.x)).toBeGreaterThan(80)

  await undoButton.click()
  await expect(page.getByText('Saved to workspace', { exact: true })).toBeVisible()
  const undoneBox = await focusNode.boundingBox()
  if (!undoneBox) throw new Error('Expected undone workspace node bounding box')
  expect(Math.abs(undoneBox.x - beforeBox.x)).toBeLessThan(6)
  await page.reload()
  const reloadedBox = await focusNode.boundingBox()
  if (!reloadedBox) throw new Error('Expected reloaded workspace node bounding box')
  expect(Math.abs(reloadedBox.x - beforeBox.x)).toBeLessThan(6)

  const databases = await page.evaluate(() => indexedDB.databases?.().then(items => items.map(item => item.name)) ?? [])
  expect(databases).not.toContain('visual-workspace-hosted')
  expect(databases).not.toContain('visual-workspace')
  const response = await page.request.get(origin + '/api/v1' + new URL(documentUrl).pathname)
  expect(response.ok()).toBe(true)
  const result = await response.json() as { data: { board: typeof seed } }
  expect(result.data.board.collapsed).toEqual([])
})

test('hosted viewport keeps a curved edge visible when both endpoints leave the screen', async ({ page }) => {
  test.skip(!origin, 'Set PLAYWRIGHT_HOSTED_URL to the running hosted application.')
  const base = seed.connections.at(-1)!
  const board: Board = {
    version: 4, collapsed: [], openNotes: [],
    entities: [
      { kind: 'mindmap', id: 'outside-a', title: 'Outside A', tone: 'blue', position: { x: -710, y: 140 } },
      { kind: 'mindmap', id: 'outside-b', title: 'Outside B', tone: 'blue', position: { x: -680, y: 470 } },
    ],
    connections: [{ ...base, id: 'offscreen-link', title: 'Crosses screen', source: 'outside-a', target: 'outside-b',
      geometry: { control: { x: 1910, y: 0 } }, style: { ...base.style, routing: 'curve' } }],
  }
  await registerAndImport(page, board, 'Hosted viewport checks')
  await page.getByRole('button', { name: 'Pan', exact: true }).click()
  await page.mouse.move(1380, 650)
  await page.mouse.down()
  await page.mouse.move(100, 650, { steps: 12 })
  await page.mouse.up()
  await expect(page.locator('.react-flow__node')).toHaveCount(0)
  const path = page.getByTestId('rf__edge-offscreen-link').locator('.react-flow__edge-path')
  await expect(path).toHaveCount(1)
  const crosses = await path.evaluate(element => {
    const shape = element as SVGPathElement
    const point = shape.getPointAtLength(shape.getTotalLength() / 2).matrixTransform(shape.getScreenCTM()!)
    return point.x >= 0 && point.x < innerWidth && point.y >= 0 && point.y < innerHeight
  })
  expect(crosses).toBe(true)
})
