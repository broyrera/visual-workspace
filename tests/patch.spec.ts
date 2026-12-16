import { expect, test } from '@playwright/test'
import { savedBoard } from './storage'

test('patch preview, atomic apply, destructive diff, single undo, and reload persistence', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  // Read current documentId and fingerprint from Context tab
  await page.getByRole('button', { name: 'Import / Export' }).click()
  await page.getByRole('tab', { name: 'Context' }).click()
  const contextText = await page.getByLabel('Scoped context JSON').inputValue()
  const context = JSON.parse(contextText) as { documentId: string; fingerprint: string; title: string }

  const patch = {
    format: 'visual-workspace-patch',
    version: 1,
    documentId: context.documentId,
    baseFingerprint: context.fingerprint,
    baseMetadata: { title: context.title },
    operations: [
      {
        op: 'node.create',
        id: 'refresh-token',
        parent: 'model',
        title: 'Refresh Token',
      },
      {
        op: 'connection.create',
        id: 'refresh-persists',
        kind: 'relation',
        source: 'refresh-token',
        target: 'schema',
        title: 'Stored in',
      },
      {
        op: 'node.update',
        id: 'tools',
        changes: { title: 'Composition Tools' },
      },
      {
        op: 'node.delete',
        id: 'autosave',
        mode: 'keep-children',
      },
      {
        op: 'document.rename',
        title: 'Patched Workspace',
      },
    ],
  }

  await page.getByRole('tab', { name: 'Patch' }).click()
  await page.getByLabel(/Patch JSON/).fill(JSON.stringify(patch, null, 2))
  await page.getByRole('button', { name: 'Preview patch' }).click()

  const preview = page.getByLabel('Patch preview')
  await expect(preview).toContainText('+1 / ~1 / -1 items')
  await expect(preview).toContainText('Patched Workspace')
  await expect(page.getByLabel('Destructive operations')).toContainText('Deletes 1 entity(s)')

  // Preview must not mutate the active board before Apply is clicked
  await expect(page.getByText('Refresh Token', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Autosave', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Apply patch' }).click()
  await expect(page.getByText('Refresh Token', { exact: true })).toBeVisible()
  await expect(page.getByText('Composition Tools', { exact: true })).toBeVisible()
  await expect(page.getByText('Autosave', { exact: true })).toHaveCount(0)
  await expect(page.locator('.board-name')).toContainText('Patched Workspace')

  // Single undo rolls back the entire 5-operation patch atomically
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByText('Refresh Token', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Autosave', { exact: true })).toBeVisible()
  await expect(page.locator('.board-name')).toContainText('Product foundations')

  // Redo reapplies and survives reload
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect(page.getByText('Refresh Token', { exact: true })).toBeVisible()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('Refresh Token', { exact: true })).toBeVisible()
  await expect(page.locator('.board-name')).toContainText('Patched Workspace')
})

test('stale fingerprint and invalid patches are rejected without mutating board', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Import / Export' }).click()
  await page.getByRole('tab', { name: 'Context' }).click()
  const context = JSON.parse(await page.getByLabel('Scoped context JSON').inputValue()) as {
    documentId: string
    fingerprint: string
  }
  await page.getByRole('button', { name: 'Close dialog' }).click()

  // Edit a node so the exported fingerprint becomes stale
  await page.getByText('Canvas engine', { exact: true }).click()
  await page.keyboard.press('F2')
  await page.getByLabel('Node title').fill('Edited Canvas')
  await page.getByRole('button', { name: 'Save name' }).click()
  const before = (await savedBoard(page)).board

  await page.getByRole('button', { name: 'Import / Export' }).click()
  await page.getByRole('tab', { name: 'Patch' }).click()
  await page.getByLabel(/Patch JSON/).fill(JSON.stringify({
    format: 'visual-workspace-patch',
    version: 1,
    documentId: context.documentId,
    baseFingerprint: context.fingerprint,
    operations: [{ op: 'node.update', id: 'model', changes: { title: 'Should Fail' } }],
  }))
  await page.getByRole('button', { name: 'Preview patch' }).click()
  await expect(page.getByLabel('Patch validation errors')).toContainText('fingerprint_conflict')

  // Invalid operation (hierarchy cycle) also fails safely
  await page.getByLabel(/Patch JSON/).fill(JSON.stringify({
    format: 'visual-workspace-patch',
    version: 1,
    documentId: context.documentId,
    baseFingerprint: '0'.repeat(64),
    operations: [{ op: 'node.reparent', id: 'workspace', parent: 'coordinates' }],
  }))
  await page.getByRole('button', { name: 'Preview patch' }).click()
  await expect(page.getByLabel('Patch validation errors')).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()

  expect((await savedBoard(page)).board).toEqual(before)
})
