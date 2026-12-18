import { expect, test, type Page } from '@playwright/test'
import { savedBoard } from './storage'

const origin = process.env.PLAYWRIGHT_HOSTED_URL
const password = 'workspace-test-password'

async function register(page: Page) {
  const email = `hosted-${crypto.randomUUID()}@example.test`
  await page.goto(origin + '/hosted')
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
    await page.goto(origin + '/')
    await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 225, y: 315 } })
    await page.getByRole('menuitem', { name: /Add root node/ }).click()
    await page.getByLabel('Node title').fill('Local preservation marker')
    await page.getByRole('button', { name: 'Create node' }).click()
    const originalLocal = await savedBoard(page)
    expect(JSON.stringify(originalLocal.board)).toContain('Local preservation marker')
    const email = await register(page)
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
    await page.goto(origin + '/')
    expect(await savedBoard(page)).toEqual(originalLocal)
  })

  test('preserves offline drafts and rejects edits against a newer server revision', async ({ page, context }) => {
    await register(page)
    await createDocument(page, 'Draft baseline')
    const boardUrl = page.url()
    const second = await context.newPage()
    await second.goto(boardUrl)
    await expect(second.getByText('Saved to workspace', { exact: true })).toBeVisible()
    await page.route('**/api/v1/documents/*/mutations', route => route.abort('internetdisconnected'))
    await renameBoard(page, 'Offline draft title')
    await expect(page.getByText('Offline · draft pending')).toBeVisible()

    await renameBoard(second, 'Server title')
    await expect(second.getByText('Saved to workspace', { exact: true })).toBeVisible()
    await page.unroute('**/api/v1/documents/*/mutations')
    await page.getByRole('button', { name: 'Retry hosted save' }).click()
    await expect(page.getByText('Conflict · draft pending')).toBeVisible()
    await page.getByRole('button', { name: 'Recover drafts' }).click()
    const [download] = await Promise.all([page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download draft' }).click()])
    expect(download.suggestedFilename()).toBe('Offline-draft-title-draft.json')
    await page.reload()
    await expect(page.getByText('Server title', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Recover drafts' })).toBeVisible()
  })
})
