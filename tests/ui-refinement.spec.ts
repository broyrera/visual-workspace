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

  // Regression protection: mindmap cards, collapse counter offset, centered relation label, and crisp nav divider
  const rootCard = page.locator('.card', { hasText: 'Visual workspace' })
  const rootCardBox = await mustBox(rootCard)
  expect(rootCardBox.width).toBeGreaterThanOrEqual(140)
  expect(rootCardBox.height).toBeGreaterThanOrEqual(36)
  const branchBox = await mustBox(rootCard.locator('.branch'))
  expect(branchBox.x).toBeGreaterThanOrEqual(rootCardBox.x + rootCardBox.width)

  const modelCardBox = await mustBox(page.locator('.card', { hasText: 'Knowledge model' }))
  const schemaCardBox = await mustBox(page.locator('.card', { hasText: 'Board schema' }))
  const edgeLabelBox = await mustBox(page.getByRole('button', { name: 'Persists to', exact: true }))
  const expectedEdgeMidX = (modelCardBox.x + schemaCardBox.x) / 2
  expect(Math.abs(edgeLabelBox.x + edgeLabelBox.width / 2 - expectedEdgeMidX)).toBeLessThan(95)

  const dividerBox = await mustBox(page.locator('.nav-dock .divider'))
  expect(dividerBox.width).toBeLessThanOrEqual(3)
  expect(dividerBox.height).toBeGreaterThanOrEqual(12)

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
  const beforeVp = await page.locator('.nav-dock span:not(.divider)').nth(0).textContent()
  await page.keyboard.press('i')
  await expect(page.getByLabel('Entity inspector')).toBeVisible()
  expect(await page.locator('.nav-dock span:not(.divider)').nth(0).textContent()).toBe(beforeVp)

  await page.getByRole('button', { name: 'Pin inspector' }).click()
  await page.getByText('Canvas engine', { exact: true }).click()
  await expect(page.getByLabel('Entity inspector')).toBeVisible()
  await expect(page.getByLabel('Mindmap title')).toHaveValue('Canvas engine')
})

test('quick marker changes preserve semantics, semantic presets apply cleanly, and SVG contour/popover clamping hold', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  // Visual-only marker customization keeps existing semantic type ("depends_on") & direction ("forward") intact
  await page.getByRole('button', { name: 'Persists to', exact: true }).click()
  await page.getByRole('button', { name: 'Endpoint markers' }).click()
  await page.getByRole('menuitem', { name: 'Both filled arrows' }).click()

  await page.getByRole('button', { name: 'Inspect properties' }).click()
  await expect(page.getByLabel('Semantic type')).toHaveValue('depends_on')
  await expect(page.getByLabel('Directionality')).toHaveValue('forward')
  await expect(page.getByLabel('Start marker')).toHaveValue('filled-arrow')
  await expect(page.getByLabel('End marker')).toHaveValue('filled-arrow')

  // Semantic preset option ("Composition") updates both semantic metadata and markers consistently
  await page.getByRole('button', { name: 'Endpoint markers' }).click()
  await page.getByRole('menuitem', { name: 'Composition' }).click()
  await expect(page.getByLabel('Semantic type')).toHaveValue('composition')
  await expect(page.getByLabel('Start marker')).toHaveValue('filled-diamond')
  await expect(page.getByLabel('End marker')).toHaveValue('none')

  // Popover and toolbar remain inside canvas & clear of the open inspector and nav dock
  await page.getByRole('button', { name: 'Endpoint markers' }).click()
  const markerMenuBox = await mustBox(page.getByRole('menu', { name: 'Quick marker options' }))
  const inspectorBox = await mustBox(page.getByLabel('Relationship inspector'))
  const railBox = await mustBox(page.locator('.creation-rail'))
  const navBox = await mustBox(page.locator('.nav-dock'))
  expect(rectsOverlap(markerMenuBox, inspectorBox)).toBe(false)
  expect(rectsOverlap(markerMenuBox, railBox)).toBe(false)
  expect(rectsOverlap(markerMenuBox, navBox)).toBe(false)

  // Non-rectangular focused shape uses SVG stroke highlight rather than a square CSS outline
  const flowJson = readFileSync('examples/decision-process-flow.json', 'utf8')
  await page.getByRole('button', { name: 'Import / Export' }).click()
  await page.getByRole('tab', { name: 'Import' }).click()
  await page.getByLabel('Import mode').selectOption('replace')
  await page.getByLabel(/JSON payload/).fill(flowJson)
  await page.getByRole('button', { name: 'Preview import' }).click()
  await page.getByRole('button', { name: 'Backup & replace board' }).click()

  await page.getByRole('button', { name: 'Classify', exact: true }).click()
  const diamondNode = page.locator('.react-flow__node', { hasText: 'Customer Impact?' }).locator('.shape-node')
  await expect(diamondNode).toHaveClass(/is-focused/)
  await expect(diamondNode).not.toHaveClass(/\bactive\b/)
  await expect(diamondNode.locator('polygon')).toHaveAttribute('stroke', '#7da5d4')

  // Edge clamping when entity sits near bottom edge with open inspector: bar & popover stay inside bounds
  await page.getByText('Schedule Fix', { exact: true }).click()
  await page.keyboard.press('i')
  await expect(page.getByLabel('Entity inspector')).toBeVisible()
  const inspBox = await mustBox(page.getByLabel('Entity inspector'))
  const ctxBox = await mustBox(page.getByRole('toolbar', { name: 'Selection actions' }))
  expect(rectsOverlap(ctxBox, inspBox)).toBe(false)
  await page.getByRole('button', { name: 'Quick style' }).click()
  const swatchBox = await mustBox(page.getByRole('menu', { name: 'Quick color options' }))
  expect(rectsOverlap(swatchBox, inspBox)).toBe(false)
  expect(swatchBox.y + swatchBox.height).toBeLessThanOrEqual(720 - 26)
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

test('object library exposes categorized shapes and semantic objects with drag-and-drop', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Object library' }).click()
  const library = page.getByRole('region', { name: 'Object library' })
  await expect(library).toBeVisible()
  await expect(library.getByRole('tab', { name: 'Database' })).toBeVisible()

  await library.getByLabel('Filter library').fill('ERD')
  const erdCard = library.getByRole('button', { name: 'ERD Table' })
  await expect(erdCard).toBeVisible()

  await erdCard.dragTo(page.locator('.react-flow__pane'), { targetPosition: { x: 640, y: 380 } })
  await expect(page.getByLabel('Entity inspector')).toBeVisible()
  await expect(page.locator('.react-flow__node', { hasText: 'new_table' })).toHaveCount(1)
  await library.getByRole('button', { name: 'Close object library' }).click()
  await expect(library).toHaveCount(0)
})
