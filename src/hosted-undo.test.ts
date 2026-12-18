import assert from 'node:assert/strict'
import test from 'node:test'
import { buildTransitionCommands } from './commands.ts'
import type { DocumentCommand } from './command-types.ts'
import { createMetadata, type Board, type DocumentState, type Viewport } from './domain.ts'
import { createEditor } from './editor-state.ts'
import { createHostedEditor, type HostedStatus } from './hosted/editor.ts'
import type { HostedDocument } from './hosted/api.ts'
import { seed } from './seed.ts'
import { canonicalDeepEqual } from './transactions.ts'

const viewport: Viewport = { x: 0, y: 0, zoom: 1 }

function applyTransition(from: DocumentState, to: DocumentState): DocumentState {
  const editor = createEditor(from.board, from.metadata, viewport)
  const commands = buildTransitionCommands(from, to)
  const result = editor.getState().dispatchTransaction(commands)
  assert.equal(result.ok, true, result.ok ? '' : JSON.stringify(result.issues))
  return editor.getState().history.present
}

function boardsEquivalent(a: Board, b: Board): boolean {
  if (canonicalDeepEqual(a, b)) return true
  if (a.version !== b.version) return false
  if (!canonicalDeepEqual(a.collapsed, b.collapsed) || !canonicalDeepEqual(a.openNotes, b.openNotes)) return false
  if (!canonicalDeepEqual(a.connections, b.connections)) return false
  if (a.entities.length !== b.entities.length) return false
  const mapB = new Map(b.entities.map(e => [e.id, e]))
  if (!a.entities.every(e => canonicalDeepEqual(e, mapB.get(e.id)))) return false
  const bandOf = (e: Board['entities'][number]) => e.kind === 'container' || e.kind === 'group' ? 'back' : e.kind === 'line' ? 'edge' : 'front'
  for (const band of ['back', 'front'] as const) {
    const orderA = a.entities.filter(e => bandOf(e) === band).map(e => e.id)
    const orderB = b.entities.filter(e => bandOf(e) === band).map(e => e.id)
    if (!canonicalDeepEqual(orderA, orderB)) return false
  }
  return true
}

function assertRoundTrip(before: DocumentState, commands: DocumentCommand[], label: string) {
  const editor = createEditor(before.board, before.metadata, viewport)
  const forward = editor.getState().dispatchTransaction(commands)
  assert.equal(forward.ok, true, `${label}: forward tx failed`)
  if (!forward.ok) return
  const after = forward.nextState

  const undone = applyTransition(after, before)
  assert.equal(boardsEquivalent(undone.board, before.board), true, `${label}: undo board mismatch`)
  assert.equal(undone.metadata.title, before.metadata.title, `${label}: undo title mismatch`)

  const redone = applyTransition(undone, after)
  assert.equal(boardsEquivalent(redone.board, after.board), true, `${label}: redo board mismatch`)
  assert.equal(redone.metadata.title, after.metadata.title, `${label}: redo title mismatch`)
}

test('buildTransitionCommands round-trips moves, container drags, resizes, hierarchy, routes, ports, and deletes', () => {
  const meta = createMetadata('Transition test')
  const baseBoard: Board = {
    version: 4,
    collapsed: [],
    openNotes: [],
    entities: [
      {
        kind: 'container',
        id: 'cont-1',
        title: 'Container',
        position: { x: 40, y: 40 },
        size: { width: 420, height: 260 },
        style: { fill: '#151c26', borderColor: '#466894', borderWidth: 2, borderPattern: 'solid', cornerRadius: 12, titleColor: '#e2e8f0' },
      },
      {
        kind: 'shape',
        id: 'shape-1',
        shape: 'rounded-rectangle',
        parentId: 'cont-1',
        text: 'Box A',
        position: { x: 80, y: 120 },
        size: { width: 160, height: 80 },
        style: {
          fill: '#1b2638', borderColor: '#5b82b8', borderWidth: 1.5, borderPattern: 'solid',
          textColor: '#e2e8f0', fontSize: 13, fontFamily: 'sans', fontWeight: 'normal', textAlign: 'left',
        },
        ports: [{ id: 'p-out', name: 'Out', position: { mode: 'perimeter', edge: 'right', offset: 0.5 }, direction: 'output' }],
      },
      {
        kind: 'shape',
        id: 'shape-2',
        shape: 'rectangle',
        text: 'Box B',
        position: { x: 560, y: 120 },
        size: { width: 160, height: 80 },
        style: {
          fill: '#1b2638', borderColor: '#5b82b8', borderWidth: 1.5, borderPattern: 'solid',
          textColor: '#e2e8f0', fontSize: 13, fontFamily: 'sans', fontWeight: 'normal', textAlign: 'left',
        },
      },
      {
        kind: 'line',
        id: 'free-line',
        start: { kind: 'entity', entityId: 'shape-1', anchor: { mode: 'port', portId: 'p-out' } },
        end: { kind: 'free', point: { x: 480, y: 160 } },
        style: { color: '#7aa2d4', width: 1.75, opacity: 1, pattern: 'solid', routing: 'straight', startMarker: 'none', endMarker: 'filled-arrow' },
      },
      {
        kind: 'mindmap',
        id: 'root',
        title: 'Root',
        tone: 'blue',
        position: { x: 80, y: 420 },
      },
    ],
    connections: [
      {
        id: 'rel-1',
        kind: 'relation',
        source: 'shape-1',
        target: 'shape-2',
        sourceAnchor: { mode: 'port', portId: 'p-out' },
        title: 'Calls',
        notes: '',
        category: '',
        semantics: { type: 'request', direction: 'forward' },
        style: { color: '#7aa2d4', width: 1.75, opacity: 1, pattern: 'manual-orthogonal' === 'manual-orthogonal' ? 'solid' : 'solid', routing: 'manual-orthogonal', startMarker: 'none', endMarker: 'filled-arrow' },
        geometry: {
          route: {
            sourceCenter: { x: 160, y: 160 },
            targetCenter: { x: 640, y: 160 },
            vertices: [{ x: 240, y: 160 }, { x: 400, y: 160 }, { x: 400, y: 120 }, { x: 560, y: 120 }],
          },
        },
      },
    ],
  }
  const before: DocumentState = { board: baseBoard, metadata: meta }

  assertRoundTrip(before, [{ type: 'moveEntities', moves: [{ id: 'cont-1', position: { x: 140, y: 100 } }] }], 'container drag')
  assertRoundTrip(before, [{ type: 'resizeEntity', id: 'shape-2', position: { x: 540, y: 100 }, size: { width: 220, height: 110 } }], 'resize')
  assertRoundTrip(before, [{ type: 'createNode', id: 'child-1', title: 'Child', parent: 'root' }], 'create mindmap child')
  assertRoundTrip(before, [{ type: 'deleteEntities', ids: ['cont-1'], mode: 'subtree' }], 'delete container subtree')
  assertRoundTrip(before, [{ type: 'setConnectorEndpoint', id: 'free-line', handle: 'end', endpoint: { kind: 'entity', entityId: 'shape-2' } }], 'promote line to connection')
  assertRoundTrip(before, [{ type: 'upsertPort', entityId: 'shape-2', port: { id: 'p-in', name: 'In', position: { mode: 'perimeter', edge: 'left', offset: 0.5 }, direction: 'input' } }], 'upsert port')
  assertRoundTrip(before, [{ type: 'deletePort', entityId: 'shape-1', portId: 'p-out', replacement: { mode: 'auto' } }], 'delete port')
  assertRoundTrip(before, [{ type: 'setCompositionFlags', ids: ['shape-2'], locked: true, hidden: true }], 'flags')
  assertRoundTrip(before, [{ type: 'setCollapsed', id: 'root', collapsed: true }, { type: 'setNoteOpen', id: 'rel-1', open: true }], 'collapsed & openNotes')
  assertRoundTrip(before, [{ type: 'reorderEntities', ids: ['cont-1'], action: 'bring-to-front' }], 'z-order')
  assertRoundTrip(before, [{ type: 'renameDocument', title: 'Renamed Title' }], 'rename document')
})

test('createHostedEditor supports drag undo/redo, preserves history on save, and avoids reverting collaborator edits', async () => {
  const originalFetch = globalThis.fetch
  const originalWebSocket = globalThis.WebSocket
  const originalLocation = globalThis.location
  const originalWindow = (globalThis as { window?: unknown }).window
  const originalSetTimeout = globalThis.setTimeout
  const originalClearTimeout = globalThis.clearTimeout

  let serverDoc: HostedDocument = {
    id: 'doc-1',
    workspaceId: 'ws-1',
    board: structuredClone(seed),
    metadata: { ...createMetadata('Hosted Board'), id: 'doc-1' },
    fingerprint: '0'.repeat(64),
    revision: '1',
    archivedAt: null,
    role: 'owner',
  }

  const submittedMutations: Array<{ clientMutationId: string; expectedRevision: string; commands: DocumentCommand[] }> = []
  let activeSocket: MockWebSocket | undefined

  class MockWebSocket {
    static OPEN = 1
    readyState = 1
    bufferedAmount = 0
    onopen: (() => void) | null = null
    onmessage: ((event: { data: string }) => void) | null = null
    onclose: (() => void) | null = null
    onerror: (() => void) | null = null
    constructor() {
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      activeSocket = this
      queueMicrotask(() => this.onopen?.())
    }
    addEventListener() {}
    send() {}
    close() {}
  }

  Object.defineProperty(globalThis, 'window', {
    value: { addEventListener() {}, removeEventListener() {} },
    configurable: true,
  })
  Object.defineProperty(globalThis, 'location', {
    value: { href: 'http://127.0.0.1:8080/documents/doc-1' },
    configurable: true,
  })
  globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/mutations') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { clientMutationId: string; expectedRevision: string; commands: DocumentCommand[] }
      submittedMutations.push(body)
      const sim = createEditor(serverDoc.board, serverDoc.metadata, viewport)
      const res = sim.getState().dispatchTransaction(body.commands)
      assert.equal(res.ok, true)
      if (res.ok) {
        serverDoc = {
          ...serverDoc,
          board: res.nextState.board,
          metadata: res.nextState.metadata,
          revision: String(Number(serverDoc.revision) + 1),
        }
      }
      return new Response(JSON.stringify({ data: { document: serverDoc, isNoOp: false, warnings: [] } }), { status: 200 })
    }
    if (url.endsWith('/documents/doc-1')) {
      return new Response(JSON.stringify({ data: serverDoc }), { status: 200 })
    }
    throw new Error(`Unexpected fetch: ${url}`)
  }) as typeof fetch

  let detach: (() => void) | undefined
  try {
    const statuses: HostedStatus[] = []
    const hosted = createHostedEditor(serverDoc, 'user-1', viewport, s => statuses.push(s))
    detach = hosted.attach()

    const rootBefore = hosted.editor.getState().history.present.board.entities.find(e => e.id === 'workspace')!
    assert.equal(rootBefore.kind, 'mindmap')
    const oldPos = { ...rootBefore.position }

    // 1. User drags a node
    const moved = hosted.editor.getState().dispatchCommand({
      type: 'moveEntities',
      moves: [{ id: 'workspace', position: { x: 420, y: 360 } }],
    })
    assert.equal(moved.ok, true)
    assert.equal(hosted.editor.getState().history.past.length, 1)

    await hosted.flush()
    assert.equal(serverDoc.revision, '2')
    assert.equal(hosted.editor.getState().history.past.length, 1, 'server ack must not wipe undo stack')

    // 2. Simulate another collaborator creating an unrelated node on the server
    const collabSim = createEditor(serverDoc.board, serverDoc.metadata, viewport)
    const collabRes = collabSim.getState().dispatchCommand({
      type: 'createEntity',
      entity: { kind: 'mindmap', id: 'collab-node', title: 'Collaborator node', tone: 'green', position: { x: 800, y: 100 } },
    })
    assert.equal(collabRes.ok, true)
    if (collabRes.ok) {
      serverDoc = { ...serverDoc, board: collabRes.nextState.board, metadata: collabRes.nextState.metadata, revision: '3' }
    }
    activeSocket?.onmessage?.({
      data: JSON.stringify({
        version: 1,
        type: 'document.committed',
        documentId: 'doc-1',
        revision: '3',
        actorId: 'user-2',
        mutationId: 'm-collab',
      }),
    })
    await new Promise(resolve => originalSetTimeout(resolve, 20))
    assert.ok(hosted.editor.getState().history.present.board.entities.some(e => e.id === 'collab-node'))
    assert.equal(hosted.editor.getState().history.past.length, 1, 'remote commit must keep local undo entry')

    // 3. Undo local drag: restores `workspace` to oldPos WITHOUT deleting `collab-node`
    hosted.editor.getState().back()
    await hosted.flush()
    const afterUndoBoard = hosted.editor.getState().history.present.board
    const afterUndoRoot = afterUndoBoard.entities.find(e => e.id === 'workspace')!
    assert.equal(afterUndoRoot.kind, 'mindmap')
    assert.deepEqual(afterUndoRoot.position, oldPos)
    assert.ok(afterUndoBoard.entities.some(e => e.id === 'collab-node'), 'collaborator node must remain after undo')
    assert.equal(serverDoc.revision, '4')
    assert.equal(hosted.editor.getState().history.past.length, 0)
    assert.equal(hosted.editor.getState().history.future.length, 1)

    // 4. Redo local drag: moves `workspace` back to (420, 360) and preserves `collab-node`
    hosted.editor.getState().forward()
    await hosted.flush()
    const afterRedoBoard = hosted.editor.getState().history.present.board
    const afterRedoRoot = afterRedoBoard.entities.find(e => e.id === 'workspace')!
    assert.equal(afterRedoRoot.kind, 'mindmap')
    assert.deepEqual(afterRedoRoot.position, { x: 420, y: 360 })
    assert.ok(afterRedoBoard.entities.some(e => e.id === 'collab-node'))
    assert.equal(serverDoc.revision, '5')
    assert.equal(submittedMutations.length, 3)

    // 5. Text coalescing produces 1 undo step for multiple keystrokes
    hosted.editor.getState().dispatchCommand({ type: 'updateEntity', id: 'workspace', changes: { kind: 'mindmap', title: 'Step A' } }, { coalesce: false })
    hosted.editor.getState().dispatchCommand({ type: 'updateEntity', id: 'workspace', changes: { kind: 'mindmap', title: 'Step AB' } }, { coalesce: true })
    assert.equal(hosted.editor.getState().history.past.length, 2)
    hosted.editor.getState().back()
    const titleAfterCoalescedUndo = hosted.editor.getState().history.present.board.entities.find(e => e.id === 'workspace')
    assert.equal(titleAfterCoalescedUndo?.kind === 'mindmap' ? titleAfterCoalescedUndo.title : '', 'Visual workspace')

    await hosted.flush()
    assert.ok(statuses.includes('Saved to workspace'))
  } finally {
    detach?.()
    globalThis.fetch = originalFetch
    globalThis.WebSocket = originalWebSocket
    Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true })
    Object.defineProperty(globalThis, 'location', { value: originalLocation, configurable: true })
    globalThis.setTimeout = originalSetTimeout
    globalThis.clearTimeout = originalClearTimeout
  }
})
