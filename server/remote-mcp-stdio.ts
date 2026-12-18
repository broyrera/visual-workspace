import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, CallToolResultSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'

function configuration() {
  const value = process.env.VISUAL_WORKSPACE_MCP_URL
  const token = process.env.VISUAL_WORKSPACE_AGENT_TOKEN
  if (!value || !/^vw_agent_[A-Za-z0-9_-]{43}$/.test(token ?? '')) {
    throw new Error('Set VISUAL_WORKSPACE_MCP_URL and VISUAL_WORKSPACE_AGENT_TOKEN.')
  }
  let url: URL
  try { url = new URL(value) }
  catch { throw new Error('Set VISUAL_WORKSPACE_MCP_URL to the hosted MCP URL.') }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
      url.username || url.password || url.hash || url.search) {
    throw new Error('Use an HTTPS MCP URL, or HTTP on loopback for development.')
  }
  return { url, token: token! }
}

async function run() {
  const { url, token } = configuration()
  const remote = new Client({ name: 'visual-workspace-stdio-adapter', version: '0.7.6' })
  const local = new Server({ name: 'visual-workspace-hosted', version: '0.7.6' }, { capabilities: { tools: {} } })
  try {
    await remote.connect(new StreamableHTTPClientTransport(url, {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
      // Reject redirects on every verb before the client can forward credentials.
      fetch: (input, init) => fetch(input, { ...init, redirect: 'error' }),
    }))
  } catch {
    throw new Error('Could not connect to hosted MCP. Check the URL, token, and workspace access.')
  }

  local.setRequestHandler(ListToolsRequestSchema, async (request, extra) => {
    try { return await remote.listTools(request.params, { signal: extra.signal }) }
    catch { throw new Error('Could not list hosted MCP tools.') }
  })
  local.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    try { return await remote.callTool(request.params, CallToolResultSchema, { signal: extra.signal }) }
    catch { throw new Error('Hosted MCP request failed. Check connectivity and credential status.') }
  })
  local.onclose = () => { void remote.close().catch(() => undefined) }
  const close = () => { void local.close().catch(() => undefined) }
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
  await local.connect(new StdioServerTransport())
}

run().catch(error => {
  console.error(error instanceof Error ? error.message : 'Hosted MCP adapter failed to start.')
  process.exitCode = 1
})
