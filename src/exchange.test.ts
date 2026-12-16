import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { z } from 'zod'
import {
  MAX_DOCUMENT_BYTES, createMetadata, toggle, validateBoard, type Board,
} from './domain.ts'
import { createEditor } from './editor-state.ts'
import { createNodeElkLayoutProvider } from './elk-node.ts'
import {
  compactExchangeSchema, compileExchange, computeBoardFingerprint, contextExportSchema,
  executeImportCommit, exportCompactExchange, exportContext, exportDocument,
  fullDocumentExportSchema, prepareImport,
} from './exchange.ts'
import type { LayoutProvider } from './layout.ts'
import { seed } from './seed.ts'

const sampleMeta = createMetadata(
  'Product foundations',
  '00000000-0000-4000-8000-000000000001',
  '2026-12-16T00:00:00.000Z',
)
const sampleViewport = { x: 40, y: -20, zoom: 0.9 }

test('canonical validator reports structured issues and allows semantic relation cycles', () => {
  const duplicate = validateBoard({
    ...seed,
    strokes: [{ id: 'workspace', position: { x: 0, y: 0 }, points: [{ x: 1, y: 1 }], width: 10, height: 10 }],
  })
  assert.equal(duplicate.ok, false)
  if (!duplicate.ok) assert.equal(duplicate.issues[0].code, 'duplicate_id')

  const badCoord = validateBoard({
    ...seed,
    nodes: [{ ...seed.nodes[0], position: { x: Number.NaN, y: 0 } }, ...seed.nodes.slice(1)],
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
    strokes: [...seed.strokes],
    connections: seed.connections.map(c => ({
      style: { arrows: c.style.arrows, width: c.style.width, color: c.style.color, routing: c.style.routing, pattern: c.style.pattern },
      category: c.category,
      notes: c.notes,
      title: c.title,
      kind: c.kind,
      target: c.target,
      source: c.source,
      id: c.id,
    })),
    nodes: seed.nodes.map(n => ({
      tone: n.tone,
      title: n.title,
      position: { y: n.position.y, x: n.position.x },
      id: n.id,
    })),
    version: 2,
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
    strokes: [{ id: 'ink-1', position: { x: 10, y: 20 }, points: [{ x: 1, y: 2 }, { x: 8, y: 9 }], width: 14, height: 14 }],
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
  assert.deepEqual(elkCompiled.board.nodes.find(n => n.id === 'r1')?.position, { x: 40, y: 50 })
  assert.ok(Number.isFinite(elkCompiled.board.nodes.find(n => n.id === 'c1')?.position.x))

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
  assert.deepEqual(fallbackCompiled.board.nodes.find(n => n.id === 'r1')?.position, { x: 40, y: 50 })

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
  assert.equal(compiled.board.nodes.length, seed.nodes.length * 2)
  assert.ok(Object.keys(compiled.idMapping).length >= seed.nodes.length)
  for (const original of seed.nodes) {
    assert.deepEqual(compiled.board.nodes.find(n => n.id === original.id)?.position, original.position)
  }
  const appendedNodes = compiled.board.nodes.slice(seed.nodes.length)
  const maxExistingX = Math.max(...seed.nodes.map(n => n.position.x + 178))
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
    commit: editor.getState().commitImport,
  })
  assert.equal(backupFail.ok, false)
  assert.equal(editor.getState().history.present.board, seed)

  // Mutating the board while preview is open triggers revision_conflict
  editor.getState().change(b => ({ ...b, openNotes: toggle(b.openNotes, 'model-schema') }))
  const staleCommit = await executeImportCommit(prep.prepared, {
    getCurrent: () => ({
      documentId: editor.getState().history.present.metadata.id,
      editorRevision: editor.getState().editorRevision,
      snapshot: { ...editor.getState().history.present, viewport: editor.getState().viewport },
    }),
    backupBeforeReplace: async () => {},
    commit: editor.getState().commitImport,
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
    commit: editor.getState().commitImport,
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
  assert.deepEqual(ctx.nodes.map(n => n.id), ['model'])
  assert.equal(ctx.nodes[0].parent, undefined)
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
  assert.deepEqual(new Set(neighborhoodCtx.nodes.map(n => n.id)), new Set(['workspace', 'model', 'schema']))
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
  ] as const

  for (const [file, schema] of schemaPairs) {
    const disk = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    const generated = z.toJSONSchema(schema) as Record<string, unknown>
    assert.deepEqual(disk.properties, generated.properties, `${file} drifted from Zod schema`)
    assert.deepEqual(disk.required, generated.required, `${file} required fields drifted`)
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
    } else {
      assert.fail(`Unknown example format in ${name}`)
    }
  }
})
