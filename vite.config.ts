import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VISUAL_WORKSPACE_')
  return {
    server: {
      proxy: { '/api': env.VISUAL_WORKSPACE_PROXY_TARGET || 'http://127.0.0.1:8080' },
    },
  }
})
