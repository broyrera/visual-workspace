import { defineConfig } from '@playwright/test'

const firefox = process.env.PLAYWRIGHT_BROWSER === 'firefox'
const hostedUrl = process.env.PLAYWRIGHT_HOSTED_URL
if (!hostedUrl) throw new Error('Set PLAYWRIGHT_HOSTED_URL to a running Visual Workspace API and PostgreSQL stack.')

export default defineConfig({
  testDir: './tests',
  testMatch: ['hosted.spec.ts', 'hosted-canvas.spec.ts', 'collaboration.spec.ts', 'remote-mcp.spec.ts'],
  use: {
    baseURL: hostedUrl,
    viewport: { width: 1440, height: 900 },
    browserName: firefox ? 'firefox' : 'chromium',
    launchOptions: { executablePath: firefox
      ? process.env.PLAYWRIGHT_FIREFOX_EXECUTABLE
      : process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE },
  },
})
