import { expect, test, type Page } from '@playwright/test'
import { seed } from '../src/seed'

const origin = process.env.PLAYWRIGHT_HOSTED_URL
const password = 'workspace-test-password'

async function register(page: Page) {
  const email = `hosted-${crypto.randomUUID()}@example.test`
  await page.goto(origin + '/')
  await page.getByRole('button', { name: 'Create an account' }).click()
  await page.getByLabel('Display name').fill('Acceptance tester')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Personal' })).toBeVisible()
  return email
}

async function createDocument(page: Page, title: string) {
  await page.getByRole('button', { name: 'New document' }).click()
  await page.getByLabel('Document title').fill(title)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Saved to workspace', { exact: true })).toBeVisible()
}

async function renameBoard(page: Page, title: string) {
  await page.getByRole('button', { name: 'Rename board' }).click()
  await page.getByLabel('Board title').fill(title)
  await page.getByRole('button', { name: 'Save title' }).click()
}

test.describe('hosted workspaces', () => {
  test.skip(!origin, 'Set PLAYWRIGHT_HOSTED_URL to the running hosted application.')

  test('registers, persists a canvas edit through sign-out, and imports the local board as a copy', async ({ page }) => {
    const email = await register(page)
    const originalLocal = { ...seed, entities: seed.entities.map(entity => entity.id === 'workspace' && entity.kind === 'mindmap'
      ? { ...entity, title: 'Local preservation marker' } : entity) }
    await page.evaluate(board => new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('visual-workspace', 2)
      open.onupgradeneeded = () => { open.result.createObjectStore('boards', { keyPath: 'id' }) }
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const tx = db.transaction('boards', 'readwrite')
        tx.objectStore('boards').put({ id: 'local-board', board, viewport: { x: 0, y: 0, zoom: 1 } })
        tx.oncomplete = () => { db.close(); resolve() }
        tx.onerror = () => { db.close(); reject(tx.error) }
      }
    }), originalLocal)
    await page.getByRole('button', { name: 'Create workspace' }).click()
    await page.getByLabel('Workspace name').fill('Architecture team')
    await page.getByLabel('Description').fill('Diagrams for the team')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Architecture team' })).toBeVisible()
    await createDocument(page, 'System design')
    const boardUrl = page.url()

    await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 225, y: 315 } })
    await page.getByRole('menuitem', { name: /Add root node/ }).click()
    await page.getByLabel('Node title').fill('Hosted architecture node')
    await page.getByRole('button', { name: 'Create node' }).click()
    await expect(page.getByText('Hosted architecture node', { exact: true })).toBeVisible()
    await expect(page.getByText('Saved to workspace', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
    await expect(page.getByRole('button', { name: /AI Agent Bridge/i })).toHaveCount(0)

    await page.getByRole('link', { name: /Library/ }).click()
    await page.getByRole('link', { name: /Account/ }).click()
    await page.getByRole('button', { name: 'Sign out' }).click()
    await expect(page.getByRole('heading', { name: 'Sign in to your workspace' })).toBeVisible()
    await page.goto(boardUrl)
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByText('Hosted architecture node', { exact: true })).toBeVisible()
    await page.getByRole('link', { name: /Library/ }).click()
    await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
    await expect(page.getByRole('link', { name: 'System design (copy)', exact: true })).toBeVisible()
    await page.getByRole('textbox', { name: 'Search documents' }).fill('copy')
    await expect(page.getByRole('link', { name: 'System design', exact: true })).toHaveCount(0)
    const copy = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'System design (copy)' }) })
    await copy.getByRole('button', { name: 'Archive', exact: true }).click()
    await expect(page.getByText('No documents match your search.')).toBeVisible()
    await page.getByRole('button', { name: 'Show archived' }).click()
    await copy.getByRole('button', { name: 'Restore' }).click()
    await expect(copy).toHaveCount(0)
    await page.getByRole('button', { name: 'Show active' }).click()
    await expect(copy).toBeVisible()
    await page.getByRole('button', { name: 'Import local board' }).click()
    await expect(page.getByText('Saved to workspace', { exact: true })).toBeVisible()
    await expect(page.getByText('Local preservation marker', { exact: true })).toBeVisible()
    const retained = await page.evaluate(() => new Promise<unknown>((resolve, reject) => {
      const open = indexedDB.open('visual-workspace')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const get = db.transaction('boards').objectStore('boards').get('local-board')
        get.onsuccess = () => { db.close(); resolve(get.result.board) }
        get.onerror = () => { db.close(); reject(get.error) }
      }
    }))
    expect(retained).toEqual(originalLocal)
  })

  test('keeps unsaved edits in memory and rejects edits against a newer server revision', async ({ page, context }) => {
    await register(page)
    await createDocument(page, 'Draft baseline')
    const boardUrl = page.url()
    const second = await context.newPage()
    await second.goto(boardUrl)
    await expect(second.getByText('Saved to workspace', { exact: true })).toBeVisible()
    await page.route('**/api/v1/documents/*/mutations', route => route.abort('internetdisconnected'))
    await renameBoard(page, 'Offline draft title')
    await expect(page.getByText('Offline · unsaved changes')).toBeVisible()

    await renameBoard(second, 'Server title')
    await expect(second.getByText('Saved to workspace', { exact: true })).toBeVisible()
    await page.unroute('**/api/v1/documents/*/mutations')
    await page.getByRole('button', { name: 'Retry hosted save' }).click()
    await expect(page.getByText('Conflict · unsaved changes')).toBeVisible()
    await page.getByRole('button', { name: 'Unsaved changes' }).click()
    const [download] = await Promise.all([page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download unsaved document' }).click()])
    expect(download.suggestedFilename()).toBe('Offline-draft-title-unsaved.json')
    await page.getByRole('button', { name: 'Close' }).click()
    let warned = false
    page.once('dialog', dialog => { warned = true; void dialog.accept() })
    await page.reload()
    expect(warned).toBe(true)
    await expect(page.getByText('Server title', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Unsaved changes' })).toHaveCount(0)
  })

  test('invalid local import leaves the source and hosted document intact', async ({ page }) => {
    await register(page)
    await page.evaluate(() => localStorage.setItem('visual-workspace:poc:v1', 'invalid-json'))
    await createDocument(page, 'Existing hosted board')
    await page.getByRole('link', { name: /Library/ }).click()
    await page.getByRole('button', { name: 'Import local board' }).click()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Existing hosted board' })).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('visual-workspace:poc:v1'))).toBe('invalid-json')
  })

  test('retry after a lost acknowledgement keeps one server revision', async ({ page }) => {
    await register(page)
    await createDocument(page, 'Receipt baseline')
    const path = '/api/v1' + new URL(page.url()).pathname
    const before = await (await page.request.get(origin + path)).json() as { data: { revision: string } }
    let intercepted = false
    await page.route('**/api/v1/documents/*/mutations', async route => {
      if (intercepted) { await route.continue(); return }
      intercepted = true
      const response = await route.fetch()
      expect(response.ok()).toBe(true)
      await route.abort('internetdisconnected')
    })
    await renameBoard(page, 'Committed despite lost reply')
    await expect(page.getByText('Offline · unsaved changes')).toBeVisible()
    await page.unroute('**/api/v1/documents/*/mutations')
    await page.getByRole('button', { name: 'Retry hosted save' }).click()
    await expect(page.getByText('Saved to workspace', { exact: true })).toBeVisible()
    const after = await (await page.request.get(origin + path)).json() as { data: { revision: string; metadata: { title: string } } }
    expect(BigInt(after.data.revision)).toBe(BigInt(before.data.revision) + 1n)
    expect(after.data.metadata.title).toBe('Committed despite lost reply')
  })
})
