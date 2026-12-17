import { expect, test, type Page } from '@playwright/test'
import { savedBoard } from './storage'

async function createByClick(page: Page, kind: string, x: number, y: number) {
  const overlay = page.getByLabel(`Create ${kind} area`)
  await overlay.click({ position: { x, y } })
}

async function createByDrag(page: Page, kind: string, x1: number, y1: number, x2: number, y2: number) {
  const overlay = page.getByLabel(`Create ${kind} area`)
  const box = (await overlay.boundingBox())!
  await page.mouse.move(box.x + x1, box.y + y1)
  await page.mouse.down()
  await page.mouse.move(box.x + x2, box.y + y2, { steps: 6 })
  await page.mouse.up()
}

test('creates shapes, resizes via corner grip as one undo step, and survives reload', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Choose shape kind' }).click()
  await page.getByRole('menuitem', { name: 'Diamond' }).click()
  await createByDrag(page, 'shape', 160, 120, 320, 230)

  // Section 9: creation keeps large inspector closed and opens contextual selection bar
  await expect(page.getByLabel('Entity inspector')).toHaveCount(0)
  await page.getByRole('button', { name: 'Inspect properties' }).click()

  const shapeText = page.getByLabel('Shape text')
  await shapeText.fill('Gateway')
  await shapeText.blur()

  const beforeSave = await savedBoard(page)
  const diamond = beforeSave.board.entities.find(e => e.kind === 'shape' && e.shape === 'diamond')
  expect(diamond).toBeTruthy()
  if (!diamond || diamond.kind !== 'shape') return
  const initialSize = { ...diamond.size }

  // Drag Resize SE grip outward
  const grip = page.getByRole('button', { name: 'Resize SE' })
  const box = (await grip.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 50, { steps: 6 })
  await page.mouse.up()

  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  const afterResize = (await savedBoard(page)).board.entities.find(e => e.id === diamond.id)
  expect(afterResize?.kind).toBe('shape')
  if (!afterResize || afterResize.kind !== 'shape') return
  expect(afterResize.size.width).toBeGreaterThan(initialSize.width + 40)

  // Single undo restores initial size
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  const afterUndo = (await savedBoard(page)).board.entities.find(e => e.id === diamond.id)
  if (!afterUndo || afterUndo.kind !== 'shape') throw new Error('Expected shape')
  expect(afterUndo.size.width).toBeCloseTo(initialSize.width, 0)

  // Redo restores resized size and persists across reload
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  const afterReload = (await savedBoard(page)).board.entities.find(e => e.id === diamond.id)
  if (!afterReload || afterReload.kind !== 'shape') throw new Error('Expected shape after reload')
  expect(afterReload.text).toBe('Gateway')
  expect(afterReload.size.width).toBeGreaterThan(initialSize.width + 40)
})

test('creates sticky, text, icon, frame, and line primitives and persists across reload', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  // Sticky
  await page.getByRole('button', { name: 'Sticky', exact: true }).click()
  await createByClick(page, 'sticky', 140, 140)
  await page.getByRole('button', { name: 'Inspect properties' }).click()
  await page.getByLabel('Sticky content').fill('Check throughput limit')
  await page.getByLabel('Sticky content').blur()

  // Text
  await page.getByRole('button', { name: 'Text', exact: true }).click()
  await createByClick(page, 'text', 140, 340)
  await page.getByRole('button', { name: 'Inspect properties' }).click()
  await page.getByLabel('Text content').fill('Architecture Overview')
  await page.getByLabel('Text content').blur()

  // Icon (via Visual Primitive Palette)
  await page.getByRole('button', { name: 'Choose shape kind' }).click()
  await page.getByRole('menuitem', { name: 'Icon' }).click()
  await createByClick(page, 'icon', 360, 140)
  await page.getByRole('button', { name: 'Inspect properties' }).click()
  await page.getByLabel('Icon choice').selectOption('shield')
  await page.getByLabel('Icon label').fill('WAF')
  await page.getByLabel('Icon label').blur()

  // Container (Frame)
  await page.getByRole('button', { name: 'Frame', exact: true }).click()
  await createByDrag(page, 'container', 300, 260, 560, 420)
  await page.getByRole('button', { name: 'Inspect properties' }).click()
  await page.getByLabel('Container title').fill('DMZ Zone')
  await page.getByLabel('Container title').blur()

  // Line + endpoint grip move
  await page.getByRole('button', { name: 'Line', exact: true }).click()
  await createByDrag(page, 'line', 180, 460, 380, 460)
  await page.getByRole('button', { name: 'Inspect properties' }).click()
  await page.getByLabel('Line label').fill('Ingress path')
  await page.getByLabel('Line label').blur()

  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  const persisted = (await savedBoard(page)).board
  expect(persisted.entities.some(e => e.kind === 'sticky' && e.content === 'Check throughput limit')).toBe(true)
  expect(persisted.entities.some(e => e.kind === 'text' && e.content === 'Architecture Overview')).toBe(true)
  expect(persisted.entities.some(e => e.kind === 'icon' && e.icon === 'shield' && e.label === 'WAF')).toBe(true)
  expect(persisted.entities.some(e => e.kind === 'container' && e.title === 'DMZ Zone')).toBe(true)
  expect(persisted.entities.some(e => e.kind === 'line' && e.label === 'Ingress path')).toBe(true)
})

test('connects shapes with presets, independent markers, dash-dot pattern, and multi-role labels', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Shape tool (Rectangle)' }).click()
  await createByClick(page, 'shape', 140, 140)
  await page.getByRole('button', { name: 'Inspect properties' }).click()
  await page.getByLabel('Shape text').fill('Client App')
  await page.getByLabel('Shape text').blur()

  await page.getByRole('button', { name: 'Shape tool (Rectangle)' }).click()
  await createByClick(page, 'shape', 520, 140)
  await page.getByRole('button', { name: 'Inspect properties' }).click()
  await page.getByLabel('Shape text').fill('API Server')
  await page.getByLabel('Shape text').blur()

  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByText('Client App', { exact: true }).click()
  await page.getByText('API Server', { exact: true }).click()

  await expect(page.getByLabel('Relationship inspector')).toBeVisible()
  await page.getByRole('button', { name: 'Choose connection preset' }).click()
  await page.getByRole('option', { name: /Composition/ }).click()
  await page.getByLabel('Start marker').selectOption('diamond')
  await page.getByLabel('End marker').selectOption('crow-foot')
  await page.getByText(/Stroke & routing/).click()
  await page.getByLabel('Pattern', { exact: true }).selectOption('dash-dot')
  await page.getByLabel('Opacity').fill('0.8')

  await page.getByText(/Labels \(/).click()
  await page.getByRole('button', { name: 'Add label' }).click()
  await page.getByLabel('Label 1 role').selectOption('sequence')
  await page.getByLabel('Label 1 text').fill('01')
  await page.getByLabel('Label 1 text').blur()

  await expect(page.locator('.conn-extra-label.conn-role-sequence')).toContainText('01')
  await expect(page.locator('svg marker').first()).toBeAttached()

  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  const board = (await savedBoard(page)).board
  const conn = board.connections.find(c => c.kind === 'relation' && c.labels?.some(l => l.role === 'sequence' && l.text === '01'))
  expect(conn).toBeTruthy()
  expect(conn?.style.startMarker).toBe('diamond')
  expect(conn?.style.endMarker).toBe('crow-foot')
  expect(conn?.style.pattern).toBe('dash-dot')
  expect(conn?.style.opacity).toBeCloseTo(0.8, 1)
})

test('importing a 1,000-entity mixed primitive document preserves viewport culling', async ({ page }) => {
  const entities = Array.from({ length: 1000 }, (_, i) => {
    const col = i % 25
    const row = Math.floor(i / 25)
    const position = { x: col * 280, y: row * 190 }
    if (i % 5 === 0) {
      return { id: `e-${i}`, kind: 'shape' as const, shape: 'diamond' as const, text: `Dec ${i}`, position }
    }
    if (i % 5 === 1) {
      return { id: `e-${i}`, kind: 'sticky' as const, content: `Note ${i}`, position }
    }
    if (i % 5 === 2) {
      return { id: `e-${i}`, kind: 'text' as const, content: `Text ${i}`, position }
    }
    if (i % 5 === 3) {
      return { id: `e-${i}`, kind: 'icon' as const, icon: 'database' as const, label: `DB ${i}`, position }
    }
    return { id: `e-${i}`, kind: 'mindmap' as const, title: `Node ${i}`, position }
  })
  const compact = JSON.stringify({
    format: 'visual-workspace',
    version: 2,
    title: 'Mixed 1k Primitives',
    entities,
    relations: [
      { id: 'r-0-1', source: 'e-0', target: 'e-1', style: { pattern: 'dashed', endMarker: 'filled-arrow' } },
    ],
  })

  await page.goto('/')
  await page.getByRole('button', { name: 'Import / Export' }).click()
  await page.getByRole('tab', { name: 'Import' }).click()
  await page.getByLabel('Import mode').selectOption('replace')
  await page.getByLabel(/JSON payload/).fill(compact)
  await page.getByRole('button', { name: 'Preview import' }).click()
  await expect(page.getByLabel('Import preview')).toContainText('1000', { timeout: 15000 })
  await page.getByRole('button', { name: 'Backup & replace board' }).click()

  await expect(page.locator('.board-name')).toContainText('1000 items')
  const mountedNodes = await page.locator('.react-flow__node').count()
  expect(mountedNodes).toBeGreaterThan(0)
  expect(mountedNodes).toBeLessThan(150)
})

test('drag-to-draw previews exact shape, constrains 1:1 with Shift, and opens text edit on Enter', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Choose shape kind' }).click()
  await page.getByRole('menuitem', { name: 'Ellipse' }).click()

  const overlay = page.getByLabel('Create shape area')
  const box = (await overlay.boundingBox())!
  await page.keyboard.down('Shift')
  await page.mouse.move(box.x + 180, box.y + 140)
  await page.mouse.down()
  await page.mouse.move(box.x + 300, box.y + 200, { steps: 4 })

  await expect(page.locator('.draft-primitive ellipse')).toHaveCount(1)
  await expect(page.locator('.draft-primitive text')).toContainText('×')

  await page.mouse.up()
  await page.keyboard.up('Shift')

  const circle = (await savedBoard(page)).board.entities.find(e => e.kind === 'shape' && e.shape === 'ellipse')
  expect(circle).toBeTruthy()
  if (!circle || circle.kind !== 'shape') return
  expect(Math.abs(circle.size.width - circle.size.height)).toBeLessThan(2)

  await page.keyboard.press('Enter')
  const input = page.getByRole('dialog').getByRole('textbox')
  await input.fill('Circle node')
  await page.getByRole('button', { name: 'Save' }).click()

  const updated = (await savedBoard(page)).board.entities.find(e => e.id === circle.id)
  expect(updated && 'text' in updated ? updated.text : undefined).toBe('Circle node')
})
