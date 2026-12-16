import { expect, test, type Page } from '@playwright/test'
import { seed } from '../src/seed'
import { savedBoard } from './storage'

async function readStoredRecord(page: Page) {
  return page.evaluate(() => new Promise<{
    id: string
    metadata?: { id: string; title: string; createdAt: string; updatedAt: string }
    revision?: number
  }>((resolve, reject) => {
    const open = indexedDB.open('visual-workspace')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const get = db.transaction('boards').objectStore('boards').get('local-board')
      get.onerror = () => { db.close(); reject(get.error) }
      get.onsuccess = () => { db.close(); resolve(get.result) }
    }
  }))
}

async function readRecoveryCount(page: Page) {
  return page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('visual-workspace')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const count = db.transaction('recovery').objectStore('recovery').count()
      count.onerror = () => { db.close(); reject(count.error) }
      count.onsuccess = () => { db.close(); resolve(count.result) }
    }
  }))
}

test('persists document UUID across reloads, migrates legacy IDB records, and renames board with undo', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  const first = await readStoredRecord(page)
  expect(first.id).toBe('local-board')
  expect(first.metadata?.id).toMatch(/^[0-9a-f-]{36}$/i)
  expect(first.metadata?.title).toBe('Product foundations')

  await page.reload()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  const reloaded = await readStoredRecord(page)
  expect(reloaded.metadata?.id).toBe(first.metadata?.id)

  // Simulate pre-7.1 IndexedDB record without metadata and verify safe migration + persistence.
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('visual-workspace')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('boards', 'readwrite')
      const store = tx.objectStore('boards')
      const get = store.get('local-board')
      get.onsuccess = () => {
        const value = { ...get.result }
        delete value.metadata
        store.put(value)
      }
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onerror = () => { db.close(); reject(tx.error) }
    }
  }))
  await page.reload()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  const migrated = await readStoredRecord(page)
  expect(migrated.metadata?.id).toMatch(/^[0-9a-f-]{36}$/i)
  expect(migrated.metadata?.id).not.toBe(first.metadata?.id)
  await page.reload()
  expect((await readStoredRecord(page)).metadata?.id).toBe(migrated.metadata?.id)

  await page.getByRole('button', { name: 'Rename board' }).click()
  await page.getByLabel('Board title').fill('Auth Architecture')
  await page.getByRole('button', { name: 'Save title' }).click()
  await expect(page.locator('.board-name')).toContainText('Auth Architecture')
  await expect(page.locator('.board-name')).toContainText('Auth Architecture')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.locator('.board-name')).toContainText('Product foundations')
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect(page.locator('.board-name')).toContainText('Auth Architecture')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.locator('.board-name')).toContainText('Auth Architecture')
})

test('expanded relationship notes persist in openNotes and lossless export/import restores them with backup and undo', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Persists to', exact: true }).click()
  await page.getByRole('button', { name: 'Notes', exact: true }).click()
  await page.getByRole('button', { name: 'Show note on canvas' }).click()
  await expect(page.locator('.edge-note[data-relation="model-schema"]')).toBeVisible()
  expect((await savedBoard(page)).board.openNotes).toEqual(['model-schema'])

  await page.reload()
  await expect(page.locator('.edge-note[data-relation="model-schema"]')).toBeVisible()

  await page.getByRole('button', { name: 'Import / Export' }).click()
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export full JSON' }).click()
  const stream = await (await downloadPromise).createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream!) chunks.push(chunk)
  const exportedText = Buffer.concat(chunks).toString('utf8')
  const exportedJson = JSON.parse(exportedText) as {
    format: string
    version: number
    metadata: { id: string; title: string }
    document: { openNotes: string[] }
  }
  expect(exportedJson.format).toBe('visual-workspace-document')
  expect(exportedJson.version).toBe(1)
  expect(exportedJson.document.openNotes).toEqual(['model-schema'])
  await page.getByRole('button', { name: 'Close dialog' }).click()

  // Mutate board so we can verify replace import restores exported state + creates backup + supports undo
  await page.getByText('Visual workspace', { exact: true }).click()
  await page.keyboard.press('F2')
  await page.getByLabel('Node title').fill('Modified Title')
  await page.getByRole('button', { name: 'Save name' }).click()
  await expect(page.getByText('Modified Title', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Import / Export' }).click()
  await page.getByRole('tab', { name: 'Import' }).click()
  await page.getByLabel('Import mode').selectOption('replace')
  await page.getByLabel(/JSON payload/).fill(exportedText)
  await page.getByRole('button', { name: 'Preview import' }).click()
  await expect(page.getByLabel('Import preview')).toContainText('visual-workspace-document (replace)')
  await page.getByRole('button', { name: 'Backup & replace board' }).click()

  await expect(page.getByText('Visual workspace', { exact: true })).toBeVisible()
  await expect(page.locator('.edge-note[data-relation="model-schema"]')).toBeVisible()
  expect(await readRecoveryCount(page)).toBeGreaterThanOrEqual(1)
  expect((await readStoredRecord(page)).metadata?.id).toBe(exportedJson.metadata.id)

  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByText('Modified Title', { exact: true })).toBeVisible()
})

test('invalid import leaves board untouched, compact append preserves existing nodes, and context export has valid boundary metadata', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  const before = (await savedBoard(page)).board

  await page.getByRole('button', { name: 'Import / Export' }).click()
  await page.getByRole('tab', { name: 'Import' }).click()
  await page.getByLabel(/JSON payload/).fill(JSON.stringify({
    format: 'visual-workspace',
    version: 1,
    nodes: [{ id: 'a', parent: 'missing', title: 'Broken' }],
  }))
  await page.getByRole('button', { name: 'Preview import' }).click()
  await expect(page.getByLabel('Import validation errors')).toContainText('unknown_parent')
  expect((await savedBoard(page)).board).toEqual(before)

  // Compact append with colliding node ID ('workspace') preserves original and remaps incoming
  const compact = JSON.stringify({
    format: 'visual-workspace',
    version: 1,
    title: 'Auth Flow',
    nodes: [
      { id: 'workspace', title: 'Auth Root' },
      { id: 'token', parent: 'workspace', title: 'Access Token' },
    ],
    relations: [
      { source: 'workspace', target: 'token', title: 'Issues' },
    ],
  })
  await page.getByLabel(/JSON payload/).fill(compact)
  await page.getByRole('button', { name: 'Preview import' }).click()
  await expect(page.getByLabel('Import preview')).toContainText('Adding 2 nodes')
  await page.getByRole('button', { name: 'Append to board' }).click()

  await expect(page.getByText('Auth Root', { exact: true })).toBeVisible()
  await expect(page.getByText('Access Token', { exact: true })).toBeVisible()
  const after = (await savedBoard(page)).board
  expect(after.entities).toHaveLength(seed.entities.length + 2)
  const workspacePos = (board: typeof after) => {
    const e = board.entities.find(n => n.id === 'workspace')
    return e && e.kind !== 'line' ? e.position : undefined
  }
  expect(workspacePos(after)).toEqual(workspacePos(seed))

  // Context export for selected node
  await page.getByText('Knowledge model', { exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Copy context JSON' }).click()
  const contextText = await page.getByLabel('Scoped context JSON').inputValue()
  const contextJson = JSON.parse(contextText) as {
    format: string
    entities: Array<{ id: string }>
    boundaryConnections: Array<{ outsideId: string }>
  }
  expect(contextJson.format).toBe('visual-workspace-context')
  expect(contextJson.entities.map(n => n.id)).toEqual(['model'])
  expect(contextJson.boundaryConnections.some(b => b.outsideId === 'schema')).toBe(true)
})

test('importing a 1,000-node document keeps viewport culling active', async ({ page }) => {
  const nodes = Array.from({ length: 1000 }, (_, i) => ({
    id: `n-${i}`,
    title: `Node ${i}`,
    ...(i > 0 ? { parent: `n-${Math.floor((i - 1) / 3)}` } : {}),
  }))
  const largeCompact = JSON.stringify({
    format: 'visual-workspace',
    version: 1,
    title: 'Large 1k Import',
    nodes,
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Import / Export' }).click()
  await page.getByRole('tab', { name: 'Import' }).click()
  await page.getByLabel('Import mode').selectOption('replace')
  await page.getByLabel(/JSON payload/).fill(largeCompact)
  await page.getByRole('button', { name: 'Preview import' }).click()
  await expect(page.getByLabel('Import preview')).toContainText('total 1000 nodes', { timeout: 15000 })
  await page.getByRole('button', { name: 'Backup & replace board' }).click()

  await expect(page.locator('.board-name')).toContainText('1000 items')
  const mountedNodes = await page.locator('.react-flow__node').count()
  expect(mountedNodes).toBeGreaterThan(0)
  expect(mountedNodes).toBeLessThan(150)
})
