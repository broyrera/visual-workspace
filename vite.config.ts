import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VISUAL_WORKSPACE_')
  return {
    server: {
      proxy: {
        '/api': { target: env.VISUAL_WORKSPACE_PROXY_TARGET || 'http://127.0.0.1:8080', ws: true },
        '^/mcp$': env.VISUAL_WORKSPACE_PROXY_TARGET || 'http://127.0.0.1:8080',
      },
    },
  }
})
