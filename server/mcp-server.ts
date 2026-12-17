import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { DEFAULT_BRIDGE_PORT } from '../src/integration/bridge-protocol.ts'
import { CanvasBridge } from './canvas-bridge.ts'
import { registerVisualWorkspaceTools } from './tools.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '..')
const BRIDGE_INFO_FILE = path.join(REPO_ROOT, '.visual-workspace-bridge.json')

async function main() {
  const envPort = process.env.VISUAL_WORKSPACE_BRIDGE_PORT
  const parsedPort = envPort !== undefined ? Number(envPort) : DEFAULT_BRIDGE_PORT
  const port = Number.isInteger(parsedPort) && parsedPort >= 0 && parsedPort <= 65535
    ? parsedPort
    : DEFAULT_BRIDGE_PORT
  const host = process.env.VISUAL_WORKSPACE_BRIDGE_HOST?.trim() || '127.0.0.1'
  const token = process.env.VISUAL_WORKSPACE_BRIDGE_TOKEN?.trim() || undefined

  const bridge = new CanvasBridge({ host, port, token, serverVersion: '0.1.0' })
  const started = await bridge.start()

  const bridgeInfo = {
    host,
    port: started.port,
    url: started.url,
    token: started.token,
    pid: process.pid,
    startedAt: new Date().toISOString(),
  }

  try {
    await fs.writeFile(BRIDGE_INFO_FILE, JSON.stringify(bridgeInfo, null, 2) + '\n', { mode: 0o600 })
  } catch (error) {
    console.error('[visual-workspace-mcp] Warning: could not write .visual-workspace-bridge.json:', error)
  }

  // Always log operational info to stderr; stdout is reserved strictly for MCP JSON-RPC.
  console.error(`[visual-workspace-mcp] Bridge listening on ${started.url}`)
  console.error(`[visual-workspace-mcp] Pairing token: ${started.token}`)
  console.error(
    `[visual-workspace-mcp] Quick pair URL: http://localhost:5173/?bridgeToken=${started.token}&bridgePort=${started.port}`,
  )

  const server = new McpServer({
    name: 'visual-workspace',
    version: '0.1.0',
  })

  registerVisualWorkspaceTools(server, bridge)

  const transport = new StdioServerTransport()
  await server.connect(transport)

  let shuttingDown = false
  const shutdown = async () => {
    if (shuttingDown) return
    shuttingDown = true
    try {
      await server.close()
    } catch {
      // ignore
    }
    await bridge.stop()
    try {
      await fs.unlink(BRIDGE_INFO_FILE)
    } catch {
      // ignore
    }
    process.exit(0)
  }

  process.on('SIGINT', () => { void shutdown() })
  process.on('SIGTERM', () => { void shutdown() })
}

void main().catch(error => {
  console.error('[visual-workspace-mcp] Fatal startup error:', error)
  process.exit(1)
})
