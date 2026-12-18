import { expect, test } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { resolve } from 'node:path'

const origin = process.env.PLAYWRIGHT_HOSTED_URL

test('the hosted agent credential works over the stdio relay and broadcasts edits to the browser', async ({ page }) => {
  test.skip(!origin, 'Set PLAYWRIGHT_HOSTED_URL to the running hosted application.')
  await page.goto(origin + '/hosted')
  await page.getByRole('button', { name: 'Create an account' }).click()
  await page.getByLabel('Display name').fill('Agent acceptance tester')
  await page.getByLabel('Email').fill(`agent-${crypto.randomUUID()}@example.test`)
  await page.getByLabel('Password', { exact: true }).fill('workspace-agent-test-password')
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Personal' })).toBeVisible()
  await page.getByRole('button', { name: 'New document' }).click()
  await page.getByLabel('Document title').fill('Agent target')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Live', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'AI Integrations' }).click()
  await page.getByLabel('Credential name').fill('Acceptance agent')
  await expect(page.getByRole('combobox', { name: 'Scope', exact: true })).toHaveValue('document')
  await page.getByLabel('Permission').selectOption('write')
  await page.getByRole('button', { name: 'Create agent credential' }).click()
  const token = await page.getByRole('textbox', { name: 'Agent token', exact: true }).inputValue()
  expect(token.startsWith('vw_agent_')).toBe(true)
  await page.getByText('Codex connection', { exact: true }).click()
  await expect(page.getByLabel('Codex configuration')).toHaveValue(/bearer_token_env_var = "VISUAL_WORKSPACE_AGENT_TOKEN"/)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('heading', { name: 'AI Integrations' })).toHaveCount(0)

  const relay = new Client({ name: 'browser-agent-harness', version: '1' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--experimental-strip-types', resolve('server/remote-mcp-stdio.ts')],
    env: { VISUAL_WORKSPACE_MCP_URL: origin + '/mcp', VISUAL_WORKSPACE_AGENT_TOKEN: token },
  })
  try {
    await relay.connect(transport)
    const { tools } = await relay.listTools()
    expect(tools.some(tool => tool.name === 'apply_canvas_patch')).toBe(true)
    const documentId = new URL(page.url()).pathname.split('/').pop()!
    const read = await relay.callTool({ name: 'get_document', arguments: { documentId } })
    expect(read.isError ?? false).toBe(false)
    const state = read.structuredContent as { revision: string; fingerprint: string }
    const args = {
      documentId, expectedRevision: state.revision, clientMutationId: crypto.randomUUID(),
      patch: {
        format: 'visual-workspace-patch', version: 2, documentId, baseFingerprint: state.fingerprint,
        operations: [{ op: 'node.create', id: 'agent-created-node', title: 'Persisted by hosted agent', position: { x: 180, y: 240 } }],
      },
    }
    const preview = await relay.callTool({ name: 'preview_canvas_patch', arguments: args })
    expect(preview.isError ?? false).toBe(false)
    await expect(page.getByText('Persisted by hosted agent', { exact: true })).toHaveCount(0)
    const applied = await relay.callTool({ name: 'apply_canvas_patch', arguments: args })
    expect(applied.isError ?? false).toBe(false)
    const result = applied.structuredContent as { createdIds?: string[] } | undefined
    expect(result?.createdIds).toEqual(['agent-created-node'])
    await expect(page.getByText('Persisted by hosted agent', { exact: true })).toBeVisible()
    await expect(page.getByTitle('Last edit by AI agent Acceptance agent')).toBeVisible()
    const rendered = await relay.callTool({ name: 'get_canvas_render', arguments: { documentId, scope: 'board', maxWidth: 640 } })
    expect(rendered.isError ?? false).toBe(false)
    const content = rendered.content as { type: string; mimeType?: string; data?: string }[]
    expect(content.some(item => item.type === 'image' && item.mimeType === 'image/png' && (item.data?.length ?? 0) > 100)).toBe(true)
    await page.reload()
    await expect(page.getByText('Persisted by hosted agent', { exact: true })).toBeVisible()
  } finally {
    await relay.close()
  }

  await page.getByRole('button', { name: 'AI Integrations' }).click()
  await expect(page.getByRole('textbox', { name: 'Agent token', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Revoke Acceptance agent' }).click()
  await expect(page.getByRole('dialog').getByRole('status')).toContainText('Revoked')
})
