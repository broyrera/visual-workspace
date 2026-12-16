import { expect, test, type Page } from '@playwright/test'
import type { Board, Viewport } from '../src/domain'
import { defaultRelationSemantics, defaultStyle } from '../src/domain'
import { savedBoard } from './storage'

async function installBoard(page: Page, board: Board, viewport: Viewport = { x: 0, y: 0, zoom: 1 }) {
  await page.addInitScript(
    snapshot => localStorage.setItem('visual-workspace:poc:v1', JSON.stringify(snapshot)),
    { board, viewport },
  )
}

const DEFAULT_SHAPE_STYLE = {
  fill: '#1e2633',
  borderColor: '#7da5d4',
  borderWidth: 1.5,
  borderPattern: 'solid' as const,
  textColor: '#e4e4e7',
  fontSize: 13,
  fontFamily: 'sans' as const,
  fontWeight: 'medium' as const,
  textAlign: 'center' as const,
}

function twoShapesBoard(): Board {
  return {
    version: 4,
    entities: [
      {
        id: 'box-a',
        kind: 'shape',
        shape: 'rounded-rectangle',
        position: { x: 140, y: 140 },
        size: { width: 150, height: 72 },
        text: 'Alpha',
        style: DEFAULT_SHAPE_STYLE,
      },
      {
        id: 'box-b',
        kind: 'shape',
        shape: 'rounded-rectangle',
        position: { x: 380, y: 140 },
        size: { width: 150, height: 72 },
        text: 'Beta',
        style: DEFAULT_SHAPE_STYLE,
      },
    ],
    connections: [],
    collapsed: [],
    openNotes: [],
  }
}

test('group creation, group drag, enter/exit group editing, ungroup, and undo persist cleanly', async ({ page }) => {
  await installBoard(page, twoShapesBoard())
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  await page.locator('.react-flow__node[data-id="box-a"]').click()
  await page.locator('.react-flow__node[data-id="box-b"]').click({ modifiers: ['Shift'] })

  const groupBtn = page.getByRole('button', { name: 'Group selection' })
  await expect(groupBtn).toBeVisible()
  await groupBtn.click()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  const afterGroup = await savedBoard(page)
  const group = afterGroup.board.entities.find(e => e.kind === 'group')!
  expect(group).toBeDefined()
  expect(afterGroup.board.entities.find(e => e.id === 'box-a')?.parentId).toBe(group.id)
  expect(afterGroup.board.entities.find(e => e.id === 'box-b')?.parentId).toBe(group.id)

  // Dragging member while group is outside edit scope drags group + both members together cleanly once
  const aNode = page.locator('.react-flow__node[data-id="box-a"]')
  const aBoxBefore = (await aNode.boundingBox())!
  await page.mouse.move(aBoxBefore.x + aBoxBefore.width / 2, aBoxBefore.y + aBoxBefore.height / 2)
  await page.mouse.down()
  await page.mouse.move(aBoxBefore.x + aBoxBefore.width / 2 + 80, aBoxBefore.y + aBoxBefore.height / 2 + 60, { steps: 6 })
  await page.mouse.up()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  const afterDrag = await savedBoard(page)
  const movedA = afterDrag.board.entities.find(e => e.id === 'box-a')!
  const movedB = afterDrag.board.entities.find(e => e.id === 'box-b')!
  if (movedA.kind !== 'shape' || movedB.kind !== 'shape') throw new Error('expected shapes')
  expect(movedA.position.x).toBeGreaterThan(190)
  expect(movedB.position.x).toBeGreaterThan(430)

  // Double-click group member enters group editing mode
  await aNode.dblclick()
  await expect(page.getByText('Editing group:')).toBeVisible()

  // Clicking member inside active group selects the individual member instead of outer group
  await aNode.click()
  await expect(aNode.locator('.entity-box')).toHaveClass(/active/)
  await page.keyboard.press('Escape')
  await expect(page.getByText('Editing group:')).toBeHidden()

  // Select group and ungroup via ContextBar, then verify undo & reload
  await aNode.click()
  await page.getByRole('button', { name: 'Ungroup' }).click()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  const afterUngroup = await savedBoard(page)
  expect(afterUngroup.board.entities.some(e => e.kind === 'group')).toBe(false)
  expect(afterUngroup.board.entities.find(e => e.id === 'box-a')?.parentId).toBeUndefined()

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  const afterReload = await savedBoard(page)
  expect(afterReload.board.entities.some(e => e.kind === 'group')).toBe(true)
})

test('container drop reparents with highlight, Alt suppresses drop, drag-out detaches, and container layout runs', async ({ page }) => {
  const board: Board = {
    version: 4,
    entities: [
      {
        id: 'frame-1',
        kind: 'container',
        title: 'Service Zone',
        position: { x: 80, y: 80 },
        size: { width: 460, height: 280 },
        padding: 24,
        layout: { mode: 'layered', direction: 'RIGHT', spacing: 40, levels: 110 },
        style: {
          fill: '#171b23',
          borderColor: '#485264',
          borderWidth: 1.5,
          borderPattern: 'dashed',
          cornerRadius: 12,
          titleColor: '#d0d7e2',
        },
      },
      {
        id: 'c-1',
        kind: 'shape',
        shape: 'rectangle',
        parentId: 'frame-1',
        position: { x: 110, y: 140 },
        size: { width: 120, height: 64 },
        text: 'Step 1',
        style: DEFAULT_SHAPE_STYLE,
      },
      {
        id: 'free-shape',
        kind: 'shape',
        shape: 'rectangle',
        position: { x: 620, y: 140 },
        size: { width: 120, height: 64 },
        text: 'Drop Me',
        style: DEFAULT_SHAPE_STYLE,
      },
    ],
    connections: [
      {
        id: 'flow-1',
        kind: 'relation',
        source: 'c-1',
        target: 'free-shape',
        title: 'Next',
        category: 'Architecture',
        notes: '',
        semantics: { ...defaultRelationSemantics, type: 'directed-flow', direction: 'forward' },
        style: { ...defaultStyle, endMarker: 'filled-arrow' },
      },
    ],
    collapsed: [],
    openNotes: [],
  }

  await installBoard(page, board)
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  const freeNode = page.locator('.react-flow__node[data-id="free-shape"]')
  const frameNode = page.locator('.react-flow__node[data-id="frame-1"]')
  const freeBox = (await freeNode.boundingBox())!
  const frameBox = (await frameNode.boundingBox())!

  // Drag free-shape into container holding Alt -> no reparent
  await page.keyboard.down('Alt')
  await page.mouse.move(freeBox.x + freeBox.width / 2, freeBox.y + freeBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(frameBox.x + 340, frameBox.y + 160, { steps: 6 })
  await expect(frameNode.locator('.container-entity')).not.toHaveClass(/drop-target/)
  await page.mouse.up()
  await page.keyboard.up('Alt')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  expect((await savedBoard(page)).board.entities.find(e => e.id === 'free-shape')?.parentId).toBeUndefined()

  // Drag outside back then drop into container without Alt -> reparents cleanly with drop-target feedback
  const movedBox = (await freeNode.boundingBox())!
  await page.mouse.move(movedBox.x + movedBox.width / 2, movedBox.y + movedBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(frameBox.x + frameBox.width + 120, frameBox.y + 160, { steps: 6 })
  await page.mouse.up()

  const outsideBox = (await freeNode.boundingBox())!
  await page.mouse.move(outsideBox.x + outsideBox.width / 2, outsideBox.y + outsideBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(frameBox.x + 320, frameBox.y + 170, { steps: 8 })
  await expect(frameNode.locator('.container-entity')).toHaveClass(/drop-target/)
  await page.mouse.up()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  expect((await savedBoard(page)).board.entities.find(e => e.id === 'free-shape')?.parentId).toBe('frame-1')

  // Run container layered auto-layout via ContextBar
  await page.mouse.click(frameBox.x + 40, frameBox.y + 14)
  await page.getByRole('button', { name: 'Auto layout container' }).click()
  await expect(page.getByText('Layout applied')).toBeVisible()
  const afterLayout = await savedBoard(page)
  const laidOutFree = afterLayout.board.entities.find(e => e.id === 'free-shape')!
  const laidOutC1 = afterLayout.board.entities.find(e => e.id === 'c-1')!
  if (laidOutFree.kind !== 'shape' || laidOutC1.kind !== 'shape') throw new Error('expected shapes')
  expect(laidOutFree.position.x).toBeGreaterThan(laidOutC1.position.x)

  // Drag free-shape back outside container -> detaches parentId
  const insideBox = (await freeNode.boundingBox())!
  await page.mouse.move(insideBox.x + insideBox.width / 2, insideBox.y + insideBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(frameBox.x + frameBox.width + 160, frameBox.y + 170, { steps: 6 })
  await page.mouse.up()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  expect((await savedBoard(page)).board.entities.find(e => e.id === 'free-shape')?.parentId).toBeUndefined()
})

test('Layers panel manages locking, visibility, stacking, and clickable visual diagnostics', async ({ page }) => {
  const overlap = twoShapesBoard()
  // Place Beta overlapping Alpha to trigger overlapping_entities diagnostic
  if (overlap.entities[1].kind === 'shape') {
    overlap.entities[1] = { ...overlap.entities[1], position: { x: 180, y: 155 } }
  }
  await installBoard(page, overlap)
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Layers', exact: true }).click()
  const layers = page.getByRole('complementary', { name: 'Layers and composition' })
  await expect(layers).toBeVisible()

  // Lock Alpha via Layers panel
  await layers.getByRole('button', { name: 'Lock Alpha' }).click()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  const alphaNode = page.locator('.react-flow__node[data-id="box-a"]')
  const beforeLock = (await alphaNode.boundingBox())!
  await page.mouse.move(beforeLock.x + 30, beforeLock.y + 20)
  await page.mouse.down()
  await page.mouse.move(beforeLock.x + 120, beforeLock.y + 80, { steps: 5 })
  await page.mouse.up()
  const afterLockAttempt = (await alphaNode.boundingBox())!
  expect(Math.abs(afterLockAttempt.x - beforeLock.x)).toBeLessThan(2)

  // Reorder Beta and toggle Hide on Beta
  await layers.getByRole('button', { name: 'Send Beta backward' }).click()
  await layers.getByRole('button', { name: 'Hide Beta' }).click()
  await expect(page.locator('.react-flow__node[data-id="box-b"]')).toHaveCount(0)

  // Unhide Beta and verify Diagnostics tab flags overlap
  await layers.getByRole('button', { name: 'Show Beta' }).click()
  await expect(page.locator('.react-flow__node[data-id="box-b"]')).toBeVisible()

  await layers.getByRole('tab', { name: 'Check' }).click()
  const diag = layers.getByRole('button', { name: /overlapping entities/i })
  await expect(diag).toBeVisible()
  await diag.click()
  await expect(page.locator('.react-flow__node[data-id="box-b"] .entity-box')).toHaveClass(/active/)
})
