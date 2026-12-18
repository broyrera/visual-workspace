import { expect, test, type Page } from '@playwright/test'
import type { Board, Viewport } from '../src/domain'
import { seed } from '../src/seed'
import { savedBoard } from './storage'

async function installBoard(page: Page, board: Board, viewport: Viewport = { x: 0, y: 0, zoom: 1 }) {
  await page.addInitScript(
    snapshot => localStorage.setItem('visual-workspace:poc:v1', JSON.stringify(snapshot)),
    { board, viewport },
  )
}

test('Line tool attaches directly to mindmap nodes and shapes, stays attached when moved, and persists across reload', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  // Create a Rectangle shape in open canvas space below existing nodes
  await page.getByRole('button', { name: 'Shape tool (Rectangle)' }).click()
  const overlay = page.getByLabel('Create shape area')
  const ovBox = (await overlay.boundingBox())!
  await page.mouse.move(ovBox.x + 260, ovBox.y + 420)
  await page.mouse.down()
  await page.mouse.move(ovBox.x + 420, ovBox.y + 500, { steps: 6 })
  await page.mouse.up()

  const shapeNode = page.locator('.react-flow__node[data-id]').filter({ hasText: 'Shape' }).first()
  await expect(shapeNode).toBeVisible()
  const mindmapNode = page.locator('.react-flow__node[data-id="workspace"]')
  const mmBox = (await mindmapNode.boundingBox())!
  const shBox = (await shapeNode.boundingBox())!

  // Switch to Line tool and draw from Mindmap node to Shape perimeter
  await page.getByRole('button', { name: 'Line', exact: true }).click()
  const lineOverlay = page.getByLabel('Create line area')
  await expect(lineOverlay).toBeVisible()

  const startX = mmBox.x + mmBox.width / 2
  const startY = mmBox.y + mmBox.height - 2
  const endX = shBox.x + shBox.width / 2
  const endY = shBox.y + 4

  await page.mouse.move(startX, startY)
  await expect(page.locator('.snap-indicator')).toBeVisible()
  await page.mouse.down()
  await page.mouse.move(endX, endY, { steps: 10 })
  await expect(page.locator('.snap-indicator')).toBeVisible()
  await page.mouse.up()

  // Dual-attached line promotes to canonical connection with identical ID and undirected default semantics
  const afterDraw = await savedBoard(page)
  const createdShape = afterDraw.board.entities.find(e => e.kind === 'shape')!
  const createdConn = afterDraw.board.connections.find(
    c => c.kind === 'relation' && ((c.source === 'workspace' && c.target === createdShape.id) || (c.target === 'workspace' && c.source === createdShape.id)),
  )
  expect(createdConn).toBeDefined()
  expect(createdConn!.semantics.direction).toBe('undirected')
  expect(afterDraw.board.entities.some(e => e.id === createdConn!.id)).toBe(false)

  // Move the connected shape and verify endpoint geometry follows automatically
  const edgePath = page.getByTestId(`rf__edge-${createdConn!.id}`).locator('.react-flow__edge-path')
  await expect(edgePath).toHaveCount(1)
  const dBefore = await edgePath.getAttribute('d')

  await page.mouse.move(shBox.x + shBox.width / 2, shBox.y + shBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(shBox.x + shBox.width / 2 + 120, shBox.y + shBox.height / 2 + 40, { steps: 8 })
  await page.mouse.up()

  const dAfter = await edgePath.getAttribute('d')
  expect(dAfter).not.toBe(dBefore)

  // Reload and confirm connection & attachment survive
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  const reloaded = await savedBoard(page)
  expect(reloaded.board.connections.some(c => c.id === createdConn!.id)).toBe(true)
})

test('endpoint grip attaches free end, detaches attached end cleanly with same ID, and Escape cancels cleanly', async ({ page }) => {
  await installBoard(page, {
    version: 4,
    entities: [
      { ...seed.entities[0], id: 'left-card', position: { x: 140, y: 180 } } as Board['entities'][number],
      { ...seed.entities[1], id: 'right-card', position: { x: 540, y: 180 } } as Board['entities'][number],
    ],
    connections: [],
    collapsed: [],
    openNotes: [],
  })
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  const leftBox = (await page.locator('.react-flow__node[data-id="left-card"]').boundingBox())!
  const rightBox = (await page.locator('.react-flow__node[data-id="right-card"]').boundingBox())!

  // 1. Draw an attached-to-free line starting on left-card right edge and ending on empty canvas
  await page.getByRole('button', { name: 'Line', exact: true }).click()
  await page.mouse.move(leftBox.x + leftBox.width - 2, leftBox.y + leftBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(leftBox.x + leftBox.width + 130, leftBox.y + leftBox.height / 2 + 80, { steps: 8 })
  await page.mouse.up()

  const afterPartial = (await savedBoard(page)).board
  const lineEntity = afterPartial.entities.find(e => e.kind === 'line')
  expect(lineEntity).toBeDefined()
  if (!lineEntity || lineEntity.kind !== 'line') return
  expect(lineEntity.start.kind).toBe('entity')
  expect(lineEntity.end.kind).toBe('free')
  const stableId = lineEntity.id

  // 2. Start dragging end grip onto right-card, then cancel with Escape -> board unchanged
  const endGrip = page.getByRole('button', { name: 'Move line end' })
  await expect(endGrip).toBeVisible()
  const egBox = (await endGrip.boundingBox())!
  await page.mouse.move(egBox.x + egBox.width / 2, egBox.y + egBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(rightBox.x + 4, rightBox.y + rightBox.height / 2, { steps: 6 })
  await page.keyboard.press('Escape')
  await page.mouse.up()

  const afterCancel = (await savedBoard(page)).board
  expect(afterCancel).toEqual(afterPartial)

  // 3. Drag end grip onto right-card -> promotes to Connection with identical stableId
  const egBox2 = (await endGrip.boundingBox())!
  await page.mouse.move(egBox2.x + egBox2.width / 2, egBox2.y + egBox2.height / 2)
  await page.mouse.down()
  await page.mouse.move(rightBox.x + 4, rightBox.y + rightBox.height / 2, { steps: 8 })
  await page.mouse.up()

  const afterPromote = (await savedBoard(page)).board
  expect(afterPromote.entities.some(e => e.id === stableId)).toBe(false)
  const promoted = afterPromote.connections.find(c => c.id === stableId)
  expect(promoted).toBeDefined()
  expect(promoted!.source).toBe('left-card')
  expect(promoted!.target).toBe('right-card')

  // 4. Drag promoted end grip onto empty canvas -> demotes back to LineEntity with identical stableId
  const promotedEndGrip = page.getByRole('button', { name: 'Move line end' })
  await expect(promotedEndGrip).toBeVisible()
  const pgBox = (await promotedEndGrip.boundingBox())!
  await page.mouse.move(pgBox.x + pgBox.width / 2, pgBox.y + pgBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(rightBox.x + 40, rightBox.y + 180, { steps: 8 })
  await page.mouse.up()

  const afterDemote = (await savedBoard(page)).board
  expect(afterDemote.connections.some(c => c.id === stableId)).toBe(false)
  const demoted = afterDemote.entities.find(e => e.id === stableId)
  expect(demoted?.kind).toBe('line')
  if (demoted && demoted.kind === 'line') {
    expect(demoted.start.kind).toBe('entity')
    expect(demoted.end.kind).toBe('free')
  }

  // Undo restores the promoted connection cleanly
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  const afterUndo = (await savedBoard(page)).board
  expect(afterUndo.connections.some(c => c.id === stableId)).toBe(true)
})

test('Alt modifier suppresses snapping during Line drawing and offscreen-endpoint lines still render across viewport', async ({ page }) => {
  await installBoard(page, {
    version: 4,
    entities: [
      { ...seed.entities[0], id: 'near-card', position: { x: 220, y: 200 } } as Board['entities'][number],
      {
        id: 'offscreen-line',
        kind: 'line',
        start: { kind: 'free', point: { x: -700, y: 160 } },
        end: { kind: 'free', point: { x: 2100, y: 420 } },
        label: 'Spanning beam',
        style: { pattern: 'solid', routing: 'straight', color: '#8ab8be', width: 2, opacity: 1, startMarker: 'none', endMarker: 'filled-arrow' },
      },
    ],
    connections: [],
    collapsed: [],
    openNotes: [],
  })
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  // Offscreen free-to-free line renders in SVG edge layer even with both endpoints offscreen
  await expect(page.getByTestId('rf__edge-offscreen-line').locator('.react-flow__edge-path')).toHaveCount(1)

  // Draw a line over near-card while holding Alt -> endpoints remain free (no snap)
  const cardBox = (await page.locator('.react-flow__node[data-id="near-card"]').boundingBox())!
  await page.getByRole('button', { name: 'Line', exact: true }).click()
  await page.keyboard.down('Alt')
  await page.mouse.move(cardBox.x + cardBox.width - 2, cardBox.y + cardBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(cardBox.x + cardBox.width + 140, cardBox.y + cardBox.height / 2, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up('Alt')

  const board = (await savedBoard(page)).board
  const altLine = board.entities.find(e => e.kind === 'line' && e.id !== 'offscreen-line')
  expect(altLine).toBeDefined()
  if (altLine && altLine.kind === 'line') {
    expect(altLine.start.kind).toBe('free')
    expect(altLine.end.kind).toBe('free')
  }
})

test('segment and corner drags commit one editable route with persistence and undo', async ({ page }) => {
  await installBoard(page, {
    version: 4,
    entities: [{
      id: 'editable-line', kind: 'line',
      start: { kind: 'free', point: { x: 250, y: 330 } },
      end: { kind: 'free', point: { x: 720, y: 330 } },
      style: { routing: 'straight', pattern: 'dashed', width: 2, opacity: 1, color: '#b6adc9', startMarker: 'none', endMarker: 'arrow' },
    }],
    connections: [], collapsed: [], openNotes: [],
  })
  await page.goto('/')
  const edge = page.getByTestId('rf__edge-editable-line')
  await edge.press('Enter')
  const horizontal = page.getByRole('button', { name: 'Move horizontal segment 1', exact: true })
  const current = async () => {
    const line = (await savedBoard(page)).board.entities.find(entity => entity.id === 'editable-line')
    if (!line || line.kind !== 'line') throw new Error('Expected line')
    return line
  }
  const move = async (name: string, dx: number, dy: number, cancel = false) => {
    const handle = page.getByRole('button', { name, exact: true })
    await expect(handle).toBeVisible()
    const box = (await handle.boundingBox())!
    const x = box.x + box.width / 2, y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 9 })
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
  }

  await expect(horizontal).toBeVisible()
  await move('Move horizontal segment 1', 0, -100, true)
  expect((await current()).style.routing).toBe('straight')
  await move('Move horizontal segment 1', 0, -100)
  const bent = await current()
  expect(bent.style.routing).toBe('manual-orthogonal')
  expect(bent.geometry?.route?.vertices).toHaveLength(6)
  expect(bent.style.pattern).toBe('dashed')
  expect(bent.style.endMarker).toBe('arrow')

  await page.getByRole('button', { name: 'Snap to grid' }).click()
  await move('Move vertical segment 2', 36, 12)
  await page.getByRole('button', { name: 'Snap to grid' }).click()
  const shifted = await current()
  expect(shifted.geometry?.route?.vertices[1].x).toBeGreaterThan(bent.geometry!.route!.vertices[1].x)
  expect(shifted.geometry!.route!.vertices[1].x % 22).toBe(0)
  expect(shifted.start).toEqual(bent.start)
  expect(shifted.end).toEqual(bent.end)

  await move('Move bend 2', -16, -30)
  const corner = await current()
  expect(corner.geometry?.route?.vertices).not.toEqual(shifted.geometry?.route?.vertices)
  const vertices = corner.geometry!.route!.vertices
  for (let i = 1; i < vertices.length; i++) {
    expect(vertices[i].x === vertices[i - 1].x || vertices[i].y === vertices[i - 1].y).toBe(true)
  }

  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  expect((await current()).geometry).toEqual(shifted.geometry)
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  expect((await current()).geometry).toEqual(corner.geometry)
  await page.reload()
  expect((await current()).geometry).toEqual(corner.geometry)
  await edge.press('Enter')
  await page.getByRole('button', { name: 'Move bend 2', exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Reset to automatic' }).click()
  expect((await current()).style.routing).toBe('orthogonal')
  expect((await current()).geometry?.route).toBeUndefined()
  const point = await edge.locator('path').first().evaluate(path => {
    const route = path as SVGPathElement
    const point = route.getPointAtLength(route.getTotalLength() * 0.12).matrixTransform(route.getScreenCTM()!)
    return { x: point.x, y: point.y }
  })
  await page.mouse.dblclick(point.x, point.y)
  expect((await current()).style.routing).toBe('manual-orthogonal')
})
