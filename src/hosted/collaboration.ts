import type { Point } from '../domain.ts'
import type { Role } from './api.ts'

export type Presence = { cursor: Point | null; selectedIds: string[]; editing: boolean }
export type Peer = Presence & { connectionId: string; userId: string; displayName: string }
type Access = { revision: string; role: Role; shared?: boolean; archived?: boolean }
type ServerEvent = { documentId?: string } & (
  | ({ type: 'subscribed'; connectionId: string } & Access)
  | { type: 'document.committed'; revision: string; actorId: string; mutationId: string; agentId?: string; agentName?: string; affectedIds?: string[] }
  | { type: 'presence.snapshot'; peers?: Peer[] }
  | { type: 'presence.updated'; peer: Peer }
  | { type: 'presence.removed'; connectionId: string }
  | { type: 'resync.required'; revision?: string }
  | { type: 'access.revoked'; code: string }
  | { type: 'pong' }
)

type Snapshot = {
  status: 'Connecting' | 'Live' | 'Reconnecting' | 'Access revoked'
  shared: boolean
  peers: Peer[]
  lastAgentName?: string
  agentActivity?: { agentName: string; targetIds: string[] }
}

export function createCollaboration(documentId: string, callbacks: {
  access: (access: Access) => void
  commit: (revision: string, actorId: string, mutationId: string, agentId?: string) => void
  resync: (revision?: string) => void
  revoked: (code: string) => void
}) {
  let current: Snapshot = { status: 'Connecting', shared: false, peers: [] }
  const listeners = new Set<() => void>()
  let socket: WebSocket | undefined
  let enabled = false
  let attempt = 0
  let agentTimer: ReturnType<typeof setTimeout> | undefined
  let lastMessage = 0
  let retry: ReturnType<typeof setTimeout> | undefined
  let presenceTimer: ReturnType<typeof setTimeout> | undefined
  let presence: Presence = { cursor: null, selectedIds: [], editing: false }

  function update(change: Partial<Snapshot>) {
    current = { ...current, ...change }
    listeners.forEach(listener => listener())
  }

  function send(type: string, fields?: { documentId?: string; presence?: Presence }) {
    if (socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < 8 * 1024) {
      socket.send(JSON.stringify({ version: 1, type, ...fields }))
    }
  }

  function sendPresence() {
    clearTimeout(presenceTimer)
    presenceTimer = undefined
    if (current.status === 'Live') send('presence.update', { presence })
  }

  function connect() {
    if (!enabled || socket) return
    const url = new URL('/api/v1/collaboration', location.href)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const connection = new WebSocket(url)
    socket = connection
    connection.onopen = () => {
      lastMessage = Date.now()
      send('subscribe', { documentId })
    }
    connection.onmessage = ({ data }) => {
      if (socket !== connection || typeof data !== 'string') return
      let message: ServerEvent & { version: number }
      try { message = JSON.parse(data) } catch { return }
      if (message?.version !== 1 || message.documentId && message.documentId !== documentId) return
      lastMessage = Date.now()
      switch (message.type) {
        case 'subscribed':
          attempt = 0
          update({ status: 'Live', shared: !!message.shared })
          callbacks.access(message)
          sendPresence()
          break
        case 'document.committed':
          if (message.agentName && message.affectedIds?.length) {
            clearTimeout(agentTimer)
            update({ lastAgentName: message.agentName, agentActivity: { agentName: message.agentName, targetIds: message.affectedIds } })
            agentTimer = setTimeout(() => update({ agentActivity: undefined }), 2800)
          } else {
            update({ lastAgentName: message.agentName })
          }
          callbacks.commit(message.revision, message.actorId, message.mutationId, message.agentId)
          break
        case 'presence.snapshot':
          update({ peers: message.peers ?? [] })
          break
        case 'presence.updated':
          update({ peers: [...current.peers.filter(peer => peer.connectionId !== message.peer.connectionId), message.peer] })
          break
        case 'presence.removed':
          update({ peers: current.peers.filter(peer => peer.connectionId !== message.connectionId) })
          break
        case 'resync.required':
          callbacks.resync(message.revision)
          break
        case 'access.revoked':
          revoke(message.code)
          break
      }
    }
    connection.onclose = () => {
      if (socket !== connection) return
      socket = undefined
      if (!enabled) return
      update({ status: 'Reconnecting', peers: [] })
      callbacks.resync()
      retry = setTimeout(connect, Math.min(15_000, 600 * 2 ** Math.min(attempt++, 5)))
    }
  }

  function revoke(code: string) {
    if (current.status === 'Access revoked') return
    enabled = false
    clearTimeout(retry)
    update({ status: 'Access revoked', peers: [] })
    socket?.close()
    callbacks.revoked(code)
  }

  return {
    getSnapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    revoke,
    stage(change: Partial<Presence>) {
      presence = { ...presence, ...change }
      if (current.status === 'Live' && presenceTimer === undefined) presenceTimer = setTimeout(sendPresence, 100)
    },
    start() {
      enabled = true
      const online = () => { clearTimeout(retry); connect() }
      const heartbeat = setInterval(() => {
        if (socket?.readyState !== WebSocket.OPEN) return
        if (Date.now() - lastMessage > 40_000) socket.close()
        else { send('ping'); sendPresence() }
      }, 10_000)
      window.addEventListener('online', online)
      connect()
      return () => {
        enabled = false
        clearTimeout(retry)
        clearTimeout(presenceTimer)
        clearTimeout(agentTimer)
        clearInterval(heartbeat)
        window.removeEventListener('online', online)
        send('unsubscribe')
        socket?.close()
        socket = undefined
      }
    },
  }
}
