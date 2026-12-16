import { expect, test, type Locator } from '@playwright/test'
import { readFileSync } from 'node:fs'

function rectsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

async function mustBox(locator: Locator) {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  return box!
}

for (const vp of [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
]) {
  test(`shell panels remain non-overlapping at ${vp.width}x${vp.height}`, async ({ page }) => {
    await page.setViewportSize(vp)
    await page.goto('/')
    await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

    const rail = await mustBox(page.getByRole('region', { name: 'Visual board' }).locator('.creation-rail'))
    const nav = await mustBox(page.locator('.nav-dock'))
    const minimap = await mustBox(page.locator('.react-flow__minimap'))

    expect(rectsOverlap(rail, nav)).toBe(false)
    expect(rectsOverlap(nav, minimap)).toBe(false)
    expect(rectsOverlap(rail, minimap)).toBe(false)

    // Open inspector via contextual selection bar and verify zero chrome collision
    await page.getByRole('button', { name: 'Persists to', exact: true }).click()
    const ctxBar = await mustBox(page.getByRole('toolbar', { name: 'Selection actions' }))
    await page.getByRole('button', { name: 'Inspect properties' }).click()
    const inspector = await mustBox(page.getByLabel('Relationship inspector'))

    expect(rectsOverlap(inspector, nav)).toBe(false)
    expect(rectsOverlap(inspector, minimap)).toBe(false)
    expect(rectsOverlap(ctxBar, rail)).toBe(false)
  })
}

test('visual primitive palette, contextual bar density, hiding during drag, and inspector pinning', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  // Visual palette opens with categorized SVG previews and closes on Escape
  await page.getByRole('button', { name: 'Choose shape kind' }).click()
  const palette = page.getByRole('menu', { name: 'Shape palette' })
  await expect(palette).toBeVisible()
  await expect(palette.locator('.palette-card svg')).toHaveCount(9)
  await page.keyboard.press('Escape')
  await expect(palette).toHaveCount(0)

  // Untitled hierarchy edges do not clutter the canvas with "Child" badges at rest
  await expect(page.locator('.hierarchy-label')).toHaveCount(0)

  // Selecting a mindmap node shows compact contextual bar (<= 6 actions) and hides while dragging
  const node = page.getByText('Visual workspace', { exact: true })
  await node.click()
  const bar = page.getByRole('toolbar', { name: 'Selection actions' })
  await expect(bar).toBeVisible()
  expect(await bar.locator('button').count()).toBeLessThanOrEqual(6)

  const box = await mustBox(node)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 20, { steps: 4 })
  await expect(bar).toHaveCount(0)
  await page.mouse.up()
  await expect(bar).toBeVisible()

  // Inspector stays closed until requested, preserves viewport on open, and pinning carries across selections
  await expect(page.getByLabel('Entity inspector')).toHaveCount(0)
  const beforeVp = await page.locator('.nav-dock span').nth(0).textContent()
  await page.keyboard.press('i')
  await expect(page.getByLabel('Entity inspector')).toBeVisible()
  expect(await page.locator('.nav-dock span').nth(0).textContent()).toBe(beforeVp)

  await page.getByRole('button', { name: 'Pin inspector' }).click()
  await page.getByText('Canvas engine', { exact: true }).click()
  await expect(page.getByLabel('Entity inspector')).toBeVisible()
  await expect(page.getByLabel('Mindmap title')).toHaveValue('Canvas engine')
})

test('color swatches render cleanly, empty board shows quick-start guide, and untitled relations hide placeholder badges', async ({ page }) => {
  const flowJson = readFileSync('examples/decision-process-flow.json', 'utf8')
  await page.goto('/')
  await page.getByRole('button', { name: 'Import / Export' }).click()
  await page.getByRole('tab', { name: 'Import' }).click()
  await page.getByLabel('Import mode').selectOption('replace')
  await page.getByLabel(/JSON payload/).fill(flowJson)
  await page.getByRole('button', { name: 'Preview import' }).click()
  await page.getByRole('button', { name: 'Backup & replace board' }).click()

  // Untitled f4/f5 relations should not render fallback "Relationship" badges at rest
  await expect(page.locator('.edge-title')).not.toContainText(['Relationship'])

  // Check color input swatch height in Entity inspector
  await page.getByText('Alert Fired', { exact: true }).click()
  await page.getByRole('button', { name: 'Inspect properties' }).click()
  const fillBox = await mustBox(page.getByLabel('Fill color'))
  expect(fillBox.height).toBeGreaterThanOrEqual(24)

  // Empty board state shows onboarding hint and hides empty minimap slab
  const emptyJson = JSON.stringify({ format: 'visual-workspace', version: 2, title: 'Blank', entities: [], relations: [] })
  await page.getByRole('button', { name: 'Import / Export' }).click()
  await page.getByRole('tab', { name: 'Import' }).click()
  await page.getByLabel('Import mode').selectOption('replace')
  await page.getByLabel(/JSON payload/).fill(emptyJson)
  await page.getByRole('button', { name: 'Preview import' }).click()
  await page.getByRole('button', { name: 'Backup & replace board' }).click()

  await expect(page.getByLabel('Empty canvas guide')).toBeVisible()
  await expect(page.locator('.react-flow__minimap')).toHaveCount(0)
})
