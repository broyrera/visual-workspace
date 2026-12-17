import { expect, test } from '@playwright/test'
import { savedBoard } from './storage'
import { compileExchange } from '../src/exchange'
import { readFile } from 'node:fs/promises'

test('semantic palette creates all built-ins and reusable custom objects survive reload', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  for (const label of ['Epic', 'Feature', 'User Story', 'Task', 'Document', 'Code', 'ERD Table', 'API Endpoint', 'New template']) {
    await page.getByRole('button', { name: 'Choose shape kind' }).click()
    await page.getByRole('textbox', { name: 'Search objects' }).fill(label === 'New template' ? 'Custom' : label)
    await page.getByRole('menuitem', { name: label, exact: true }).click()
    await expect(page.getByLabel('Entity inspector')).toBeVisible()

    const fieldName = label === 'ERD Table' ? 'Table name' : label === 'API Endpoint' ? 'Path' : 'Title'
    const editable = page.getByLabel('Entity inspector').getByRole('textbox', { name: fieldName, exact: true })
    await editable.fill(label === 'API Endpoint' ? '/policies' : `Edited ${label}`)
    await editable.press('Tab')
    if (label === 'User Story') {
      await page.getByRole('button', { name: 'Add item' }).click()
      await page.getByRole('textbox', { name: 'Acceptance criteria item' }).fill('Verify rule delivery')
      await page.getByRole('textbox', { name: 'Acceptance criteria item' }).press('Tab')
      await page.getByRole('checkbox', { name: 'Complete Verify rule delivery' }).check()
    }
    if (label === 'ERD Table') await page.getByRole('button', { name: 'Add column' }).click()
    if (label === 'New template') {
      await page.getByRole('button', { name: 'Edit reusable template' }).click()
      await page.getByRole('textbox', { name: 'Template name' }).fill('Experiment')
      await page.getByRole('textbox', { name: 'Template name' }).press('Tab')
      await page.getByRole('button', { name: 'Add field' }).click()
      await page.getByRole('textbox', { name: 'New field', exact: true }).fill('Compare scenarios')
      await page.getByRole('textbox', { name: 'New field', exact: true }).press('Tab')
    }
  }

  const before = (await savedBoard(page)).board.entities.filter(entity => entity.kind === 'semantic')
  expect(before).toHaveLength(9)
  expect(before.find(entity => entity.semanticType === 'user-story')?.data.acceptanceCriteria).toEqual([
    { id: expect.any(String), content: 'Verify rule delivery', completed: true },
  ])
  expect(Object.values(before.find(entity => entity.semanticType === 'custom')?.data.values ?? {})).toEqual(['Compare scenarios'])
  await page.reload()
  expect((await savedBoard(page)).board.entities.filter(entity => entity.kind === 'semantic')).toEqual(before)

  await page.getByRole('button', { name: 'Choose shape kind' }).click()
  await page.getByRole('textbox', { name: 'Search objects' }).fill('Experiment')
  await page.getByRole('menuitem', { name: /Experiment · v/ }).click()
  await expect(page.getByRole('textbox', { name: 'New field', exact: true })).toBeVisible()
})

test('document opens for editing and ERD links stay on their column after rename, reorder and undo', async ({ page }) => {
  const family = JSON.parse(await readFile(new URL('../examples/semantic/family-device-management.json', import.meta.url), 'utf8'))
  const compiled = await compileExchange(family, { mode: 'replace' })
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues))
  const raw = JSON.stringify({ board: compiled.board, viewport: { x: -1370, y: 0, zoom: 1 } })
  await page.addInitScript(snapshot => localStorage.setItem('visual-workspace:poc:v1', snapshot), raw)
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  const policy = page.getByTestId('rf__node-policies')
  const fk = page.getByTestId('rf__edge-fk-policy-author').locator('.react-flow__edge-path')
  await expect(policy.getByText('updated_by', { exact: true })).toBeVisible()
  const beforePath = await fk.getAttribute('d')
  const nodeHeader = policy.getByText('device_policies', { exact: true })
  await nodeHeader.dblclick()
  await page.getByText('updated_by · uuid · FK').click()
  const columnName = page.getByRole('textbox', { name: 'Column name' })
  await columnName.fill('changed_by')
  await columnName.press('Tab')
  await policy.getByText('changed_by', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Move down' }).click()
  await expect(fk).not.toHaveAttribute('d', beforePath ?? '')
  await page.getByRole('button', { name: 'Delete column' }).click()
  await expect(page.getByRole('alert')).toContainText('Column change rejected')
  const after = (await savedBoard(page)).board.connections.find(edge => edge.id === 'fk-policy-author')
  expect(after?.sourceAnchor).toEqual({ mode: 'port', portId: 'updated_by' })
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(fk).toHaveAttribute('d', beforePath ?? '')

  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await policy.getByText('changed_by', { exact: true }).click()
  await page.getByTestId('rf__node-members').locator('[data-port-id="id"]').click()
  await page.getByLabel('Relationship kind').selectOption('foreign-key')
  const newLink = (await savedBoard(page)).board.connections.find(edge => edge.id !== 'fk-policy-author' && edge.source === 'policies')
  expect(newLink).toMatchObject({
    sourceAnchor: { mode: 'port', portId: 'updated_by' },
    targetAnchor: { mode: 'port', portId: 'id' },
    semantics: { databaseKind: 'foreign-key', cardinality: { source: 'zero-or-many', target: 'one' } },
  })
  await page.getByRole('button', { name: 'Select', exact: true }).click()


  await page.getByRole('button', { name: 'Fit board' }).click()
  const doc = page.getByTestId('rf__node-policy-doc')
  await doc.getByText('Policy delivery contract', { exact: true }).dblclick()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('A device may be offline when a policy changes.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Edit', exact: true }).click()
  await dialog.getByRole('textbox', { name: 'Markdown' }).fill('## Updated policy\n\nDocument text from the expanded editor.')
  await dialog.getByRole('textbox', { name: 'Markdown' }).press('Tab')
  await dialog.getByRole('button', { name: 'Preview' }).click()
  await expect(dialog.getByRole('heading', { name: 'Updated policy' })).toBeVisible()
})
