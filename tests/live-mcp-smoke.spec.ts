import { expect, test } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

function parseToolJson(result: Awaited<ReturnType<Client['callTool']>>): Record<string, unknown> {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content ?? []
  const text = content.find(c => c.type === 'text')?.text ?? '{}'
  return JSON.parse(text) as Record<string, unknown>
}

test('Phase 7.3-7.4 Live Canvas MCP end-to-end smoke test', async ({ page }) => {
  const bridgePort = 47891
  const bridgeToken = 'playwright-smoke-token-123456'

  const transport = new StdioClientTransport({
    command: 'node',
    args: ['--experimental-strip-types', 'server/mcp-server.ts'],
    env: {
      ...process.env,
      VISUAL_WORKSPACE_BRIDGE_PORT: String(bridgePort),
      VISUAL_WORKSPACE_BRIDGE_TOKEN: bridgeToken,
    },
  })
  const mcp = new Client({ name: 'vw-smoke-client', version: '0.1.0' })
  await mcp.connect(transport)

  try {
    // 1. Disconnected state & graceful failure
    const disconnectedState = parseToolJson(await mcp.callTool({ name: 'get_canvas_state', arguments: {} }))
    expect(disconnectedState.connected).toBe(false)

    const disconnectedCheck = await mcp.callTool({ name: 'check_canvas', arguments: {} })
    expect((disconnectedCheck as { isError?: boolean }).isError).toBe(true)
    const checkErr = parseToolJson(disconnectedCheck)
    expect((checkErr.error as { code?: string })?.code).toBe('no_session')

    // 2. Pair browser via quick-pair URL and verify token is stripped
    await page.goto(`/?bridgeToken=${bridgeToken}&bridgePort=${bridgePort}`)
    await expect(page.getByRole('button', { name: /AI Agent Bridge: Agent connected/i })).toBeVisible({ timeout: 10_000 })
    expect(page.url()).not.toContain('bridgeToken')

    // 3. Read connected canvas state
    const initialState = parseToolJson(await mcp.callTool({ name: 'get_canvas_state', arguments: {} }))
    expect(initialState.connected).toBe(true)
    expect(typeof initialState.documentId).toBe('string')
    expect(typeof initialState.editorRevision).toBe('string')

    // 4. Import a multi-node visual explanation with connections and visible body
    const importRes = parseToolJson(await mcp.callTool({
      name: 'import_diagram',
      arguments: {
        mode: 'replace',
        confirmReplace: true,
        expectedRevision: initialState.editorRevision,
        diagram: {
          format: 'visual-workspace',
          version: 3,
          title: 'MCP Live Explanation',
          direction: 'RIGHT',
          entities: [
            {
              id: 'mcp-client',
              kind: 'shape',
              shape: 'rounded-rectangle',
              text: 'AI Agent',
              body: 'Sends structured MCP tool calls over stdio.',
              sizing: { mode: 'auto', minWidth: 220, maxWidth: 300 },
              position: { x: 80, y: 120 },
            },
            {
              id: 'mcp-canvas',
              kind: 'mindmap',
              title: 'Live Canvas',
              body: 'Applies atomic transactions and persists to **IndexedDB**.',
              tone: 'green',
              sizing: { mode: 'auto', minWidth: 240, maxWidth: 340 },
              position: { x: 520, y: 120 },
            },
          ],
          relations: [
            {
              id: 'rel-live',
              source: 'mcp-client',
              target: 'mcp-canvas',
              title: 'Atomic patch',
              semantics: { type: 'request', direction: 'forward' },
              style: { endMarker: 'filled-arrow' },
            },
          ],
        },
      },
    }))
    expect(importRes.mode).toBe('replace')
    const revAfterImport = String(importRes.editorRevision)
    const fpAfterImport = String(importRes.contentFingerprint)
    const docIdAfterImport = String(importRes.documentId)

    // 5. Verify live render in browser without reload
    await expect(page.getByTestId('rf__node-mcp-client').getByText('AI Agent')).toBeVisible()
    await expect(page.getByText('Sends structured MCP tool calls over stdio.')).toBeVisible()
    await expect(page.getByTestId('rf__node-mcp-canvas').getByText('Live Canvas')).toBeVisible()

    // 6. Apply incremental patch to update node body
    const patchRes = parseToolJson(await mcp.callTool({
      name: 'apply_canvas_patch',
      arguments: {
        expectedRevision: revAfterImport,
        patch: {
          format: 'visual-workspace-patch',
          version: 2,
          documentId: docIdAfterImport,
          baseFingerprint: fpAfterImport,
          operations: [
            {
              op: 'entity.update',
              id: 'mcp-canvas',
              changes: {
                kind: 'mindmap',
                body: 'Updated live by incremental MCP patch.',
              },
            },
          ],
        },
      },
    }))
    expect(patchRes.editorRevision).not.toBe(revAfterImport)
    await expect(page.getByText('Updated live by incremental MCP patch.')).toBeVisible()

    // 7. Verify stale revision is rejected
    const staleCall = await mcp.callTool({
      name: 'apply_canvas_patch',
      arguments: {
        expectedRevision: revAfterImport,
        patch: {
          format: 'visual-workspace-patch',
          version: 2,
          documentId: docIdAfterImport,
          baseFingerprint: fpAfterImport,
          operations: [{ op: 'document.rename', title: 'Should Fail' }],
        },
      },
    })
    expect((staleCall as { isError?: boolean }).isError).toBe(true)
    const staleJson = parseToolJson(staleCall)
    expect((staleJson.error as { code?: string })?.code).toBe('revision_conflict')

    // 8. Verify Undo restores previous body, then Redo and reload to verify IndexedDB persistence
    await page.locator('section.canvas').click({ position: { x: 20, y: 20 } })
    await page.keyboard.press('Control+z')
    await expect(page.getByText('Applies atomic transactions and persists to')).toBeVisible()

    await page.keyboard.press('Control+Shift+z')
    await expect(page.getByText('Updated live by incremental MCP patch.')).toBeVisible()

    // Wait briefly for debounced IndexedDB save
    await expect(page.locator('.save[role="status"]')).toContainText('Saved locally', { timeout: 5_000 })
    await page.reload()
    await expect(page.getByText('Updated live by incremental MCP patch.')).toBeVisible({ timeout: 10_000 })

    const capabilities = parseToolJson(await mcp.callTool({ name: 'get_canvas_capabilities', arguments: { includeSchemas: true } }))
    expect(capabilities.semanticTypes).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'user-story', dataSchema: expect.any(Object) })]))
    const snapshot = parseToolJson(await mcp.callTool({ name: 'get_canvas_state', arguments: {} }))
    const created = parseToolJson(await mcp.callTool({
      name: 'apply_canvas_patch',
      arguments: {
        expectedRevision: snapshot.editorRevision,
        patch: {
          format: 'visual-workspace-patch', version: 2, documentId: snapshot.documentId,
          baseFingerprint: snapshot.contentFingerprint,
          operations: [{
            op: 'entity.create',
            entity: {
              id: 'mcp-story', kind: 'semantic', semanticType: 'user-story', schemaVersion: 1,
              position: { x: 80, y: 260 }, size: { width: 310, height: 140 },
              data: {
                title: 'View policy status', persona: 'caregiver', action: 'see delivery status', benefit: 'know the policy is active',
                acceptanceCriteria: [{ id: 'status-visible', content: 'Show the policy revision', completed: false }],
              },
            },
          }],
        },
      },
    }))
    expect(created.editorRevision).not.toBe(snapshot.editorRevision)
    await expect(page.getByTestId('rf__node-mcp-story').getByText('View policy status')).toBeVisible()
    const updated = parseToolJson(await mcp.callTool({
      name: 'apply_canvas_patch',
      arguments: {
        expectedRevision: created.editorRevision,
        patch: {
          format: 'visual-workspace-patch', version: 2, documentId: snapshot.documentId,
          baseFingerprint: created.contentFingerprint,
          operations: [{ op: 'entity.update', id: 'mcp-story', changes: {
            kind: 'semantic', data: { acceptanceCriteria: [{ id: 'status-visible', content: 'Show the policy revision', completed: true }] },
          } }],
        },
      },
    }))
    expect(updated.editorRevision).not.toBe(created.editorRevision)
    const read = parseToolJson(await mcp.callTool({ name: 'get_canvas_context', arguments: { scope: 'board' } }))
    expect(read.context).toMatchObject({ entities: expect.arrayContaining([expect.objectContaining({
      id: 'mcp-story', data: expect.objectContaining({
        acceptanceCriteria: [{ id: 'status-visible', content: 'Show the policy revision', completed: true }],
      }),
    })]) })

  } finally {
    await mcp.close()
  }
})
