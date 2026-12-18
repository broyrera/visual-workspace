import { expect, test } from '@playwright/test'

test('defaults to light mode with zero glow and supports Light, Dark, and System switching', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  // Default is explicit light (not dark even when OS prefers dark)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect(page.getByRole('button', { name: 'Light theme' })).toHaveAttribute('aria-pressed', 'true')

  const lightCanvasBg = await page.locator('.react-flow').evaluate(el => getComputedStyle(el).backgroundColor)
  expect(lightCanvasBg).toBe('rgb(219, 226, 235)')

  // Theme switch stays visible inside viewport bounds at 1280x720
  await page.setViewportSize({ width: 1280, height: 720 })
  const switchBox = await page.getByRole('group', { name: 'Theme mode' }).boundingBox()
  expect(switchBox).not.toBeNull()
  expect(switchBox!.x + switchBox!.width).toBeLessThanOrEqual(1280)

  // Selected canvas objects remain crisp without box-shadow glow
  const card = page.locator('.card', { hasText: 'Visual workspace' })
  await card.click()
  const cardShadow = await card.evaluate(el => getComputedStyle(el).boxShadow)
  expect(cardShadow).toBe('none')
  await expect(card).toHaveAttribute('data-tone', 'blue')
  const cardBg = await card.evaluate(el => getComputedStyle(el).backgroundColor)
  expect(cardBg).toBe('rgb(200, 218, 245)')

  // Semantic cards also stay glow-free with crisp tinted headers and tinted base
  await page.getByRole('button', { name: 'Choose shape kind' }).click()
  await page.getByRole('menuitem', { name: 'Epic', exact: true }).click()
  const epicCard = page.locator('.semantic-card').first()
  await expect(epicCard).toBeVisible()
  const epicShadow = await epicCard.evaluate(el => getComputedStyle(el).boxShadow)
  expect(epicShadow).toBe('none')
  const epicBodyBg = await epicCard.evaluate(el => getComputedStyle(el).backgroundColor)
  expect(epicBodyBg).not.toBe('rgb(255, 255, 255)')
  const epicHeaderBg = await epicCard.locator('header').evaluate(el => getComputedStyle(el).backgroundColor)
  expect(epicHeaderBg).not.toBe('rgb(255, 255, 255)')
  expect(epicHeaderBg).not.toBe(epicBodyBg)

  // Switch to Dark mode and verify persistence across reload
  await page.getByRole('button', { name: 'Dark theme' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByRole('button', { name: 'Dark theme' })).toHaveAttribute('aria-pressed', 'true')
  const darkCanvasBg = await page.locator('.react-flow').evaluate(el => getComputedStyle(el).backgroundColor)
  expect(darkCanvasBg).toBe('rgb(15, 18, 23)')

  await page.reload()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

  // Switch to System mode and verify live media query reaction
  await page.getByRole('button', { name: 'System theme' }).click()
  await expect(page.getByRole('button', { name: 'System theme' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
})

test('export dialog defaults SVG/PNG theme to active theme and allows switching', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Import / Export' }).click()
  const select = page.getByLabel('Image export theme')
  await expect(select).toHaveValue('light')

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export SVG' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toMatch(/\.svg$/)
  const svgStream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of svgStream) chunks.push(Buffer.from(chunk))
  const svgText = Buffer.concat(chunks).toString('utf8')
  expect(svgText).toContain('fill="#dbe2eb"')

  await select.selectOption('dark')
  const darkDownloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export SVG' }).click()
  const darkDownload = await darkDownloadPromise
  const darkStream = await darkDownload.createReadStream()
  const darkChunks: Buffer[] = []
  for await (const chunk of darkStream) darkChunks.push(Buffer.from(chunk))
  const darkSvgText = Buffer.concat(darkChunks).toString('utf8')
  expect(darkSvgText).toContain('fill="#101216"')

  const pngDownloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export PNG' }).click()
  const pngDownload = await pngDownloadPromise
  expect(pngDownload.suggestedFilename()).toMatch(/\.png$/)
  const pngStream = await pngDownload.createReadStream()
  const pngChunks: Buffer[] = []
  for await (const chunk of pngStream) pngChunks.push(Buffer.from(chunk))
  const pngBytes = Buffer.concat(pngChunks)
  expect(pngBytes.subarray(0, 4).toString('hex')).toBe('89504e47')
})
