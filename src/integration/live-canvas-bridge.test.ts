import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import WebSocket from 'ws'
import { createMetadata, type Board, type DocumentSnapshot } from '../domain.ts'
import { randomUuidV4, sha256Hex, sha256SyncHex } from '../crypto-compat.ts'
import { createEditor } from '../editor-state.ts'
import { CanvasBridge, BridgeRequestError } from '../../server/canvas-bridge.ts'
import {
  BRIDGE_PROTOCOL_VERSION,
  isAllowedBridgeOrigin,
  isAllowedLocalOrigin,
  type ServerToClientMessage,
} from './bridge-protocol.ts'
import { CanvasActionAdapter } from './canvas-actions.ts'

function emptyBoard(): Board {
  return { version: 4, entities: [], connections: [], collapsed: [], openNotes: [] }
}

const deterministicLayout = {
  async compute() {
    return { positions: new Map(), warnings: [], fallbackUsed: false }
  },
}

test('sha256SyncHex matches Web Crypto SHA-256 and randomUuidV4 produces valid v4 UUIDs', async () => {
  for (const sample of ['', 'abc', 'visual-workspace-lan-test-🔥', 'x'.repeat(200)]) {
    const bytes = new TextEncoder().encode(sample)
    const nativeHex = await sha256Hex(bytes)
    assert.equal(sha256SyncHex(bytes), nativeHex)
  }
  const uuid = randomUuidV4()
  assert.match(uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

test('isAllowedLocalOrigin allows localhost origins and rejects external hosts', () => {
  assert.equal(isAllowedLocalOrigin(undefined), true)
  assert.equal(isAllowedLocalOrigin('http://localhost:5173'), true)
  assert.equal(isAllowedLocalOrigin('http://127.0.0.1:4173'), true)
  assert.equal(isAllowedLocalOrigin('http://192.168.20.167:5173'), false)
  assert.equal(isAllowedLocalOrigin('https://evil.example.com'), false)
  assert.equal(isAllowedLocalOrigin('http://localhost.evil.com'), false)

  // Opt-in LAN mode allows RFC1918 private IPs but still rejects public hosts
  assert.equal(isAllowedBridgeOrigin('http://192.168.20.167:5173', true), true)
  assert.equal(isAllowedBridgeOrigin('http://10.0.0.5:5173', true), true)
  assert.equal(isAllowedBridgeOrigin('https://evil.example.com', true), false)
})

test('CanvasBridge rejects unauthorized token, fails gracefully when disconnected, and correlates requests', async () => {
  const bridge = new CanvasBridge({ port: 0, token: 'secret-test-token' })
  const { url } = await bridge.start()
  try {
    // Disconnected failure
    await assert.rejects(
      () => bridge.request('get_canvas_state'),
      (err: unknown) => err instanceof BridgeRequestError && err.code === 'no_session',
    )

    // Wrong token rejected
    const badWs = new WebSocket(url, { headers: { Origin: 'http://localhost:5173' } })
    const closeCode = await new Promise<number>(resolve => {
      badWs.on('open', () => {
        badWs.send(JSON.stringify({
          type: 'hello',
          protocolVersion: BRIDGE_PROTOCOL_VERSION,
          token: 'wrong-token',
          sessionId: 'bad-session',
          state: {
            documentId: 'doc-1',
            title: 'Test',
            editorRevision: 'rev-0',
            entityCount: 0,
            connectionCount: 0,
            selectedIds: [],
            activeInteraction: null,
            updatedAt: new Date().toISOString(),
          },
        }))
      })
      badWs.on('close', code => resolve(code))
    })
    assert.equal(closeCode, 4003)

    // Valid token handshake + request/response roundtrip
    const goodWs = new WebSocket(url, { headers: { Origin: 'http://localhost:5173' } })
    await new Promise<void>((resolve, reject) => {
      goodWs.on('error', reject)
      goodWs.on('open', () => {
        goodWs.send(JSON.stringify({
          type: 'hello',
          protocolVersion: BRIDGE_PROTOCOL_VERSION,
          token: 'secret-test-token',
          sessionId: 'good-session',
          state: {
            documentId: 'doc-1',
            title: 'Test',
            editorRevision: 'rev-0',
            entityCount: 0,
            connectionCount: 0,
            selectedIds: [],
            activeInteraction: null,
            updatedAt: new Date().toISOString(),
          },
        }))
      })
      goodWs.on('message', raw => {
        const msg = JSON.parse(raw.toString('utf8')) as ServerToClientMessage
        if (msg.type === 'welcome') resolve()
        if (msg.type === 'request') {
          goodWs.send(JSON.stringify({
            type: 'response',
            requestId: msg.requestId,
            ok: true,
            result: { echoedAction: msg.action },
          }))
        }
      })
    })

    const res = await bridge.request<{ echoedAction: string }>('get_canvas_state')
    assert.equal(res.echoedAction, 'get_canvas_state')
    goodWs.close()
  } finally {
    await bridge.stop()
  }
})

test('CanvasActionAdapter validates all AI explanation examples, guards replace/revisions/interactions, and supports undo', async () => {
  const backups: DocumentSnapshot[] = []
  const editor = createEditor(emptyBoard(), createMetadata('Test Board'), { x: 0, y: 0, zoom: 1 })
  const adapter = new CanvasActionAdapter({
    editor,
    backupBeforeReplace: async snap => { backups.push(snap) },
    layoutProvider: deterministicLayout,
  })

  // Validate all 4 ai-explanations examples import cleanly
  const exampleFiles = [
    'technical-concept.json',
    'system-architecture.json',
    'decision-flow.json',
    'business-brainstorming.json',
  ]
  for (const file of exampleFiles) {
    const raw = await fs.readFile(path.resolve('examples/ai-explanations', file), 'utf8')
    const res = await adapter.execute('import_diagram', {
      diagram: JSON.parse(raw),
      mode: 'replace',
      confirmReplace: true,
    })
    assert.equal(res.ok, true, `Failed to import ${file}: ${!res.ok ? res.error.message : ''}`)
  }
  assert.ok(backups.length >= 3, 'Expected mandatory recovery backups on non-empty replace')

  // Replace without confirmReplace must fail
  const blockedReplace = await adapter.execute('import_diagram', {
    diagram: { format: 'visual-workspace', version: 3, entities: [] },
    mode: 'replace',
  })
  assert.equal(blockedReplace.ok, false)
  if (!blockedReplace.ok) assert.equal(blockedReplace.error.code, 'confirmation_required')

  // Read state and apply incremental patch
  const stateRes = await adapter.execute('get_canvas_state')
  assert.equal(stateRes.ok, true)
  const state = (stateRes as { ok: true; result: { documentId: string; editorRevision: string; contentFingerprint: string } }).result

  const patchRes = await adapter.execute('apply_canvas_patch', {
    expectedRevision: state.editorRevision,
    patch: {
      format: 'visual-workspace-patch',
      version: 2,
      documentId: state.documentId,
      baseFingerprint: state.contentFingerprint,
      operations: [
        {
          op: 'entity.update',
          id: 'goal',
          changes: { kind: 'mindmap', body: 'Updated incremental explanation via agent patch.' },
        },
      ],
    },
  })
  assert.equal(patchRes.ok, true)

  // Stale revision must be rejected
  const staleRes = await adapter.execute('apply_canvas_patch', {
    expectedRevision: state.editorRevision,
    patch: {
      format: 'visual-workspace-patch',
      version: 2,
      documentId: state.documentId,
      baseFingerprint: state.contentFingerprint,
      operations: [{ op: 'document.rename', title: 'Stale' }],
    },
  })
  assert.equal(staleRes.ok, false)
  if (!staleRes.ok) assert.equal(staleRes.error.code, 'revision_conflict')

  // Active interaction must reject mutations
  editor.getState().beginInteraction('drag')
  const busyRes = await adapter.execute('apply_canvas_patch', {
    patch: {
      format: 'visual-workspace-patch',
      version: 2,
      documentId: state.documentId,
      baseFingerprint: state.contentFingerprint,
      operations: [{ op: 'document.rename', title: 'During drag' }],
    },
  })
  assert.equal(busyRes.ok, false)
  if (!busyRes.ok) assert.equal(busyRes.error.code, 'interaction_active')
  editor.getState().endInteraction()

  // Single undo restores previous body
  editor.getState().back()
  const goalAfterUndo = editor.getState().history.present.board.entities.find(e => e.id === 'goal')
  assert.ok(goalAfterUndo && goalAfterUndo.kind === 'mindmap')
  assert.notEqual(goalAfterUndo.body, 'Updated incremental explanation via agent patch.')
})
