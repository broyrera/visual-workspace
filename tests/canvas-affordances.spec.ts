import { expect, test } from '@playwright/test'
import { savedBoard } from './storage'

test('hover actions, direct parent connection, node color and child labels', async ({ page }) => {
  await page.goto('/')
  const card = (title: string) => page.locator('.card').filter({ has: page.getByText(title, { exact: true }) })
  const graph = async () => (await savedBoard(page)).board
  const workspace = card('Visual workspace')
  const child = page.getByRole('button', { name: 'Add child for Visual workspace' })
  await expect(child).toHaveCount(0)
  await workspace.hover()
  await child.click()
  await page.getByLabel('Node title').fill('New branch')
  await page.getByRole('button', { name: 'Create node' }).click()
  await expect(card('New branch')).toBeVisible()
  await card('New branch').hover()
  await page.getByRole('button', { name: 'Add sibling above for New branch' }).click()
  await page.getByLabel('Node title').fill('Earlier branch')
  await page.getByRole('button', { name: 'Create node' }).click()
  await card('New branch').hover()
  await page.getByRole('button', { name: 'Add sibling below for New branch' }).click()
  await page.getByLabel('Node title').fill('Later branch')
  await page.getByRole('button', { name: 'Create node' }).click()
  const before = await graph()
  const mindmaps = (b: typeof before) => b.entities.filter(e => e.kind === 'mindmap')
  const node = mindmaps(before).find(item => item.title === 'New branch')!
  const siblings = before.connections.filter(link => link.kind === 'hierarchy' && link.source === 'workspace').map(link => link.target)
  expect(siblings.slice(-3)).toEqual(['Earlier branch', 'New branch', 'Later branch'].map(title =>
    mindmaps(before).find(item => item.title === title)!.id))
  await card('New branch').hover()
  const grip = page.getByRole('button', { name: 'Change parent of New branch' })
  const start = (await grip.boundingBox())!, target = (await card('Local data').boundingBox())!
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
  await page.mouse.down()
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 })
  await expect(page.locator('.parent-guide')).toBeVisible()
  await page.mouse.up()
  const moved = await graph()
  const edge = moved.connections.find(link => link.kind === 'hierarchy' && link.target === node.id)!
  expect(edge.source).toBe('storage')
  const movedEntity = moved.entities.find(item => item.id === node.id)
  expect(movedEntity && movedEntity.kind !== 'line' ? movedEntity.position : undefined).toEqual(node.position)

  await page.locator(`.scene-edge[data-id="${edge.id}"]`).hover()
  await page.locator(`.hierarchy-label[data-relation="${edge.id}"]`).click()
  await page.getByLabel('Label', { exact: true }).fill('Research notes')
  await page.getByRole('button', { name: 'Save label' }).click()
  await expect(page.getByRole('button', { name: 'Edit child link label: Research notes' })).toBeVisible()
  await card('New branch').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Change node color' }).click()
  await page.getByLabel('Color', { exact: true }).fill('#ab735f')
  await page.getByRole('button', { name: 'Save color' }).click()
  await expect(card('New branch')).toHaveCSS('--accent', '#ab735f')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  expect(mindmaps(await graph()).find(item => item.id === node.id)?.color).toBeUndefined()
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  expect(mindmaps(await graph()).find(item => item.id === node.id)?.color).toBe('#ab735f')
  await page.reload()
  await expect(card('New branch')).toHaveCSS('--accent', '#ab735f')
  await expect(page.getByRole('button', { name: 'Edit child link label: Research notes' })).toBeVisible()
})

test('node drag keeps unrelated edge geometry and header position steady', async ({ page }) => {
  await page.goto('/')
  await savedBoard(page)
  const header = page.locator('.board-name')
  const center = (await header.boundingBox())!.x
  const relation = page.locator('[data-testid="rf__edge-model-schema"] .react-flow__edge-path')
  const before = await relation.getAttribute('d')
  const attached = page.locator('[data-testid="rf__edge-workspace-tools"] .react-flow__edge-path')
  const attachedBefore = await attached.getAttribute('d')
  await page.evaluate(() => {
    const canvas = document.querySelector('.scene-edges')!
    const initial = Array.from(canvas.querySelectorAll('.react-flow__edge-path'))
    canvas.setAttribute('data-path-removals', '0')
    new MutationObserver(records => {
      const count = records.flatMap(record => [...record.removedNodes]).filter(node =>
        initial.some(path => node === path || node.contains(path))).length
      if (count) canvas.setAttribute('data-path-removals', String(Number(canvas.getAttribute('data-path-removals')) + count))
    }).observe(canvas, { childList: true, subtree: true })
  })
  const card = page.getByText('Drawing tools', { exact: true })
  const box = (await card.boundingBox())!
  await page.mouse.move(box.x + 10, box.y + 7)
  await page.mouse.down()
  for (const [x, y] of [[40, 10], [95, -30], [140, -80]]) {
    await page.mouse.move(box.x + x, box.y + y, { steps: 5 })
    expect(await relation.getAttribute('d')).toBe(before)
    expect(await attached.getAttribute('d')).not.toBe(attachedBefore)
    expect((await header.boundingBox())!.x).toBe(center)
  }
  await page.mouse.up()
  await savedBoard(page)
  expect((await header.boundingBox())!.x).toBe(center)
  await expect(page.locator('.scene-edges')).toHaveAttribute('data-path-removals', '0')
})
