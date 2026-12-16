import { expect, test, type Page } from '@playwright/test'
import { seed } from '../src/seed'
import type { Board, Viewport } from '../src/domain'
import { savedBoard } from './storage'

function installBoard(page: Page, board: Board, viewport: Viewport) {
  return page.addInitScript(snapshot => localStorage.setItem('visual-workspace:poc:v1', JSON.stringify(snapshot)), { board, viewport })
}

test('a stale tab retains a recovery copy and does not overwrite the newer board', async ({ page, context }) => {
  await page.goto('/')
  const stale = await context.newPage()
  await stale.goto('/')
  async function rename(tab: Page, title: string) {
    await tab.getByText('Canvas engine', { exact: true }).click()
    await tab.keyboard.press('F2')
    await tab.getByLabel('Node title').fill(title)
    await tab.getByRole('button', { name: 'Save name' }).click()
  }
  await rename(page, 'Newer revision')
  const updatedEntity = (await savedBoard(page)).board.entities.find(node => node.id === 'canvas')
  expect(updatedEntity && updatedEntity.kind === 'mindmap' ? updatedEntity.title : undefined).toBe('Newer revision')
  await rename(stale, 'Stale tab draft')
  await expect(stale.getByText('Conflict · draft backed up')).toBeVisible()
  const download = stale.waitForEvent('download')
  await stale.getByRole('button', { name: 'Download recovery copy' }).click()
  const stream = await (await download).createReadStream()
  const chunks = []
  for await (const chunk of stream!) chunks.push(chunk)
  const backup = JSON.parse(Buffer.concat(chunks).toString()) as { copies: { board: Board }[] }
  const backedUp = backup.copies[0].board.entities.find(node => node.id === 'canvas')
  expect(backedUp && backedUp.kind === 'mindmap' ? backedUp.title : undefined).toBe('Stale tab draft')
  await stale.reload()
  await expect(stale.getByText('Newer revision', { exact: true })).toBeVisible()
})

test('layout reports an external obstacle it cannot place around without changing either object', async ({ page }) => {
  const board: Board = {
    ...seed,
    entities: [
      ...seed.entities,
      {
        id: 'blocking-ink',
        kind: 'freehand',
        position: { x: -10000, y: -10000 },
        size: { width: 20000, height: 20000 },
        points: [{ x: 10, y: 10 }, { x: 15, y: 15 }],
      },
    ],
  }
  await installBoard(page, board, { x: 120, y: 20, zoom: 0.8 })
  await page.goto('/')
  await page.getByText('Canvas engine', { exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: /Auto layout subtree/ }).click()
  await page.getByRole('button', { name: 'Apply layout' }).click()
  await expect(page.getByText('Layout blocked by nearby nodes or drawings. Nothing was moved.')).toBeVisible()
  expect((await savedBoard(page)).board).toEqual(board)
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
})

test('a board change cancels an in-flight layout', async ({ page }) => {
  let workerStarted!: () => void
  const requested = new Promise<void>(resolve => { workerStarted = resolve })
  let release!: () => void
  const hold = new Promise<void>(resolve => { release = resolve })
  await page.route(/elk-worker\.min(?:-[\w-]+)?\.js(?:\?.*)?$/, async route => {
    if (new URL(route.request().url()).searchParams.has('url')) { await route.continue(); return }
    workerStarted()
    await hold
    await route.continue().catch(() => {})
  })
  try {
    await page.goto('/')
    const before = (await savedBoard(page)).board
    await page.getByRole('button', { name: 'Layout', exact: true }).click()
    await page.getByRole('button', { name: 'Apply layout' }).click()
    await requested
    await page.getByRole('button', { name: 'Collapse Canvas engine, 2/2' }).click()
    await expect(page.getByText('Layout cancelled because the board or interaction changed')).toBeVisible()
    const after = (await savedBoard(page)).board
    expect(after.entities).toEqual(before.entities)
    expect(after.collapsed).toContain('canvas')
  } finally { release() }
})

for (const zoom of [0.25, 0.5, 1, 2]) {
  test(`label drag and Escape cancellation at ${zoom * 100}% zoom`, async ({ page }) => {
    const board: Board = {
      ...seed, entities: [
        { ...(seed.entities[0] as Extract<Board['entities'][number], { kind: 'mindmap' }>), position: { x: 0, y: 0 } },
        { ...(seed.entities[1] as Extract<Board['entities'][number], { kind: 'mindmap' }>), position: { x: 430, y: 0 } },
      ],
      connections: [{ ...seed.connections.at(-1)!, source: 'workspace', target: 'canvas' }],
    }
    await installBoard(page, board, { x: 130, y: 300, zoom })
    await page.goto('/')
    const label = page.getByRole('button', { name: 'Persists to', exact: true })
    await expect(label).toBeVisible()
    const drag = async (cancel: boolean) => {
      const box = (await label.boundingBox())!
      const x = box.x + box.width / 2, y = box.y + box.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + 34 * zoom, y + 32 * zoom, { steps: 5 })
      if (cancel) await page.keyboard.press('Escape')
      await page.mouse.up()
    }
    await drag(true)
    expect((await savedBoard(page)).board.connections[0].geometry).toBeUndefined()
    await drag(false)
    expect((await savedBoard(page)).board.connections[0].geometry?.label?.x).toBeCloseTo(34, 0)
  })
}

test('interrupting a node drag preserves its position and a completed drag is one undo', async ({ page }) => {
  await page.goto('/')
  const before = (await savedBoard(page)).board
  const title = page.getByText('Drawing tools', { exact: true })
  const gesture = async (cancel: boolean) => {
    const box = (await title.boundingBox())!
    await page.mouse.move(box.x + 14, box.y + 8)
    await page.mouse.down()
    await page.mouse.move(box.x + 55, box.y + 38, { steps: 8 })
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
  }
  await gesture(true)
  expect((await savedBoard(page)).board).toEqual(before)
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
  await gesture(false)
  expect((await savedBoard(page)).board.entities).not.toEqual(before.entities)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  expect((await savedBoard(page)).board).toEqual(before)
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
})

test('a quota failure leaves saved data untouched and offers a download of the draft', async ({ page }) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args: Parameters<IDBObjectStore['put']>) {
      if (this.name === 'boards') throw new DOMException('Simulated quota', 'QuotaExceededError')
      return put.apply(this, args)
    }
  })
  await page.goto('/')
  await page.getByText('Canvas engine', { exact: true }).click()
  await page.keyboard.press('F2')
  await page.getByLabel('Node title').fill('Unsaved draft')
  await page.getByRole('button', { name: 'Save name' }).click()
  await expect(page.getByText('Could not save locally')).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download recovery copy' }).click()
  const stream = await (await download).createReadStream()
  const chunks = []
  for await (const chunk of stream!) chunks.push(chunk)
  const copy = JSON.parse(Buffer.concat(chunks).toString()) as { current: { board: Board } }
  const copiedCanvas = copy.current.board.entities.find(node => node.id === 'canvas')
  expect(copiedCanvas && copiedCanvas.kind === 'mindmap' ? copiedCanvas.title : undefined).toBe('Unsaved draft')
  const savedTitle = await page.evaluate(() => new Promise<string>((resolve, reject) => {
    const request = indexedDB.open('visual-workspace')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const read = db.transaction('boards').objectStore('boards').get('local-board')
      read.onerror = () => { db.close(); reject(read.error) }
      read.onsuccess = () => { db.close(); resolve(read.result.board.entities.find((node: { id: string }) => node.id === 'canvas').title) }
    }
  }))
  expect(savedTitle).toBe('Canvas engine')
})
