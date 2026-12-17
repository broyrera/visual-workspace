import { readFile, writeFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { canvasRenderResponseSchema } from '../src/integration/bridge-protocol'

test('Live Canvas MCP renders Family Device Management as read-only PNG and shows an incremental edit', async ({ page }, testInfo) => {
  const port = 47892
  const token = 'visual-inspection-smoke-token'
  const client = new Client({ name: 'visual-inspection-smoke', version: '1.0.0' })
  await client.connect(new StdioClientTransport({
    command: 'node',
    args: ['--experimental-strip-types', 'server/mcp-server.ts'],
    env: { ...process.env, VISUAL_WORKSPACE_BRIDGE_PORT: String(port), VISUAL_WORKSPACE_BRIDGE_TOKEN: token },
  }))

  const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args })
  const blocks = (result: Awaited<ReturnType<typeof call>>) => result.content as Array<{
    type: string; text?: string; mimeType?: string; data?: string
  }>
  const json = (result: Awaited<ReturnType<typeof call>>) => JSON.parse(blocks(result).find(block => block.type === 'text')?.text ?? '{}')
  const render = async (args: Record<string, unknown>) => {
    const result = await call('get_canvas_render', args)
    expect(result.isError, JSON.stringify(json(result))).toBeFalsy()
    const image = blocks(result).find(block => block.type === 'image')
    expect(image?.mimeType).toBe('image/png')
    const parsed = canvasRenderResponseSchema.parse({ png: image?.data, metadata: json(result) })
    const bytes = Buffer.from(parsed.png, 'base64')
    expect(bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    expect(bytes.readUInt32BE(16)).toBe(parsed.metadata.width)
    expect(bytes.readUInt32BE(20)).toBe(parsed.metadata.height)
    return parsed
  }

  try {
    expect(json(await call('get_canvas_render')).error?.code).toBe('no_session')
    await page.goto(`/?bridgeToken=${token}&bridgePort=${port}`)
    await expect(page.getByRole('button', { name: /AI Agent Bridge: Agent connected/i })).toBeVisible()
    const capabilities = json(await call('get_canvas_capabilities'))
    expect(capabilities.visualInspection).toMatchObject({ mimeType: 'image/png', readOnly: true })

    const state = () => call('get_canvas_state').then(json)
    const fixture = JSON.parse(await readFile(new URL('../examples/semantic/family-device-management.json', import.meta.url), 'utf8'))
    const imported = await call('import_diagram', {
      diagram: fixture, mode: 'replace', confirmReplace: true, expectedRevision: (await state()).editorRevision,
    })
    expect(imported.isError, JSON.stringify(json(imported))).toBeFalsy()
    await expect(page.getByTestId('rf__node-remote-controls')).toBeVisible()
    const liveViewport = page.locator('section[aria-label="Visual board"] .react-flow__viewport')

    // Move the visible view to the Epic so the ERD must be rendered off-screen for board/scope captures.
    const zoomIn = page.getByRole('button', { name: 'Zoom in', exact: true })
    for (let i = 0; i < 3; i++) await zoomIn.click()
    const viewportBefore = await liveViewport.getAttribute('style')
    const initial = await state()
    const before = await render({ scope: 'board', maxWidth: 1600, maxHeight: 900 })
    await writeFile(testInfo.outputPath('family-before.png'), Buffer.from(before.png, 'base64'))
    expect(before.metadata).toMatchObject({ documentId: initial.documentId, editorRevision: initial.editorRevision, partial: false, downscaled: true })

    const viewportCapture = await render({ scope: 'viewport', maxWidth: 600 })
    expect(viewportCapture.metadata.width).toBeLessThanOrEqual(600)
    const region = await render({ scope: 'region', region: { x: 2060, y: 5, width: 400, height: 600 }, background: false })
    expect(region.metadata).toMatchObject({ width: 400, height: 600, partial: true })
    await writeFile(testInfo.outputPath('family-erd.png'), Buffer.from(region.png, 'base64'))
    const selection = await render({ scope: 'selection', entityIds: ['policies', 'members'], maxWidth: 550 })
    expect(selection.metadata).toMatchObject({ scope: 'selection', partial: true })
    expect(json(await call('get_canvas_render', { scope: 'unknown' })).error?.code).toBe('unsupported_scope')
    expect(json(await call('get_canvas_render', { scope: 'region' })).error?.code).toBe('invalid_render_request')
    expect(await state()).toEqual(initial)
    await expect(liveViewport).toHaveAttribute('style', viewportBefore ?? '')

    const patch = await call('apply_canvas_patch', {
      expectedRevision: initial.editorRevision,
      patch: {
        format: 'visual-workspace-patch', version: 2, documentId: initial.documentId, baseFingerprint: initial.contentFingerprint,
        operations: [{
          op: 'entity.update', id: 'remote-controls', changes: {
            kind: 'semantic', color: '#f2b142', data: { title: 'Family Device Controls' },
          },
        }],
      },
    })
    expect(patch.isError, JSON.stringify(json(patch))).toBeFalsy()
    const afterPatch = await state()
    expect(afterPatch.editorRevision).not.toBe(initial.editorRevision)
    const after = await render({ scope: 'board', maxWidth: 1600, maxHeight: 900 })
    expect(after.metadata.editorRevision).toBe(afterPatch.editorRevision)
    await writeFile(testInfo.outputPath('family-after.png'), Buffer.from(after.png, 'base64'))

    // Compare decoded pixels and verify the new accent color is present in the rendered Epic.
    const pixelChange = await page.evaluate(async ({ oldPng, newPng }) => {
      async function decode(png: string) {
        const blob = await (await fetch(`data:image/png;base64,${png}`)).blob()
        const bitmap = await createImageBitmap(blob)
        const canvas = document.createElement('canvas')
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        const context = canvas.getContext('2d')!
        context.drawImage(bitmap, 0, 0)
        bitmap.close()
        return context.getImageData(0, 0, canvas.width, canvas.height).data
      }
      const [before, after] = await Promise.all([decode(oldPng), decode(newPng)])
      let changed = 0
      let accent = 0
      for (let i = 0; i < after.length; i += 4) {
        if (before[i] !== after[i] || before[i + 1] !== after[i + 1] || before[i + 2] !== after[i + 2]) {
          changed++
          const [red, green, blue] = after.subarray(i, i + 3)
          if (red > 80 && red - green > 10 && green - blue > 18) accent++
        }
      }
      return { changed, accent }
    }, { oldPng: before.png, newPng: after.png })
    expect(pixelChange.changed).toBeGreaterThan(40)
    expect(pixelChange.accent).toBeGreaterThan(5)
    expect(await state()).toEqual(afterPatch)
    await expect(liveViewport).toHaveAttribute('style', viewportBefore ?? '')
  } finally {
    await client.close()
  }
})
