import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { isEffectiveHidden, isEffectiveLocked } from './connector.ts'
import { createEditor } from './editor-state.ts'
import { createMetadata, computeBoardFingerprint, validateBoard, type Board } from './domain.ts'
import { createSemanticEntity, type SemanticEntity } from './entities.ts'
import { compileExchange, exportCompactExchange, exportContext, exportDocument, prepareImport } from './exchange.ts'
import { getConnectionAnchor, getEntityBounds } from './geometry.ts'
import { preparePatchTransaction } from './patch.ts'

const table = (id: string, x: number) => createSemanticEntity('erd-table', id, { x, y: 0 }, {
  name: id,
  columns: [
    { id: 'key', name: 'id', dataType: 'uuid', nullable: false, primaryKey: true },
    { id: 'description', name: 'description', dataType: 'text', nullable: true },
  ],
})

test('stable column ports follow reordering and resizing, and linked columns cannot be removed', () => {
  const source = table('source', 0)
  const target = table('target', 600)
  const board: Board = { version: 4, entities: [source, target], connections: [], collapsed: [], openNotes: [] }
  const metadata = createMetadata('ERD board', 'erd-doc')
  const editor = createEditor(board, metadata, { x: 0, y: 0, zoom: 1 })
  const { dispatchCommand, back, forward } = editor.getState()
  const semantic = () => editor.getState().history.present.board.entities[0] as SemanticEntity
  const anchor = { mode: 'port', portId: 'key' } as const
  const row = () => getConnectionAnchor(semantic(), getEntityBounds(semantic()), target.position, anchor)
  assert.equal(dispatchCommand({
    type: 'createConnection', id: 'fk', kind: 'relation', source: source.id, target: target.id,
    sourceAnchor: anchor, targetAnchor: anchor,
    semantics: { type: 'foreign_key', databaseKind: 'foreign-key', cardinality: { source: 'zero-or-many', target: 'one' } },
  }).ok, true)
  const columns = source.data.columns as Array<Record<string, unknown>>
  const original = row()
  assert.equal(dispatchCommand({
    type: 'updateEntity', id: source.id, changes: { kind: 'semantic', data: {
      columns: [columns[1], { ...columns[0], name: 'renamed' }],
    } },
  }).ok, true)
  assert.ok(row().y > original.y)
  assert.equal(dispatchCommand({
    type: 'resizeEntity', id: source.id, size: { width: 430, height: 174 },
  }).ok, true)
  assert.equal(row().x, 430)
  assert.equal(dispatchCommand({
    type: 'updateEntity', id: source.id, changes: { kind: 'semantic', data: { columns: [columns[1]] } },
  }).ok, false)
  assert.equal((semantic().data.columns as unknown[]).length, 2)
  back()
  back()
  assert.deepEqual(row(), original)
  forward()
  assert.equal((semantic().data.columns as Array<{ name: string }>)[1].name, 'renamed')
})

test('mixed semantic examples round-trip and semantic patches remain atomic', async () => {
  for (const name of ['family-device-management', 'library-study']) {
    const input = JSON.parse(await readFile(new URL(`../examples/semantic/${name}.json`, import.meta.url), 'utf8'))
    const compiled = await compileExchange(input, { mode: 'replace' })
    assert.ok(compiled.ok, JSON.stringify(compiled))
    const metadata = createMetadata(compiled.title, `doc-${name}`)
    const board = compiled.board
    const viewport = { x: 0, y: 0, zoom: 1 }
    const snapshot = { board, metadata, viewport }
    const imported = await compileExchange(exportCompactExchange(board, metadata, { includePositions: true }), { mode: 'replace' })
    assert.ok(imported.ok, JSON.stringify(imported))
    const semantic = (input: Board) => input.entities.filter(entity => entity.kind === 'semantic')
    assert.deepEqual(semantic(imported.board), semantic(board))
    const context = await exportContext(board, metadata, { scope: 'board' })
    assert.deepEqual(context.entities.map(entity => entity.data), semantic(board).map(entity => entity.data))
    const backup = await exportDocument(snapshot)
    const prepared = await prepareImport(JSON.stringify(backup), { current: snapshot, mode: 'replace', baseEditorRevision: 'r1' })
    assert.ok(prepared.ok, JSON.stringify(prepared))
    const changedVersion = { ...board, entities: [{ ...semantic(board)[0], schemaVersion: 99 }, ...board.entities.slice(1)] }
    assert.equal(validateBoard(changedVersion).ok, false)
    const first = semantic(board)[0]
    const patch = {
      version: 2, format: 'visual-workspace-patch', documentId: metadata.id,
      baseFingerprint: await computeBoardFingerprint(board),
      operations: [
        { op: 'entity.update', id: first.id, changes: { kind: 'semantic', data: { title: 'Updated title' } } },
        { op: 'entity.update', id: first.id, changes: { kind: 'semantic', data: { title: false } } },
      ],
    }
    const result = await preparePatchTransaction(patch, { ...snapshot, editorRevision: 'r1' })
    assert.equal(result.ok, false)
    assert.notEqual(first.data.title, 'Updated title')
  }
})

test('semantic entities inherit group visibility and lock without joining structural hierarchy', () => {
  const first = createSemanticEntity('feature', 'feature', { x: 0, y: 0 })
  const second = createSemanticEntity('task', 'task', { x: 350, y: 0 })
  const board: Board = { version: 4, entities: [first, second], connections: [], collapsed: [], openNotes: [] }
  const editor = createEditor(board, createMetadata(), { x: 0, y: 0, zoom: 1 })
  const { dispatchCommand, back } = editor.getState()
  assert.equal(dispatchCommand({ type: 'createConnection', kind: 'hierarchy', source: first.id, target: second.id }).ok, false)
  assert.equal(dispatchCommand({ type: 'groupEntities', id: 'group', ids: [first.id, second.id] }).ok, true)
  assert.equal(dispatchCommand({ type: 'setCompositionFlags', ids: ['group'], locked: true, hidden: true }).ok, true)
  const entities = () => new Map(editor.getState().history.present.board.entities.map(entity => [entity.id, entity]))
  assert.equal(isEffectiveLocked(first.id, entities()), true)
  assert.equal(isEffectiveHidden(first.id, entities()), true)
  const update = { type: 'updateEntity', id: first.id, changes: { kind: 'semantic', data: { title: 'Updated feature' } } } as const
  assert.equal(dispatchCommand(update).ok, false)
  back()
  assert.equal(isEffectiveHidden(first.id, entities()), false)
  assert.equal(dispatchCommand(update).ok, true)
})
