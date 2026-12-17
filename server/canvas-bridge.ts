import crypto from 'node:crypto'
import http from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import {
  BRIDGE_PROTOCOL_VERSION,
  DEFAULT_BRIDGE_PORT,
  DEFAULT_BRIDGE_TIMEOUT_MS,
  HEAVY_BRIDGE_TIMEOUT_MS,
  clientToServerMessageSchema,
  isAllowedBridgeOrigin,
  type BridgeActionName,
  type BridgeError,
  type ServerToClientMessage,
} from '../src/integration/bridge-protocol.ts'
import { SessionManager, type ConnectedSession } from './session-manager.ts'

export interface CanvasBridgeOptions {
  host?: string
  port?: number
  token?: string
  serverVersion?: string
  requestTimeoutMs?: number
}

interface PendingRequest {
  sessionId: string
  action: BridgeActionName
  resolve: (value: unknown) => void
  reject: (error: BridgeRequestError) => void
  timer: ReturnType<typeof setTimeout>
}

export class BridgeRequestError extends Error {
  readonly code: string
  readonly issues?: unknown[]
  readonly currentRevision?: string
  readonly currentDocumentId?: string

  constructor(error: BridgeError) {
    super(error.message)
    this.name = 'BridgeRequestError'
    this.code = error.code
    this.issues = error.issues
    this.currentRevision = error.currentRevision
    this.currentDocumentId = error.currentDocumentId
  }
}

function timingSafeTokenMatch(expected: string, candidate: string): boolean {
  const expectedBuf = Buffer.from(expected, 'utf8')
  const candidateBuf = Buffer.from(candidate, 'utf8')
  if (expectedBuf.length !== candidateBuf.length) return false
  return crypto.timingSafeEqual(expectedBuf, candidateBuf)
}

export class CanvasBridge {
  readonly host: string
  readonly allowPrivateLan: boolean
  readonly token: string
  readonly serverVersion: string
  readonly sessions = new SessionManager()
  private readonly requestedPort: number
  private readonly defaultTimeoutMs: number
  private httpServer: http.Server | null = null
  private wss: WebSocketServer | null = null
  private actualPort: number | null = null
  private readonly pending = new Map<string, PendingRequest>()

  constructor(options: CanvasBridgeOptions = {}) {
    this.host = options.host?.trim() || '127.0.0.1'
    this.allowPrivateLan = this.host !== '127.0.0.1' && this.host !== 'localhost' && this.host !== '::1'
    this.requestedPort = options.port ?? DEFAULT_BRIDGE_PORT
    this.token = options.token ?? crypto.randomBytes(24).toString('hex')
    this.serverVersion = options.serverVersion ?? '0.1.0'
    this.defaultTimeoutMs = options.requestTimeoutMs ?? DEFAULT_BRIDGE_TIMEOUT_MS
  }

  get port(): number {
    return this.actualPort ?? this.requestedPort
  }

  get url(): string {
    return `ws://${this.host}:${this.port}`
  }

  async start(): Promise<{ port: number; token: string; url: string }> {
    if (this.httpServer) {
      return { port: this.port, token: this.token, url: this.url }
    }

    const server = http.createServer((_req, res) => {
      res.writeHead(426, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        service: 'visual-workspace-canvas-bridge',
        protocolVersion: BRIDGE_PROTOCOL_VERSION,
        message: 'Connect via WebSocket with a valid pairing token.',
      }))
    })

    const wss = new WebSocketServer({
      noServer: true,
      maxPayload: 8 * 1024 * 1024,
    })

    server.on('upgrade', (req, socket, head) => {
      const origin = req.headers.origin
      if (!isAllowedBridgeOrigin(origin, this.allowPrivateLan)) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
        socket.destroy()
        return
      }
      wss.handleUpgrade(req, socket, head, ws => {
        wss.emit('connection', ws, req)
      })
    })

    wss.on('connection', ws => {
      this.handleConnection(ws)
    })

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(this.requestedPort, this.host, () => {
        server.off('error', reject)
        resolve()
      })
    })

    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Failed to resolve localhost bridge port.')
    }

    this.httpServer = server
    this.wss = wss
    this.actualPort = address.port

    return { port: this.actualPort, token: this.token, url: this.url }
  }

  async stop(): Promise<void> {
    for (const [requestId, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(new BridgeRequestError({
        code: 'bridge_closed',
        message: 'Bridge server stopped before the canvas responded.',
      }))
      this.pending.delete(requestId)
    }
    this.sessions.clear()

    if (this.wss) {
      await new Promise<void>(resolve => this.wss!.close(() => resolve()))
      this.wss = null
    }
    if (this.httpServer) {
      await new Promise<void>(resolve => this.httpServer!.close(() => resolve()))
      this.httpServer = null
    }
    this.actualPort = null
  }

  private send(socket: WebSocket, message: ServerToClientMessage): void {
    if (socket.readyState !== socket.OPEN) return
    socket.send(JSON.stringify(message))
  }

  private handleConnection(ws: WebSocket): void {
    let authenticatedSessionId: string | null = null

    const authTimer = setTimeout(() => {
      if (!authenticatedSessionId) {
        this.send(ws, {
          type: 'error',
          code: 'auth_timeout',
          message: 'Client did not complete pairing handshake in time.',
        })
        ws.close(4002, 'Authentication timeout')
      }
    }, 5_000)

    ws.on('message', raw => {
      let parsedJson: unknown
      try {
        parsedJson = JSON.parse(raw.toString('utf8'))
      } catch {
        this.send(ws, {
          type: 'error',
          code: 'invalid_json',
          message: 'Malformed JSON payload.',
        })
        return
      }

      const parsed = clientToServerMessageSchema.safeParse(parsedJson)
      if (!parsed.success) {
        this.send(ws, {
          type: 'error',
          code: 'invalid_message',
          message: 'Message failed bridge protocol validation.',
        })
        return
      }

      const msg = parsed.data
      if (msg.type === 'hello') {
        clearTimeout(authTimer)
        if (!timingSafeTokenMatch(this.token, msg.token)) {
          this.send(ws, {
            type: 'error',
            code: 'unauthorized',
            message: 'Invalid pairing token.',
          })
          ws.close(4003, 'Unauthorized')
          return
        }
        authenticatedSessionId = msg.sessionId
        this.sessions.register(msg.sessionId, ws, msg.state)
        this.send(ws, {
          type: 'welcome',
          protocolVersion: BRIDGE_PROTOCOL_VERSION,
          sessionId: msg.sessionId,
          serverVersion: this.serverVersion,
        })
        return
      }

      if (!authenticatedSessionId) {
        this.send(ws, {
          type: 'error',
          code: 'unauthenticated',
          message: 'Send a valid hello handshake before other messages.',
        })
        ws.close(4003, 'Unauthenticated')
        return
      }

      if (msg.type === 'state_update') {
        this.sessions.updateState(authenticatedSessionId, msg.state)
        return
      }

      if (msg.type === 'response') {
        const pending = this.pending.get(msg.requestId)
        if (!pending) return
        clearTimeout(pending.timer)
        this.pending.delete(msg.requestId)
        if (msg.ok) {
          pending.resolve(msg.result)
        } else {
          pending.reject(new BridgeRequestError(msg.error))
        }
      }
    })

    ws.on('close', () => {
      clearTimeout(authTimer)
      if (!authenticatedSessionId) return
      const removed = this.sessions.remove(authenticatedSessionId, ws)
      if (!removed) return
      for (const [requestId, entry] of this.pending) {
        if (entry.sessionId === authenticatedSessionId) {
          clearTimeout(entry.timer)
          this.pending.delete(requestId)
          entry.reject(new BridgeRequestError({
            code: 'session_disconnected',
            message: 'Browser canvas session disconnected before responding.',
          }))
        }
      }
    })
  }

  getActiveSession(sessionId?: string): ConnectedSession {
    const session = sessionId ? this.sessions.getById(sessionId) : this.sessions.getActive()
    if (!session) {
      throw new BridgeRequestError({
        code: 'no_session',
        message: 'No Visual Workspace browser canvas is connected. Open Visual Workspace and pair it with the bridge token.',
      })
    }
    if (session.socket.readyState !== session.socket.OPEN) {
      this.sessions.remove(session.sessionId, session.socket)
      throw new BridgeRequestError({
        code: 'session_disconnected',
        message: 'The active browser canvas session is not open.',
      })
    }
    return session
  }

  async request<T = unknown>(
    action: BridgeActionName,
    params?: unknown,
    options?: { sessionId?: string; timeoutMs?: number },
  ): Promise<T> {
    const session = this.getActiveSession(options?.sessionId)
    const requestId = crypto.randomUUID()
    const timeoutMs = options?.timeoutMs ?? (
      action === 'import_diagram' || action === 'layout_canvas'
        ? Math.max(this.defaultTimeoutMs, HEAVY_BRIDGE_TIMEOUT_MS)
        : this.defaultTimeoutMs
    )

    const isMutating = action === 'import_diagram' || action === 'apply_canvas_patch' || action === 'layout_canvas'
    if (isMutating) {
      this.send(session.socket, { type: 'agent_status', busy: true, action })
    }

    try {
      const result = await new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(requestId)
          reject(new BridgeRequestError({
            code: 'timeout',
            message: `Canvas action "${action}" timed out after ${timeoutMs}ms.`,
          }))
        }, timeoutMs)

        this.pending.set(requestId, {
          sessionId: session.sessionId,
          action,
          resolve,
          reject,
          timer,
        })

        this.send(session.socket, {
          type: 'request',
          requestId,
          action,
          params,
        })
      })
      return result as T
    } finally {
      if (isMutating && session.socket.readyState === session.socket.OPEN) {
        this.send(session.socket, { type: 'agent_status', busy: false })
      }
    }
  }
}
