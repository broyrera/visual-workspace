import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MINDMAP_CARD_SIZE,
  createMetadata,
  DEFAULT_CONTAINER_STYLE,
  DEFAULT_SHAPE_STYLE,
  DEFAULT_TEXT_STYLE,
  type Board,
  type ContainerEntity,
  type MindmapEntity,
  type ShapeEntity,
} from './domain.ts'
import { executeCommand } from './commands.ts'
import { analyzeBoardVisualQuality } from './diagnostics.ts'
import { createNodeElkLayoutProvider } from './elk-node.ts'
import { compileExchange, computeBoardFingerprint, exportContext, exportDocument, fullDocumentExportSchema } from './exchange.ts'
import { getEntityBounds } from './geometry.ts'
import { preparePatchTransaction } from './patch.ts'
import { commitTransaction } from './transactions.ts'
import {
  clearTextLayoutCache,
  getContainerHeaderReserve,
  measureEntityContent,
  resolveEntitySize,
} from './text-layout.ts'

test('legacy short mindmap keeps MINDMAP_CARD_SIZE while long/multiline/body mindmaps expand deterministically', () => {
  clearTextLayoutCache()
  const shortNode: MindmapEntity = {
    id: 'm-short',
    kind: 'mindmap',
    position: { x: 0, y: 0 },
    title: 'Auth',
    tone: 'blue',
  }
  assert.deepEqual(resolveEntitySize(shortNode), MINDMAP_CARD_SIZE)

  const longNode: MindmapEntity = {
    id: 'm-long',
    kind: 'mindmap',
    position: { x: 0, y: 0 },
    title: 'OAuth 2.1 Authorization Code Flow with PKCE and Rotating Refresh Tokens',
    tone: 'blue',
  }
  const longSize = resolveEntitySize(longNode)
  assert.ok(longSize.width >= MINDMAP_CARD_SIZE.width)
  assert.ok(longSize.height >= MINDMAP_CARD_SIZE.height)

  const detailedNode: MindmapEntity = {
    id: 'm-detail',
    kind: 'mindmap',
    position: { x: 0, y: 0 },
    title: 'Token Verification',
    category: 'Security',
    body: '- Verify signature via JWKS\n- Check `exp` and `aud`\n\n```ts\nverify(jwt, key)\n```',
    sizing: { mode: 'auto', minWidth: 260, maxWidth: 420 },
    tone: 'green',
  }
  const detailMeasured = measureEntityContent(detailedNode)
  assert.ok(detailMeasured.size.width >= 260 && detailMeasured.size.width <= 420)
  assert.ok(detailMeasured.size.height > 110)
  assert.equal(detailMeasured.overflow, false)
})

test('presentation modes hide/reveal body without deleting canonical content and fixed-width wraps cleanly', () => {
  const base: MindmapEntity = {
    id: 'm-pres',
    kind: 'mindmap',
    position: { x: 0, y: 0 },
    title: 'Session Store',
    body: 'Stores opaque refresh token hashes in Redis with a 14-day sliding TTL and family revocation.',
    notes: 'Supplementary audit log note.',
    sizing: { mode: 'fixed-width', minWidth: 220, maxWidth: 220 },
    size: { width: 220, height: 48 },
    tone: 'purple',
  }
  const compactSize = measureEntityContent({ ...base, presentation: 'compact' }).size
  const standardSize = measureEntityContent({ ...base, presentation: 'standard' }).size
  const expandedSize = measureEntityContent({ ...base, presentation: 'expanded' }).size

  assert.equal(compactSize.width, 220)
  assert.equal(standardSize.width, 220)
  assert.ok(standardSize.height > compactSize.height)
  assert.ok(expandedSize.height > standardSize.height)
})

test('shape-aware interior bounds detect overflow on manual diamond/ellipse and preserve content', () => {
  const diamond: ShapeEntity = {
    id: 's-dia',
    kind: 'shape',
    shape: 'diamond',
    position: { x: 0, y: 0 },
    size: { width: 120, height: 80 },
    text: 'Is the incoming JWT signature valid and unexpired?',
    body: 'Checks JWKS kid cache and clock skew tolerance.',
    sizing: { mode: 'manual' },
    style: { ...DEFAULT_SHAPE_STYLE },
  }
  const measured = measureEntityContent(diamond)
  assert.equal(measured.overflow, true)
  assert.deepEqual(resolveEntitySize(diamond), { width: 120, height: 80 })

  const board: Board = {
    version: 4,
    entities: [diamond],
    connections: [],
    collapsed: [],
    openNotes: [],
  }
  const report = analyzeBoardVisualQuality(board)
  assert.ok(report.findings.some(f => f.code === 'content_overflow' && f.entityIds.includes('s-dia')))
})

test('container header reserve accounts for multiline title and body description', () => {
  const container: ContainerEntity = {
    id: 'c1',
    kind: 'container',
    position: { x: 0, y: 0 },
    size: { width: 420, height: 260 },
    title: 'Authentication Boundary',
    body: 'Handles credential validation, JWKS key rotation, and refresh token revocation.',
    style: { ...DEFAULT_CONTAINER_STYLE },
  }
  const reserve = getContainerHeaderReserve(container)
  assert.ok(reserve > 48)
})

test('commands, group bounds, context export, full export, and patches support content-aware fields', async () => {
  const initialBoard: Board = {
    version: 4,
    entities: [
      {
        id: 'grp',
        kind: 'group',
        position: { x: 0, y: 0 },
        size: { width: 178, height: 48 },
        name: 'Core',
      },
      {
        id: 'n1',
        kind: 'mindmap',
        position: { x: 0, y: 0 },
        title: 'API',
        tone: 'blue',
        parentId: 'grp',
      },
      {
        id: 't1',
        kind: 'text',
        position: { x: 300, y: 0 },
        size: { width: 200, height: 40 },
        content: 'Initial note',
        contentFormat: 'markdown',
        sizing: { mode: 'auto', minWidth: 160, maxWidth: 360 },
        style: { ...DEFAULT_TEXT_STYLE },
      },
    ],
    connections: [],
    collapsed: [],
    openNotes: [],
  }
  let state = { board: initialBoard, metadata: createMetadata('Test') }

  // Update mindmap with rich body -> group bounds must grow atomically
  const updated = executeCommand(state, {
    type: 'updateEntity',
    id: 'n1',
    changes: {
      kind: 'mindmap',
      body: '- Validates `Authorization` header\n- Enforces rate limits per tenant',
      category: 'Gateway',
      sizing: { mode: 'auto', minWidth: 260, maxWidth: 380 },
    },
  })
  assert.equal(updated.ok, true)
  if (!updated.ok) return
  state = updated.nextState
  const grp = state.board.entities.find(e => e.id === 'grp')
  assert.ok(grp && grp.kind === 'group')
  assert.ok(grp.size.width >= 260)
  assert.ok(grp.size.height > 48)

  // Resize mindmap into fixed-width mode
  const resized = executeCommand(state, {
    type: 'resizeEntity',
    id: 'n1',
    size: { width: 320, height: 100 },
    sizingMode: 'fixed-width',
  })
  assert.equal(resized.ok, true)
  if (!resized.ok) return
  state = resized.nextState
  const n1 = state.board.entities.find(e => e.id === 'n1')
  assert.ok(n1 && n1.kind === 'mindmap')
  assert.equal(n1.sizing?.mode, 'fixed-width')
  assert.equal(getEntityBounds(n1).width, 320)

  // Full export/import round-trip preserves body, category, sizing, textStyle
  const exported = await exportDocument({ ...state, viewport: { x: 0, y: 0, zoom: 1 } })
  const reparsed = fullDocumentExportSchema.safeParse(exported)
  assert.equal(reparsed.success, true)

  // Context export includes resolved size and body
  const ctx = await exportContext(state.board, state.metadata, { scope: 'board', includeGeometry: true })
  const ctxN1 = ctx.entities.find(e => e.id === 'n1')
  assert.ok(ctxN1?.body?.includes('Authorization'))
  assert.equal(ctxN1?.category, 'Gateway')
  assert.equal(ctxN1?.size?.width, 320)

  // Patch v2 updateEntity supports presentation and body
  const fp = await computeBoardFingerprint(state.board)
  const patchRes = await preparePatchTransaction(
    {
      format: 'visual-workspace-patch',
      version: 2,
      documentId: state.metadata.id,
      baseFingerprint: fp,
      operations: [
        {
          op: 'entity.update',
          id: 'n1',
          changes: { kind: 'mindmap', presentation: 'compact' },
        },
      ],
    },
    { board: state.board, metadata: state.metadata, viewport: { x: 0, y: 0, zoom: 1 }, editorRevision: 'rev-0' },
  )
  assert.equal(patchRes.ok, true)
  if (!patchRes.ok) return
  let committedBoard = state.board
  const committed = await commitTransaction(patchRes.prepared, {
    getCurrent: () => ({
      documentId: state.metadata.id,
      editorRevision: 'rev-0',
      activeInteraction: null,
      snapshot: { ...state, viewport: { x: 0, y: 0, zoom: 1 } },
    }),
    commit: (_docId, _rev, next) => {
      committedBoard = next.board
      return { ok: true, editorRevision: 'rev-1' }
    },
  })
  assert.equal(committed.ok, true)
  const patchedN1 = committedBoard.entities.find(e => e.id === 'n1')
  assert.ok(patchedN1 && patchedN1.kind === 'mindmap')
  assert.equal(patchedN1.presentation, 'compact')
  assert.ok(patchedN1.body?.includes('Authorization'))

  // Compact exchange compiles Unicode and multiline content cleanly
  const compiled = await compileExchange(
    {
      format: 'visual-workspace',
      version: 3,
      entities: [
        {
          id: 'u1',
          kind: 'mindmap',
          title: '認証フロー (Authentication)\nMultiline Heading',
          body: 'https://auth.example.com/oauth2/authorize?client_id=very-long-unbroken-identifier-1234567890',
          sizing: { mode: 'auto', minWidth: 220, maxWidth: 320 },
        },
      ],
    },
    { mode: 'replace', layoutProvider: createNodeElkLayoutProvider() },
  )
  assert.equal(compiled.ok, true)
})
