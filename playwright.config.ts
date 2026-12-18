import { defineConfig } from '@playwright/test'

const firefox = process.env.PLAYWRIGHT_BROWSER === 'firefox'

export default defineConfig({
  testDir: './tests',
  use: {
    baseURL: 'http://localhost:4173',
    viewport: { width: 1440, height: 900 },
    browserName: firefox ? 'firefox' : 'chromium',
    launchOptions: { executablePath: firefox
      ? process.env.PLAYWRIGHT_FIREFOX_EXECUTABLE
      : process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE },
  },
  webServer: { command: process.env.PLAYWRIGHT_PROD === '1'
    ? 'npm exec -- vite preview --port 4173 --strictPort'
    : 'npm run dev -- --port 4173 --strictPort', url: 'http://localhost:4173' },
})
