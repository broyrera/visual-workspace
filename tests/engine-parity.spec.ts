import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { compileExchange, createMetadata, evaluateTransaction, type TransactionRequest } from '@visual-workspace/document-engine'

test('browser prepare and commit match the Node evaluator for a mixed canvas', async ({ page }) => {
  const family = JSON.parse(await readFile(new URL('../examples/semantic/family-device-management.json', import.meta.url), 'utf8'))
  const library = JSON.parse(await readFile(new URL('../examples/semantic/library-study.json', import.meta.url), 'utf8'))
  const mixed = await compileExchange({
    ...family,
    entities: [...family.entities, { id: 'parity-root', kind: 'mindmap', title: 'Implementation', position: { x: 2800, y: 0 } }],
  }, { mode: 'replace' })
  if (!mixed.ok) throw new Error(JSON.stringify(mixed.issues))
  const appended = await compileExchange(library, { mode: 'append', existingDocument: mixed.board })
  if (!appended.ok) throw new Error(JSON.stringify(appended.issues))
  const timestamp = '2026-12-17T00:10:00Z'
  const snapshot = {
    board: appended.board,
    metadata: createMetadata('Mixed board', 'parity-doc', '2026-12-17T00:00:00Z'),
    editorRevision: 'rev-1',
    viewport: { x: 0, y: 0, zoom: 1 },
  }
  const transaction: TransactionRequest = {
    actor: 'system',
    commands: [
      { type: 'createNode', parent: 'parity-root', title: 'Review policy', position: { x: 3100, y: 0 } },
      { type: 'updateEntity', id: 'remote-controls', changes: { kind: 'semantic', data: { title: 'Family policy controls' } } },
    ],
  }
  let serial = 0
  const expected = await evaluateTransaction(snapshot, transaction, {
    actor: 'system', now: () => timestamp, nextId: () => `parity-${++serial}`,
  })
  if (!expected.ok) throw new Error(JSON.stringify(expected.issues))

  await page.goto('/')
  const browser = await page.evaluate(async ({ snapshot, transaction, timestamp, path }) => {
    const engine = await import(path) as typeof import('@visual-workspace/document-engine')
    let serial = 0
    const prepared = await engine.prepareTransaction(snapshot, transaction, {
      actor: 'system', now: () => timestamp, nextId: () => `parity-${++serial}`,
    })
    if (!prepared.ok) throw new Error(JSON.stringify(prepared.issues))
    let candidate: { board: typeof snapshot.board; metadata: typeof snapshot.metadata } | undefined
    const commitResult = await engine.commitTransaction(prepared.prepared, {
      getCurrent: () => ({
        documentId: snapshot.metadata.id, editorRevision: snapshot.editorRevision, activeInteraction: null, snapshot,
      }),
      commit: (_id, _revision, next) => {
        candidate = next
        return { ok: true, editorRevision: 'rev-2' }
      },
    })
    if (!commitResult.ok || !candidate) throw new Error(JSON.stringify(commitResult))
    return {
      ...candidate, diff: prepared.prepared.diff, affectedIds: prepared.prepared.affectedIds,
      createdIds: prepared.prepared.createdIds, warnings: prepared.prepared.warnings,
      requiresBackup: prepared.prepared.requiresBackup, isNoOp: prepared.prepared.diff.isNoOp,
      fingerprint: await engine.computeBoardFingerprint(candidate.board),
    }
  }, { snapshot, transaction, timestamp, path: '/packages/document-engine/src/index.ts' })
  expect(browser).toEqual(JSON.parse(JSON.stringify(expected.candidate)))
})
