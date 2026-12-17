import {
  BRIDGE_PROTOCOL_VERSION,
  DEFAULT_BRIDGE_PORT,
  serverToClientMessageSchema,
  type BridgeActionName,
  type BridgeConnectionStatus,
  type ClientToServerMessage,
} from './bridge-protocol.ts'
import type { CanvasActionAdapter, EditorStore } from './canvas-actions.ts'

export interface BridgeClientSnapshot {
  status: BridgeConnectionStatus
  port: number
  token: string
  sessionId: string
  activeAction: BridgeActionName | null
  lastError: string | null
  serverVersion: string | null
}

const STORAGE_TOKEN_KEY = 'vw:bridge:token'
const STORAGE_PORT_KEY = 'vw:bridge:port'

export function loadSavedBridgeConfig(): { token: string; port: number; autoConnect: boolean } {
  if (typeof window === 'undefined') {
    return { token: '', port: DEFAULT_BRIDGE_PORT, autoConnect: false }
  }
  const params = new URLSearchParams(window.location.search)
  const urlToken = params.get('bridgeToken')?.trim() ?? ''
  const urlPortRaw = params.get('bridgePort')
  const urlPort = urlPortRaw ? Number(urlPortRaw) : NaN

  if (urlToken) {
    try {
      window.localStorage.setItem(STORAGE_TOKEN_KEY, urlToken)
      if (Number.isInteger(urlPort) && urlPort > 0 && urlPort <= 65535) {
        window.localStorage.setItem(STORAGE_PORT_KEY, String(urlPort))
      }
      params.delete('bridgeToken')
      params.delete('bridgePort')
      const nextSearch = params.toString()
      const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
      window.history.replaceState(null, '', cleanUrl)
    } catch {
      // ignore storage/history errors
    }
    return {
      token: urlToken,
      port: Number.isInteger(urlPort) && urlPort > 0 && urlPort <= 65535 ? urlPort : DEFAULT_BRIDGE_PORT,
      autoConnect: true,
    }
  }

  let savedToken = ''
  let savedPort = DEFAULT_BRIDGE_PORT
  try {
    savedToken = window.localStorage.getItem(STORAGE_TOKEN_KEY) ?? ''
    const rawPort = Number(window.localStorage.getItem(STORAGE_PORT_KEY))
    if (Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535) savedPort = rawPort
  } catch {
    // ignore storage errors
  }

  return { token: savedToken, port: savedPort, autoConnect: Boolean(savedToken) }
}

export function saveBridgeConfig(token: string, port: number): void {
  if (typeof window === 'undefined') return
  try {
    if (token) window.localStorage.setItem(STORAGE_TOKEN_KEY, token)
    else window.localStorage.removeItem(STORAGE_TOKEN_KEY)
    window.localStorage.setItem(STORAGE_PORT_KEY, String(port))
  } catch {
    // ignore storage errors
  }
}

export class CanvasBridgeClient {
  private readonly adapter: CanvasActionAdapter
  private readonly editor: EditorStore
  private readonly listeners = new Set<(snapshot: BridgeClientSnapshot) => void>()
  private readonly sessionId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `session-${Date.now()}`
  private ws: WebSocket | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectAttempt = 0
  private shouldReconnect = false
  private unsubscribeStore: (() => void) | null = null
  private lastPushedKey = ''

  private state: BridgeClientSnapshot

  constructor(adapter: CanvasActionAdapter, editor: EditorStore, initial?: { token?: string; port?: number }) {
    this.adapter = adapter
    this.editor = editor
    this.state = {
      status: 'disconnected',
      port: initial?.port ?? DEFAULT_BRIDGE_PORT,
      token: initial?.token ?? '',
      sessionId: this.sessionId,
      activeAction: null,
      lastError: null,
      serverVersion: null,
    }
  }

  getSnapshot(): BridgeClientSnapshot {
    return this.state
  }

  subscribe(listener: (snapshot: BridgeClientSnapshot) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private setState(patch: Partial<BridgeClientSnapshot>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener(this.state)
  }

  connect(token: string, port: number = this.state.port): void {
    const trimmed = token.trim()
    if (!trimmed) {
      this.setState({ status: 'error', lastError: 'Enter a pairing token to connect.' })
      return
    }
    this.clearReconnect()
    this.closeSocket()
    this.shouldReconnect = true
    this.reconnectAttempt = 0
    saveBridgeConfig(trimmed, port)
    this.setState({ token: trimmed, port, status: 'connecting', lastError: null, activeAction: null })
    this.openSocket()
  }

  disconnect(): void {
    this.shouldReconnect = false
    this.clearReconnect()
    this.closeSocket()
    this.setState({ status: 'disconnected', activeAction: null, lastError: null, serverVersion: null })
  }

  dispose(): void {
    this.disconnect()
    this.unsubscribeStore?.()
    this.unsubscribeStore = null
    this.listeners.clear()
  }

  private clearReconnect(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private closeSocket(): void {
    if (this.ws) {
      const ws = this.ws
      this.ws = null
      ws.onopen = null
      ws.onmessage = null
      ws.onerror = null
      ws.onclose = null
      try {
        ws.close(1000, 'Client disconnected')
      } catch {
        // ignore
      }
    }
  }

  private send(message: ClientToServerMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return
    this.ws.send(JSON.stringify(message))
  }

  private ensureStoreSubscription(): void {
    if (this.unsubscribeStore) return
    this.unsubscribeStore = this.editor.subscribe(() => {
      if (this.state.status !== 'connected' && this.state.status !== 'agent_editing') return
      const summary = this.adapter.getSessionSummary()
      const key = `${summary.documentId}:${summary.editorRevision}:${summary.selectedIds.join(',')}:${summary.activeInteraction ?? ''}`
      if (key === this.lastPushedKey) return
      this.lastPushedKey = key
      this.send({ type: 'state_update', state: summary })
    })
  }

  private openSocket(): void {
    if (typeof WebSocket === 'undefined') {
      this.setState({ status: 'error', lastError: 'WebSocket is not available in this environment.' })
      return
    }

    const host = typeof window !== 'undefined' && window.location.hostname &&
      window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1'
      ? window.location.hostname
      : '127.0.0.1'
    const url = `ws://${host}:${this.state.port}`
    let ws: WebSocket
    try {
      ws = new WebSocket(url)
    } catch (error) {
      this.setState({
        status: 'error',
        lastError: error instanceof Error ? error.message : 'Could not open WebSocket connection.',
      })
      this.scheduleReconnect()
      return
    }

    this.ws = ws

    ws.onopen = () => {
      const summary = this.adapter.getSessionSummary()
      this.lastPushedKey = `${summary.documentId}:${summary.editorRevision}:${summary.selectedIds.join(',')}:${summary.activeInteraction ?? ''}`
      this.send({
        type: 'hello',
        protocolVersion: BRIDGE_PROTOCOL_VERSION,
        token: this.state.token,
        sessionId: this.sessionId,
        state: summary,
      })
    }

    ws.onmessage = event => {
      let json: unknown
      try {
        json = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data))
      } catch {
        return
      }
      const parsed = serverToClientMessageSchema.safeParse(json)
      if (!parsed.success) return
      const msg = parsed.data

      if (msg.type === 'welcome') {
        this.reconnectAttempt = 0
        this.ensureStoreSubscription()
        this.setState({
          status: 'connected',
          lastError: null,
          serverVersion: msg.serverVersion,
        })
        return
      }

      if (msg.type === 'error') {
        if (msg.code === 'unauthorized' || msg.code === 'unauthenticated') {
          this.shouldReconnect = false
        }
        this.setState({ status: 'error', lastError: msg.message, activeAction: null })
        return
      }

      if (msg.type === 'agent_status') {
        if (this.state.status === 'connected' || this.state.status === 'agent_editing') {
          this.setState({
            status: msg.busy ? 'agent_editing' : 'connected',
            activeAction: msg.busy ? (msg.action ?? null) : null,
          })
        }
        return
      }

      if (msg.type === 'request') {
        void this.handleRequest(msg.requestId, msg.action, msg.params)
      }
    }

    ws.onerror = () => {
      // Close handler will manage state transition & reconnect
    }

    ws.onclose = event => {
      if (this.ws === ws) this.ws = null
      if (!this.shouldReconnect) {
        if (this.state.status !== 'error') {
          this.setState({ status: 'disconnected', activeAction: null })
        }
        return
      }
      if (event.code === 4003) {
        this.shouldReconnect = false
        this.setState({
          status: 'error',
          lastError: 'Invalid pairing token. Check the token from the MCP server.',
          activeAction: null,
        })
        return
      }
      this.setState({
        status: 'connecting',
        activeAction: null,
        lastError: `Bridge offline (port ${this.state.port}). Retrying…`,
      })
      this.scheduleReconnect()
    }
  }

  private async handleRequest(requestId: string, action: BridgeActionName, params: unknown): Promise<void> {
    try {
      const outcome = await this.adapter.execute(action, params)
      if (outcome.ok) {
        this.send({ type: 'response', requestId, ok: true, result: outcome.result })
      } else {
        this.send({ type: 'response', requestId, ok: false, error: outcome.error })
      }
    } catch (error) {
      this.send({
        type: 'response',
        requestId,
        ok: false,
        error: {
          code: 'internal_error',
          message: error instanceof Error ? error.message : 'Unexpected canvas action error.',
        },
      })
    }
  }

  private scheduleReconnect(): void {
    if (!this.shouldReconnect) return
    this.clearReconnect()
    const delay = Math.min(5000, 600 * Math.pow(1.6, this.reconnectAttempt))
    this.reconnectAttempt++
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (!this.shouldReconnect) return
      this.openSocket()
    }, delay)
  }
}
