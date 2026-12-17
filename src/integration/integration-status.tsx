import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, Copy, Plug, PlugZap, Unplug } from 'lucide-react'
import type { BridgeClientSnapshot } from './bridge-client.ts'
import { DEFAULT_BRIDGE_PORT } from './bridge-protocol.ts'

const STATUS_LABELS: Record<BridgeClientSnapshot['status'], string> = {
  disconnected: 'Agent offline',
  connecting: 'Connecting…',
  connected: 'Agent connected',
  agent_editing: 'Agent editing…',
  error: 'Bridge error',
}

export function IntegrationStatus({
  snapshot,
  onConnect,
  onDisconnect,
}: {
  snapshot: BridgeClientSnapshot
  onConnect: (token: string, port: number) => void
  onDisconnect: () => void
}) {
  const [open, setOpen] = useState(false)
  const [tokenInput, setTokenInput] = useState(snapshot.token)
  const [portInput, setPortInput] = useState(String(snapshot.port || DEFAULT_BRIDGE_PORT))
  const [copied, setCopied] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (snapshot.token && !tokenInput) setTokenInput(snapshot.token)
  }, [snapshot.token, tokenInput])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const mcpConfigSnippet = JSON.stringify(
    {
      mcpServers: {
        'visual-workspace': {
          command: 'node',
          args: ['--experimental-strip-types', 'server/mcp-server.ts'],
          env: {
            VISUAL_WORKSPACE_BRIDGE_PORT: String(Number(portInput) || DEFAULT_BRIDGE_PORT),
          },
        },
      },
    },
    null,
    2,
  )

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    const parsedPort = Number(portInput)
    const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
      ? parsedPort
      : DEFAULT_BRIDGE_PORT
    onConnect(tokenInput, port)
  }

  async function handleCopyConfig() {
    try {
      await navigator.clipboard.writeText(mcpConfigSnippet)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // ignore clipboard failures
    }
  }

  const label = STATUS_LABELS[snapshot.status]
  const isConnected = snapshot.status === 'connected' || snapshot.status === 'agent_editing'

  return (
    <div className="bridge-status-wrap" ref={containerRef}>
      <button
        type="button"
        className={`topbar-btn bridge-pill bridge-pill--${snapshot.status}`}
        aria-expanded={open}
        aria-label={`AI Agent Bridge: ${label}`}
        title={snapshot.lastError ?? label}
        onClick={() => setOpen(v => !v)}
      >
        <span className="bridge-dot" aria-hidden="true" />
        {isConnected ? <PlugZap size={13} /> : <Plug size={13} />}
        <span>{label}</span>
      </button>

      {open && (
        <div className="bridge-popover" role="dialog" aria-label="AI Agent Bridge connection">
          <div className="bridge-popover-head">
            <strong>Live Canvas Bridge</strong>
            <span className={`bridge-badge bridge-badge--${snapshot.status}`}>{label}</span>
          </div>

          {snapshot.lastError && (
            <p className="bridge-error" role="alert">{snapshot.lastError}</p>
          )}

          <form className="bridge-form" onSubmit={handleSubmit}>
            <label className="bridge-field">
              <span>Pairing token</span>
              <input
                type="password"
                value={tokenInput}
                onChange={e => setTokenInput(e.target.value)}
                placeholder="Paste token from MCP server stderr"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <label className="bridge-field bridge-field--port">
              <span>Localhost port</span>
              <input
                type="number"
                min={1}
                max={65535}
                value={portInput}
                onChange={e => setPortInput(e.target.value)}
              />
            </label>
            <div className="bridge-actions">
              <button type="submit" className="topbar-btn bridge-connect-btn">
                {isConnected ? 'Reconnect' : 'Connect'}
              </button>
              {(isConnected || snapshot.status === 'connecting') && (
                <button
                  type="button"
                  className="topbar-btn"
                  onClick={onDisconnect}
                >
                  <Unplug size={12} /> Disconnect
                </button>
              )}
            </div>
          </form>

          <div className="bridge-snippet">
            <div className="bridge-snippet-head">
              <span>MCP client config</span>
              <button type="button" className="icon" aria-label="Copy MCP config" onClick={() => void handleCopyConfig()}>
                {copied ? <Check size={12} /> : <Copy size={12} />}
              </button>
            </div>
            <pre>{mcpConfigSnippet}</pre>
          </div>
        </div>
      )}
    </div>
  )
}
