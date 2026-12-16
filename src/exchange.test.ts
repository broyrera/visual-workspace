import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { z } from 'zod'
import {
  MAX_DOCUMENT_BYTES, boardMindmapNodes, createMetadata, validateBoard, type Board, type MindmapEntity,
} from './domain.ts'
import { createEditor } from './editor-state.ts'
import { createNodeElkLayoutProvider } from './elk-node.ts'
import {
  compactExchangeSchema, compileExchange, computeBoardFingerprint, contextExportSchema,
  executeImportCommit, exportCompactExchange, exportContext, exportDocument,
  fullDocumentExportSchema, prepareImport,
} from './exchange.ts'
import type { LayoutProvider } from './layout.ts'
import { patchSchema } from './patch.ts'
import { seed } from './seed.ts'
import { openBoardWithStore, storageKey, type BoardStoreAdapter, type StoredSnapshot } from './storage.ts'

const sampleMeta = createMetadata(
  'Product foundations',
  '00000000-0000-4000-8000-000000000001',
  '2026-12-16T00:00:00.000Z',
)
const sampleViewport = { x: 40, y: -20, zoom: 0.9 }

test('canonical validator reports structured issues and allows semantic relation cycles', () => {
  const duplicate = validateBoard({
    ...seed,
    entities: [
      ...seed.entities,
      { id: 'workspace', kind: 'freehand', position: { x: 0, y: 0 }, points: [{ x: 1, y: 1 }], size: { width: 10, height: 10 } },
    ],
  })
  assert.equal(duplicate.ok, false)
  if (!duplicate.ok) assert.equal(duplicate.issues[0].code, 'duplicate_id')

  const badCoord = validateBoard({
    ...seed,
    entities: [{ ...seed.entities[0], position: { x: Number.NaN, y: 0 } }, ...seed.entities.slice(1)],
  })
  assert.equal(badCoord.ok, false)
  if (!badCoord.ok) assert.equal(badCoord.issues[0].code, 'invalid_coordinate')

  const unknownField = validateBoard({ ...seed, unexpected: true })
  assert.equal(unknownField.ok, false)
  if (!unknownField.ok) assert.equal(unknownField.issues[0].code, 'unknown_field')

  const badCollapsed = validateBoard({ ...seed, collapsed: ['nonexistent'] })
  assert.equal(badCollapsed.ok, false)
  if (!badCollapsed.ok) assert.equal(badCollapsed.issues[0].code, 'invalid_view_ref')

  const badOpenNote = validateBoard({ ...seed, openNotes: ['workspace-canvas'] })
  assert.equal(badOpenNote.ok, false)
  if (!badOpenNote.ok) assert.equal(badOpenNote.issues[0].code, 'invalid_view_ref')

  const semanticCycle = validateBoard({
    ...seed,
    connections: [
      ...seed.connections,
      { ...seed.connections.at(-1)!, id: 'reverse-rel', source: 'schema', target: 'model' },
    ],
  })
  assert.equal(semanticCycle.ok, true)
})

test('SHA-256 fingerprint is invariant to object key order and sensitive to sibling order', async () => {
  const reorderedKeys: Board = {
    openNotes: [...seed.openNotes],
    collapsed: [...seed.collapsed],
    connections: seed.connections.map(c => ({
      style: {
        endMarker: c.style.endMarker,
        startMarker: c.style.startMarker,
        opacity: c.style.opacity,
        width: c.style.width,
        color: c.style.color,
        routing: c.style.routing,
        pattern: c.style.pattern,
      },
      semantics: c.semantics,
      category: c.category,
      notes: c.notes,
      title: c.title,
      kind: c.kind,
      target: c.target,
      source: c.source,
      id: c.id,
    })),
    entities: boardMindmapNodes(seed).map(n => ({
      tone: n.tone,
      title: n.title,
      position: { y: n.position.y, x: n.position.x },
      kind: 'mindmap' as const,
      id: n.id,
    })),
    version: 3,
  }
  const hashA = await computeBoardFingerprint(seed)
  const hashB = await computeBoardFingerprint(reorderedKeys)
  assert.equal(hashA, hashB)
  assert.match(hashA, /^[0-9a-f]{64}$/)

  const reorderedSiblings: Board = {
    ...seed,
    connections: [seed.connections[1], seed.connections[0], ...seed.connections.slice(2)],
  }
  const hashC = await computeBoardFingerprint(reorderedSiblings)
  assert.notEqual(hashA, hashC)
})

test('lossless export/import preserves openNotes, strokes, manual geometry, and metadata', async () => {
  const richBoard: Board = {
    ...seed,
    collapsed: ['canvas'],
    openNotes: ['model-schema'],
    entities: [
      ...seed.entities,
      { id: 'ink-1', kind: 'freehand', position: { x: 10, y: 20 }, points: [{ x: 1, y: 2 }, { x: 8, y: 9 }], size: { width: 14, height: 14 } },
    ],
    connections: seed.connections.map(link =>
      link.id === 'model-schema'
        ? { ...link, geometry: { control: { x: 25, y: -15 }, note: { x: 10, y: 40 } } }
        : link),
  }
  const exported = await exportDocument({ metadata: sampleMeta, board: richBoard, viewport: sampleViewport })
  const prepared = await prepareImport(JSON.stringify(exported), {
    mode: 'replace',
    current: { board: seed, metadata: createMetadata('Current', 'other-id') },
    baseEditorRevision: 'rev-0',
  })
  assert.equal(prepared.ok, true)
  if (!prepared.ok) return
  assert.deepEqual(prepared.prepared.nextState.board, richBoard)
  assert.deepEqual(prepared.prepared.nextState.metadata, sampleMeta)
  assert.deepEqual(prepared.prepared.nextViewport, sampleViewport)
  assert.equal(prepared.prepared.warnings.length, 0)

  // Tampering with exported content triggers fingerprint_mismatch warning
  const tampered = { ...exported, document: { ...richBoard, collapsed: [] } }
  const tamperedPrep = await prepareImport(JSON.stringify(tampered), {
    mode: 'replace',
    current: { board: seed, metadata: sampleMeta },
    baseEditorRevision: 'rev-0',
  })
  assert.equal(tamperedPrep.ok, true)
  if (tamperedPrep.ok) {
    assert.ok(tamperedPrep.prepared.warnings.some(w => w.code === 'fingerprint_mismatch'))
  }
})

test('compact compiler supports multiple roots, ELK layout, explicit positions, and fallback reporting', async () => {
  const compact = {
    format: 'visual-workspace' as const,
    version: 1 as const,
    title: 'Dual Roots',
    nodes: [
      { id: 'r1', title: 'Root 1', position: { x: 40, y: 50 } },
      { id: 'c1', parent: 'r1', title: 'Child 1' },
      { id: 'r2', title: 'Root 2' },
    ],
    relations: [
      { id: 'cross', source: 'c1', target: 'r2', title: 'Links to' },
    ],
  }
  const elkCompiled = await compileExchange(compact, {
    mode: 'replace',
    layoutProvider: createNodeElkLayoutProvider(),
  })
  assert.equal(elkCompiled.ok, true)
  if (!elkCompiled.ok) return
  assert.equal(elkCompiled.usedFallbackLayout, false)
  assert.deepEqual(elkCompiled.board.entities.find(n => n.id === 'r1')?.position, { x: 40, y: 50 })
  assert.ok(Number.isFinite(elkCompiled.board.entities.find(n => n.id === 'c1')?.position.x))

  const failingProvider: LayoutProvider = {
    async compute() {
      throw new Error('Simulated ELK failure')
    },
  }
  const fallbackCompiled = await compileExchange(compact, {
    mode: 'replace',
    layoutProvider: failingProvider,
  })
  assert.equal(fallbackCompiled.ok, true)
  if (!fallbackCompiled.ok) return
  assert.equal(fallbackCompiled.usedFallbackLayout, true)
  assert.ok(fallbackCompiled.warnings.some(w => w.code === 'layout_fallback'))
  assert.deepEqual(fallbackCompiled.board.entities.find(n => n.id === 'r1')?.position, { x: 40, y: 50 })

  // Cancellation must not fall back
  const controller = new AbortController()
  controller.abort(new DOMException('Cancelled', 'AbortError'))
  await assert.rejects(() => compileExchange(compact, {
    mode: 'replace',
    layoutProvider: createNodeElkLayoutProvider(),
    signal: controller.signal,
  }))
})

test('append mode preserves receiving identity, existing positions, and remaps collisions cleanly', async () => {
  const compact = exportCompactExchange(seed, sampleMeta)
  const compiled = await compileExchange(compact, {
    existingDocument: seed,
    mode: 'append',
    layoutProvider: createNodeElkLayoutProvider(),
  })
  assert.equal(compiled.ok, true)
  if (!compiled.ok) return
  assert.equal(compiled.board.entities.length, seed.entities.length * 2)
  assert.ok(Object.keys(compiled.idMapping).length >= seed.entities.length)
  for (const original of seed.entities) {
    assert.deepEqual(compiled.board.entities.find(n => n.id === original.id)?.position, original.position)
  }
  const appendedNodes = compiled.board.entities.slice(seed.entities.length)
  const maxExistingX = Math.max(...seed.entities.map(n => n.position.x + 178))
  assert.ok(appendedNodes.every(n => n.position.x > maxExistingX))
})

test('import commit enforces revision checks, aborts on backup failure, and creates one undo entry', async () => {
  const editor = createEditor(seed, sampleMeta, sampleViewport)
  const incoming = {
    format: 'visual-workspace' as const,
    version: 1 as const,
    title: 'New Board',
    nodes: [{ id: 'a', title: 'Alpha' }, { id: 'b', parent: 'a', title: 'Beta' }],
  }
  const prep = await prepareImport(JSON.stringify(incoming), {
    mode: 'replace',
    current: editor.getState().history.present,
    baseEditorRevision: editor.getState().editorRevision,
    layoutProvider: createNodeElkLayoutProvider(),
  })
  assert.equal(prep.ok, true)
  if (!prep.ok) return

  // Failed backup must abort replacement without mutating state
  const backupFail = await executeImportCommit(prep.prepared, {
    getCurrent: () => ({
      documentId: editor.getState().history.present.metadata.id,
      editorRevision: editor.getState().editorRevision,
      snapshot: { ...editor.getState().history.present, viewport: editor.getState().viewport },
    }),
    backupBeforeReplace: async () => { throw new Error('QuotaExceeded') },
    commit: editor.getState().commitPreparedTransaction,
  })
  assert.equal(backupFail.ok, false)
  assert.equal(editor.getState().history.present.board, seed)

  // Mutating the board while preview is open triggers revision_conflict
  editor.getState().dispatchCommand({ type: 'setNoteOpen', id: 'model-schema', open: true })
  const staleCommit = await executeImportCommit(prep.prepared, {
    getCurrent: () => ({
      documentId: editor.getState().history.present.metadata.id,
      editorRevision: editor.getState().editorRevision,
      snapshot: { ...editor.getState().history.present, viewport: editor.getState().viewport },
    }),
    backupBeforeReplace: async () => {},
    commit: editor.getState().commitPreparedTransaction,
  })
  assert.equal(staleCommit.ok, false)
  if (!staleCommit.ok) assert.equal(staleCommit.issue.code, 'revision_conflict')

  // Fresh preview commits atomically as one undoable action restoring both board and metadata
  const freshPrep = await prepareImport(JSON.stringify(incoming), {
    mode: 'replace',
    current: editor.getState().history.present,
    baseEditorRevision: editor.getState().editorRevision,
    layoutProvider: createNodeElkLayoutProvider(),
  })
  assert.equal(freshPrep.ok, true)
  if (!freshPrep.ok) return

  const beforeMetaId = editor.getState().history.present.metadata.id
  const committed = await executeImportCommit(freshPrep.prepared, {
    getCurrent: () => ({
      documentId: editor.getState().history.present.metadata.id,
      editorRevision: editor.getState().editorRevision,
      snapshot: { ...editor.getState().history.present, viewport: editor.getState().viewport },
    }),
    backupBeforeReplace: async () => {},
    commit: editor.getState().commitPreparedTransaction,
  })
  assert.equal(committed.ok, true)
  assert.equal(editor.getState().history.present.metadata.title, 'New Board')
  assert.notEqual(editor.getState().history.present.metadata.id, beforeMetaId)

  editor.getState().back()
  assert.equal(editor.getState().history.present.metadata.id, beforeMetaId)
  assert.deepEqual(editor.getState().history.present.board.openNotes, ['model-schema'])
})

test('scoped context export emits valid boundary metadata without dangling references', async () => {
  const ctx = await exportContext(seed, sampleMeta, {
    scope: 'subtree',
    focusIds: ['model'],
    includeNotes: false,
    includeGeometry: false,
  })
  assert.deepEqual(ctx.entities.map(n => n.id), ['model'])
  assert.equal(ctx.entities[0].parent, undefined)
  assert.equal(ctx.relations.length, 0)
  assert.equal(ctx.omitted.notes, true)
  assert.equal(ctx.omitted.geometry, true)
  assert.equal(ctx.boundaryConnections.length, 2)
  assert.ok(ctx.boundaryConnections.some(b => b.kind === 'hierarchy' && b.outsideId === 'workspace' && b.direction === 'incoming'))
  assert.ok(ctx.boundaryConnections.some(b => b.kind === 'relation' && b.outsideId === 'schema' && b.direction === 'outgoing'))

  const neighborhoodCtx = await exportContext(seed, sampleMeta, {
    scope: 'neighborhood',
    focusIds: ['model'],
  })
  assert.deepEqual(new Set(neighborhoodCtx.entities.map(n => n.id)), new Set(['workspace', 'model', 'schema']))
  assert.equal(neighborhoodCtx.relations.length, 1)
  assert.equal(neighborhoodCtx.relations[0].id, 'model-schema')
})

test('rejects oversized payloads before parsing', async () => {
  const huge = ' '.repeat(MAX_DOCUMENT_BYTES + 1)
  const result = await prepareImport(huge, {
    mode: 'replace',
    current: { board: seed, metadata: sampleMeta },
    baseEditorRevision: 'rev-0',
  })
  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.issues[0].code, 'too_large')
})

test('JSON Schemas stay synchronized with Zod definitions and all examples validate', async () => {
  const schemaPairs = [
    ['schemas/document.schema.json', fullDocumentExportSchema],
    ['schemas/exchange.schema.json', compactExchangeSchema],
    ['schemas/context.schema.json', contextExportSchema],
    ['schemas/patch.schema.json', patchSchema],
  ] as const

  for (const [file, schema] of schemaPairs) {
    const disk = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    const { $schema: _s, title: _t, description: _d, ...diskRest } = disk
    const generated = z.toJSONSchema(schema) as Record<string, unknown>
    const { $schema: _gs, ...genRest } = generated
    void _s; void _t; void _d; void _gs
    assert.deepEqual(diskRest, genRest, `${file} drifted from Zod schema`)
  }

  const exampleFiles = readdirSync('examples').filter(name => name.endsWith('.json'))
  assert.ok(exampleFiles.length >= 7)
  const elk = createNodeElkLayoutProvider()
  for (const name of exampleFiles) {
    const payload = JSON.parse(readFileSync(path.join('examples', name), 'utf8')) as Record<string, unknown>
    if (payload.format === 'visual-workspace') {
      const compiled = await compileExchange(payload, { mode: 'replace', layoutProvider: elk })
      assert.equal(compiled.ok, true, `Example ${name} failed compilation`)
    } else if (payload.format === 'visual-workspace-document') {
      const parsed = fullDocumentExportSchema.safeParse(payload)
      assert.equal(parsed.success, true, `Example ${name} failed document schema`)
      if (parsed.success) {
        const valid = validateBoard(parsed.data.document)
        assert.equal(valid.ok, true, `Example ${name} failed canonical validation`)
      }
    } else if (payload.format === 'visual-workspace-context') {
      const parsed = contextExportSchema.safeParse(payload)
      assert.equal(parsed.success, true, `Example ${name} failed context schema`)
    } else if (payload.format === 'visual-workspace-patch') {
      const parsed = patchSchema.safeParse(payload)
      assert.equal(parsed.success, true, `Example ${name} failed patch schema`)
    } else {
      assert.fail(`Unknown example format in ${name}`)
    }
  }
})

test('ID allocation handles reserved JS keys safely and prioritizes explicit incoming IDs', async () => {
  const reserved = {
    format: 'visual-workspace' as const,
    version: 1 as const,
    nodes: [
      { id: '__proto__', title: 'Proto Root' },
      { id: 'constructor', parent: '__proto__', title: 'Constructor Child' },
      { id: 'toString', parent: '__proto__', title: 'ToString Child' },
    ],
    relations: [
      { id: '__proto__-constructor', source: 'constructor', target: 'toString', title: 'Explicit edge ID' },
      { id: 'valueOf', source: '__proto__', target: 'toString', title: 'ValueOf link' },
    ],
  }
  const first = await compileExchange(reserved, { mode: 'replace', layoutProvider: createNodeElkLayoutProvider() })
  assert.equal(first.ok, true)
  if (!first.ok) return
  assert.equal(first.board.entities.length, 3)
  // Explicit relation ID '__proto__-constructor' must not be displaced by generated hierarchy edge
  const explicitRel = first.board.connections.find(c => c.kind === 'relation' && c.title === 'Explicit edge ID')
  assert.equal(explicitRel?.id, '__proto__-constructor')
  const generatedHierarchy = first.board.connections.find(c => c.kind === 'hierarchy' && c.target === 'constructor')
  assert.equal(generatedHierarchy?.id, '__proto__-constructor-2')
  assert.equal(Object.keys(first.idMapping).length, 0)

  // Appending reserved keys onto the same board remaps them safely without prototype pollution
  const appended = await compileExchange(reserved, {
    existingDocument: first.board,
    mode: 'append',
    layoutProvider: createNodeElkLayoutProvider(),
  })
  assert.equal(appended.ok, true)
  if (!appended.ok) return
  assert.equal(Object.getOwnPropertyDescriptor(appended.idMapping, '__proto__')?.value, '__proto__-2')
  assert.equal(Object.getOwnPropertyDescriptor(appended.idMapping, 'constructor')?.value, 'constructor-2')
  assert.equal(Object.getOwnPropertyDescriptor(appended.idMapping, 'toString')?.value, 'toString-2')
  assert.equal(Object.getOwnPropertyDescriptor(appended.idMapping, '__proto__-constructor')?.value, '__proto__-constructor-3')
})

test('mixed explicit and automatic positions preserve intent, warn on explicit overlap, and avoid placing auto nodes on explicit ones', async () => {
  // Replace mode with mixed positions: explicit nodes keep positions, auto nodes avoid explicit ones
  const mixedReplace = await compileExchange({
    format: 'visual-workspace',
    version: 1,
    nodes: [
      { id: 'explicit-a', title: 'Explicit A', position: { x: 0, y: 0 } },
      { id: 'explicit-b', title: 'Explicit B', position: { x: 20, y: 10 } },
      { id: 'auto-1', title: 'Auto 1' },
      { id: 'auto-2', parent: 'auto-1', title: 'Auto 2' },
    ],
  }, { mode: 'replace', layoutProvider: createNodeElkLayoutProvider() })
  assert.equal(mixedReplace.ok, true)
  if (!mixedReplace.ok) return
  assert.deepEqual(mixedReplace.board.entities.find(n => n.id === 'explicit-a')?.position, { x: 0, y: 0 })
  assert.deepEqual(mixedReplace.board.entities.find(n => n.id === 'explicit-b')?.position, { x: 20, y: 10 })
  assert.ok(mixedReplace.warnings.some(w => w.code === 'position_overlap' && w.entityId === 'explicit-b'))

  const auto1 = mixedReplace.board.entities.find(n => n.id === 'auto-1')!
  const auto2 = mixedReplace.board.entities.find(n => n.id === 'auto-2')!
  const overlapsExplicit = (pos: { x: number; y: number }) =>
    [{ x: 0, y: 0 }, { x: 20, y: 10 }].some(exp =>
      pos.x < exp.x + 178 && pos.x + 178 > exp.x && pos.y < exp.y + 48 && pos.y + 48 > exp.y)
  assert.equal(overlapsExplicit(auto1.position), false)
  assert.equal(overlapsExplicit(auto2.position), false)

  // Append into populated board with mixed positions
  const mixedAppend = await compileExchange({
    format: 'visual-workspace',
    version: 1,
    nodes: [
      { id: 'overlap-existing', title: 'Overlap Existing', position: seed.entities[0].position },
      { id: 'auto-appended', title: 'Auto Appended' },
    ],
  }, { existingDocument: seed, mode: 'append', layoutProvider: createNodeElkLayoutProvider() })
  assert.equal(mixedAppend.ok, true)
  if (!mixedAppend.ok) return
  assert.deepEqual(mixedAppend.board.entities.find(n => n.id === 'overlap-existing')?.position, seed.entities[0].position)
  assert.ok(mixedAppend.warnings.some(w => w.code === 'position_overlap' && w.entityId === 'overlap-existing'))
  const autoAppended = mixedAppend.board.entities.find(n => n.id === 'auto-appended')!
  const collidesWithSeed = seed.entities.some(n =>
    autoAppended.position.x < n.position.x + 178 && autoAppended.position.x + 178 > n.position.x &&
    autoAppended.position.y < n.position.y + 48 && autoAppended.position.y + 48 > n.position.y)
  assert.equal(collidesWithSeed, false)
})

test('layout provider warnings propagate and incomplete or invalid provider plans trigger fallback', async () => {
  const withWarning: LayoutProvider = {
    async compute(board) {
      return {
        positions: new Map(board.entities.map((n, i) => [n.id, { x: i * 250, y: 0 }])),
        warnings: ['Provider adjusted spacing'],
        fallbackUsed: false,
      }
    },
  }
  const warnRes = await compileExchange({
    format: 'visual-workspace',
    version: 1,
    nodes: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }],
  }, { mode: 'replace', layoutProvider: withWarning })
  assert.equal(warnRes.ok, true)
  if (!warnRes.ok) return
  assert.equal(warnRes.usedFallbackLayout, false)
  assert.ok(warnRes.warnings.some(w => w.code === 'layout_warning' && w.message === 'Provider adjusted spacing'))

  const incompleteProvider: LayoutProvider = {
    async compute() {
      return {
        positions: new Map([['a', { x: 10, y: 20 }], ['b', { x: Number.NaN, y: 0 }]]),
        warnings: [],
        fallbackUsed: false,
      }
    },
  }
  const incompleteRes = await compileExchange({
    format: 'visual-workspace',
    version: 1,
    nodes: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }, { id: 'c', parent: 'b', title: 'C' }],
  }, { mode: 'replace', layoutProvider: incompleteProvider })
  assert.equal(incompleteRes.ok, true)
  if (!incompleteRes.ok) return
  assert.equal(incompleteRes.usedFallbackLayout, true)
  assert.ok(incompleteRes.warnings.some(w => w.code === 'layout_fallback' && w.message.includes('b, c')))
  const posB = incompleteRes.board.entities.find(n => n.id === 'b')!.position
  const posC = incompleteRes.board.entities.find(n => n.id === 'c')!.position
  assert.notDeepEqual(posB, posC)
})

test('storage migration normalizes latest concurrent record inside transaction', async () => {
  let row: StoredSnapshot | undefined = {
    id: storageKey,
    board: seed,
    viewport: { x: 0, y: 0, zoom: 1 },
    revision: 1,
  }
  const newerBoard: Board = {
    ...seed,
    entities: seed.entities.map(n => n.id === 'workspace' ? { ...(n as MindmapEntity), title: 'Concurrent Newer Title' } : n),
  }
  const newerViewport = { x: 120, y: 80, zoom: 1.25 }
  let mutatedBetweenReads = false

  const store: BoardStoreAdapter = {
    async get() { return row },
    async add(record) { row = record },
    async put(record) { row = record },
    async runMigration(fn) {
      if (!mutatedBetweenReads) {
        mutatedBetweenReads = true
        row = { id: storageKey, board: newerBoard, viewport: newerViewport, revision: 2 }
      }
      return fn()
    },
    isConstraintError: () => false,
  }

  const opened = await openBoardWithStore(store, () => null)
  assert.equal(opened.revision, 2)
  assert.deepEqual(opened.viewport, newerViewport)
  assert.equal((opened.board.entities.find(n => n.id === 'workspace') as MindmapEntity | undefined)?.title, 'Concurrent Newer Title')
  assert.equal((row?.board.entities.find(n => n.id === 'workspace') as MindmapEntity | undefined)?.title, 'Concurrent Newer Title')
  assert.ok(row?.metadata?.id)

  const existingMeta = createMetadata('Shared Title', 'concurrent-doc-id')
  let reads = 0
  const raceStore: BoardStoreAdapter = {
    async get() {
      reads++
      return reads === 1
        ? { id: storageKey, board: seed, viewport: { x: 0, y: 0, zoom: 1 }, revision: 1 }
        : { id: storageKey, metadata: existingMeta, board: newerBoard, viewport: newerViewport, revision: 3 }
    },
    async add() {},
    async put() { assert.fail('Should not overwrite concurrent migrated record') },
    async runMigration(fn) { return fn() },
    isConstraintError: () => false,
  }
  const raced = await openBoardWithStore(raceStore, () => null)
  assert.equal(raced.metadata.id, 'concurrent-doc-id')
  assert.equal(raced.revision, 3)
  assert.equal((raced.board.entities.find(n => n.id === 'workspace') as MindmapEntity | undefined)?.title, 'Concurrent Newer Title')
})

test('context export exposes internal hierarchy connection IDs, labels, notes, and styles', async () => {
  const boardWithHierarchyMeta: Board = {
    ...seed,
    connections: seed.connections.map(edge =>
      edge.id === 'workspace-canvas'
        ? { ...edge, title: 'contains', notes: 'Core rendering subsystem' }
        : edge),
  }
  const ctx = await exportContext(boardWithHierarchyMeta, sampleMeta, {
    scope: 'subtree',
    focusIds: ['workspace'],
    includeNotes: true,
    includeGeometry: true,
  })
  const hc = ctx.hierarchyConnections.find(edge => edge.id === 'workspace-canvas')
  assert.ok(hc)
  assert.equal(hc?.source, 'workspace')
  assert.equal(hc?.target, 'canvas')
  assert.equal(hc?.title, 'contains')
  assert.equal(hc?.notes, 'Core rendering subsystem')
  assert.ok(hc?.style)

  const compactCtx = await exportContext(boardWithHierarchyMeta, sampleMeta, {
    scope: 'subtree',
    focusIds: ['workspace'],
    includeNotes: false,
    includeGeometry: false,
  })
  const strippedHc = compactCtx.hierarchyConnections.find(edge => edge.id === 'workspace-canvas')
  assert.equal(strippedHc?.notes, undefined)
  assert.equal(strippedHc?.style, undefined)
})

test('async backup mutation race, undo/redo preview invalidation, and transient state pruning', async () => {
  const editor = createEditor(seed, sampleMeta, sampleViewport)
  const docB = await exportDocument({
    metadata: createMetadata('Document B', 'doc-b-id', '2026-12-16T01:00:00.000Z'),
    board: { ...seed, collapsed: ['workspace'] },
    viewport: { x: 10, y: 10, zoom: 1 },
  })
  const prep = await prepareImport(JSON.stringify(docB), {
    mode: 'replace',
    current: editor.getState().history.present,
    baseEditorRevision: editor.getState().editorRevision,
  })
  assert.equal(prep.ok, true)
  if (!prep.ok) return

  // Mutate active document while async backupBeforeReplace is in flight
  const raceResult = await executeImportCommit(prep.prepared, {
    getCurrent: () => ({
      documentId: editor.getState().history.present.metadata.id,
      editorRevision: editor.getState().editorRevision,
      snapshot: { ...editor.getState().history.present, viewport: editor.getState().viewport },
    }),
    backupBeforeReplace: async () => {
      editor.getState().dispatchCommand({ type: 'setCollapsed', id: 'canvas', collapsed: true })
    },
    commit: editor.getState().commitPreparedTransaction,
  })
  assert.equal(raceResult.ok, false)
  if (!raceResult.ok) assert.equal(raceResult.issue.code, 'revision_conflict')
  assert.deepEqual(editor.getState().history.present.board.collapsed, ['canvas'])

  // Undo invalidates a preview opened before undo
  const prepAfterEdit = await prepareImport(JSON.stringify(docB), {
    mode: 'replace',
    current: editor.getState().history.present,
    baseEditorRevision: editor.getState().editorRevision,
  })
  assert.equal(prepAfterEdit.ok, true)
  if (!prepAfterEdit.ok) return

  editor.getState().back()
  const staleAfterUndo = await executeImportCommit(prepAfterEdit.prepared, {
    getCurrent: () => ({
      documentId: editor.getState().history.present.metadata.id,
      editorRevision: editor.getState().editorRevision,
      snapshot: { ...editor.getState().history.present, viewport: editor.getState().viewport },
    }),
    backupBeforeReplace: async () => {},
    commit: editor.getState().commitPreparedTransaction,
  })
  assert.equal(staleAfterUndo.ok, false)
  if (!staleAfterUndo.ok) assert.equal(staleAfterUndo.issue.code, 'revision_conflict')

  // Redo also invalidates a preview opened at the undone state
  const prepAtUndone = await prepareImport(JSON.stringify(docB), {
    mode: 'replace',
    current: editor.getState().history.present,
    baseEditorRevision: editor.getState().editorRevision,
  })
  assert.equal(prepAtUndone.ok, true)
  if (!prepAtUndone.ok) return
  editor.getState().forward()
  const staleAfterRedo = await executeImportCommit(prepAtUndone.prepared, {
    getCurrent: () => ({
      documentId: editor.getState().history.present.metadata.id,
      editorRevision: editor.getState().editorRevision,
      snapshot: { ...editor.getState().history.present, viewport: editor.getState().viewport },
    }),
    backupBeforeReplace: async () => {},
    commit: editor.getState().commitPreparedTransaction,
  })
  assert.equal(staleAfterRedo.ok, false)

  // Commit valid import, set transient selection/focus in Document B, then undo back to Document A
  const freshPrep = await prepareImport(JSON.stringify(docB), {
    mode: 'replace',
    current: editor.getState().history.present,
    baseEditorRevision: editor.getState().editorRevision,
  })
  assert.equal(freshPrep.ok, true)
  if (!freshPrep.ok) return
  const ok = await executeImportCommit(freshPrep.prepared, {
    getCurrent: () => ({
      documentId: editor.getState().history.present.metadata.id,
      editorRevision: editor.getState().editorRevision,
      snapshot: { ...editor.getState().history.present, viewport: editor.getState().viewport },
    }),
    backupBeforeReplace: async () => {},
    commit: editor.getState().commitPreparedTransaction,
  })
  assert.equal(ok.ok, true)
  editor.setState({
    selected: ['workspace'],
    focus: { kind: 'edge', id: 'model-schema' },
    inspector: true,
    routing: 'model-schema',
    source: 'canvas',
  })

  // Undo across document identity boundary clears transient selection/focus/inspector/routing/source
  editor.getState().back()
  assert.equal(editor.getState().history.present.metadata.id, sampleMeta.id)
  assert.deepEqual(editor.getState().selected, [])
  assert.equal(editor.getState().focus, null)
  assert.equal(editor.getState().inspector, false)
  assert.equal(editor.getState().routing, null)
  assert.equal(editor.getState().source, null)
})
