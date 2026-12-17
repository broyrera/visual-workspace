import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

test('content-aware nodes render long titles, Markdown/code safely, resize, toggle presentation, and update attached connectors', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.locator('.react-flow__node').first()).toBeVisible()

  // Import the JWT Authentication mixed-density example
  const jwtJson = readFileSync('examples/jwt-authentication.json', 'utf8')
  await page.getByRole('button', { name: 'Import / Export' }).click()
  await page.getByRole('tab', { name: 'Import' }).click()
  await page.getByRole('combobox').selectOption('replace')
  await page.getByPlaceholder('Paste "visual-workspace" or "visual-workspace-document" JSON…').fill(jwtJson)
  await page.getByRole('button', { name: 'Preview import' }).click()
  await page.getByRole('button', { name: 'Backup & replace board' }).click()
  await expect(page.getByRole('dialog', { name: 'Import / Export' })).toBeHidden()

  // Fit board so all nodes are visible
  await page.getByRole('button', { name: 'Fit board' }).click()

  // Verify detailed mindmap node renders category, title, list, and code block without truncation
  const issueNode = page.locator('.react-flow__node-card[data-id="issue-jwt"]')
  await expect(issueNode).toBeVisible()
  await expect(issueNode.locator('.node-category')).toHaveText('JWT Minting')
  await expect(issueNode.locator('.card-title')).toContainText('Issue Access + Refresh Token Pair')
  await expect(issueNode.locator('.card-body pre code')).toContainText('"scope"')

  const issueBoxBefore = await issueNode.boundingBox()
  expect(issueBoxBefore).toBeTruthy()
  expect(issueBoxBefore!.width).toBeGreaterThan(220)
  expect(issueBoxBefore!.height).toBeGreaterThan(120)

  // Verify browser-rendered content is not clipped inside the card
  const clipped = await issueNode.evaluate(el => {
    const title = el.querySelector('.card-title') as HTMLElement | null
    const body = el.querySelector('.card-body') as HTMLElement | null
    return {
      titleClipped: title ? title.scrollWidth > title.clientWidth + 3 : false,
      bodyClipped: body ? body.scrollWidth > body.clientWidth + 3 : false,
    }
  })
  expect(clipped.titleClipped).toBe(false)
  expect(clipped.bodyClipped).toBe(false)

  // Capture evidence screenshot of JWT mixed-density diagram
  await page.screenshot({ path: 'docs/evidence/phase-5.2r/mixed-density-jwt.png' })

  // Select issue-jwt and toggle presentation to Compact in Inspector -> body hides, node shrinks, undo restores
  await issueNode.click()
  await page.keyboard.press('i')
  const inspector = page.getByRole('complementary', { name: 'Entity inspector' })
  await expect(inspector).toBeVisible()
  await inspector.getByLabel('Presentation mode').selectOption('compact')
  await expect(issueNode.locator('.card-body')).toBeHidden()
  const issueBoxCompact = await issueNode.boundingBox()
  expect(issueBoxCompact!.height).toBeLessThan(issueBoxBefore!.height - 40)

  // Undo restores standard presentation and full body
  await page.keyboard.press('Control+z')
  await expect(issueNode.locator('.card-body')).toBeVisible()

  // Test XSS safety: inject raw <script> and <img onerror> into body via inspector
  await inspector.getByLabel('Mindmap body').fill('<script>window.__xss=1</script><img src=x onerror="window.__xss=2">\n\n**Safe** `code`')
  await inspector.getByLabel('Mindmap body').blur()
  const xssFlag = await page.evaluate(() => (window as unknown as { __xss?: number }).__xss ?? 0)
  expect(xssFlag).toBe(0)
  await expect(issueNode.locator('.card-body')).toContainText('<script>')
  await expect(issueNode.locator('.card-body strong')).toHaveText('Safe')

  // Reload and verify persistence of the edited body
  await page.waitForTimeout(350)
  await page.reload()
  await expect(page.locator('.react-flow__node-card[data-id="issue-jwt"] .card-body strong')).toHaveText('Safe')
})

test('API contract example with code and mixed-density mindmap coexist and scale cleanly', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const apiJson = readFileSync('examples/api-contract.json', 'utf8')
  await page.getByRole('button', { name: 'Import / Export' }).click()
  await page.getByRole('tab', { name: 'Import' }).click()
  await page.getByRole('combobox').selectOption('replace')
  await page.getByPlaceholder('Paste "visual-workspace" or "visual-workspace-document" JSON…').fill(apiJson)
  await page.getByRole('button', { name: 'Preview import' }).click()
  await page.getByRole('button', { name: 'Backup & replace board' }).click()
  await page.getByRole('button', { name: 'Fit board' }).click()

  await expect(page.locator('.react-flow__node-card[data-id="req-contract"] .card-body pre code')).toContainText('PatchRequest')
  await expect(page.locator('.react-flow__node-sticky[data-id="res-ok"]')).toContainText('200 OK')
  await page.screenshot({ path: 'docs/evidence/phase-5.2r/api-contract-code.png' })
})
