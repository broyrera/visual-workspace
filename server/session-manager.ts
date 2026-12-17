import type WebSocket from 'ws'
import type { CanvasSessionSummary } from '../src/integration/bridge-protocol.ts'

export interface ConnectedSession {
  sessionId: string
  socket: WebSocket
  state: CanvasSessionSummary
  connectedAt: string
  lastSeenAt: string
}

export class SessionManager {
  private readonly sessions = new Map<string, ConnectedSession>()
  private activeSessionId: string | null = null

  register(sessionId: string, socket: WebSocket, state: CanvasSessionSummary): ConnectedSession {
    const now = new Date().toISOString()
    const existing = this.sessions.get(sessionId)
    if (existing && existing.socket !== socket) {
      try {
        existing.socket.close(4001, 'Replaced by a newer connection for this session')
      } catch {
        // ignore close errors
      }
    }
    const record: ConnectedSession = {
      sessionId,
      socket,
      state,
      connectedAt: existing?.connectedAt ?? now,
      lastSeenAt: now,
    }
    this.sessions.set(sessionId, record)
    this.activeSessionId = sessionId
    return record
  }

  updateState(sessionId: string, state: CanvasSessionSummary): void {
    const session = this.sessions.get(sessionId)
    if (!session) return
    session.state = state
    session.lastSeenAt = new Date().toISOString()
  }

  remove(sessionId: string, socket?: WebSocket): boolean {
    const session = this.sessions.get(sessionId)
    if (!session) return false
    if (socket && session.socket !== socket) return false
    this.sessions.delete(sessionId)
    if (this.activeSessionId === sessionId) {
      const remaining = [...this.sessions.keys()]
      this.activeSessionId = remaining.at(-1) ?? null
    }
    return true
  }

  select(sessionId: string): boolean {
    if (!this.sessions.has(sessionId)) return false
    this.activeSessionId = sessionId
    return true
  }

  getActive(): ConnectedSession | null {
    if (this.activeSessionId) {
      const active = this.sessions.get(this.activeSessionId)
      if (active) return active
    }
    const fallback = [...this.sessions.values()].at(-1) ?? null
    this.activeSessionId = fallback?.sessionId ?? null
    return fallback
  }

  getById(sessionId: string): ConnectedSession | null {
    return this.sessions.get(sessionId) ?? null
  }

  list(): Array<{
    sessionId: string
    active: boolean
    connectedAt: string
    lastSeenAt: string
    state: CanvasSessionSummary
  }> {
    const active = this.getActive()?.sessionId ?? null
    return [...this.sessions.values()].map(session => ({
      sessionId: session.sessionId,
      active: session.sessionId === active,
      connectedAt: session.connectedAt,
      lastSeenAt: session.lastSeenAt,
      state: session.state,
    }))
  }

  size(): number {
    return this.sessions.size
  }

  clear(): void {
    for (const session of this.sessions.values()) {
      try {
        session.socket.close(1001, 'Bridge server shutting down')
      } catch {
        // ignore close errors
      }
    }
    this.sessions.clear()
    this.activeSessionId = null
  }
}
