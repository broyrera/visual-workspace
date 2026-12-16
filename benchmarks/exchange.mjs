import { performance } from 'node:perf_hooks'
import { chromium } from 'playwright'
import { createMetadata, documentSchema, validateBoard } from '../src/domain.ts'
import { createEditor } from '../src/editor-state.ts'
import { createNodeElkLayoutProvider } from '../src/elk-node.ts'
import {
  compactExchangeSchema, compileExchange, computeBoardFingerprint,
  executeImportCommit, exportCompactExchange, exportDocument,
  fullDocumentExportSchema, prepareImport,
} from '../src/exchange.ts'
import { benchmarkBoard, mixedBenchmarkBoard } from './fixture.mjs'

const round = value => Math.round(value * 10) / 10
const sizes = (process.env.BENCH_SIZES ?? '100,1000,5000').split(',').map(Number)
const baseUrl = process.env.BENCH_URL
const mixed = process.env.BENCH_MIXED === '1'
const boardFor = mixed ? mixedBenchmarkBoard : benchmarkBoard
const baseElk = createNodeElkLayoutProvider()

for (const count of sizes) {
  const board = boardFor(count, Math.round(count * 0.3))
  const meta = createMetadata(`Benchmark ${count}`, '00000000-0000-4000-8000-000000000999', '2026-12-16T00:00:00.000Z')
  const fullPayload = await exportDocument({ metadata: meta, board, viewport: { x: 110, y: -175, zoom: 0.7 } })
  const fullRaw = JSON.stringify(fullPayload)
  const compactPayload = exportCompactExchange(board, meta)
  const compactRaw = JSON.stringify(compactPayload)

  const tParse0 = performance.now()
  const parsedFull = JSON.parse(fullRaw)
  const parsedCompact = JSON.parse(compactRaw)
  const jsonParseFullMs = round(performance.now() - tParse0)

  const tSchema0 = performance.now()
  const schemaOk = fullDocumentExportSchema.safeParse(parsedFull).success &&
    documentSchema.safeParse(parsedFull.document).success &&
    compactExchangeSchema.safeParse(parsedCompact).success
  const schemaValidationMs = round(performance.now() - tSchema0)

  const tSemantic0 = performance.now()
  const semanticOk = validateBoard(parsedFull.document).ok
  const semanticValidationMs = round(performance.now() - tSemantic0)

  const tFp0 = performance.now()
  await computeBoardFingerprint(board)
  const fingerprintMs = round(performance.now() - tFp0)

  let layoutMs = 0
  const timedElk = {
    async compute(b, req, dims, sig) {
      const s = performance.now()
      const res = await baseElk.compute(b, req, dims, sig)
      layoutMs = round(performance.now() - s)
      return res
    },
  }
  const tCompile0 = performance.now()
  const compiled = await compileExchange(parsedCompact, { mode: 'replace', layoutProvider: timedElk })
  const compactCompileTotalMs = round(performance.now() - tCompile0)

  const editor = createEditor(board, meta, { x: 0, y: 0, zoom: 1 })
  const prepared = await prepareImport(fullRaw, {
    mode: 'replace',
    current: editor.getState().history.present,
    baseEditorRevision: editor.getState().editorRevision,
  })
  let importCommitMs = 0
  if (prepared.ok) {
    const tCommit0 = performance.now()
    await executeImportCommit(prepared.prepared, {
      getCurrent: () => ({
        documentId: editor.getState().history.present.metadata.id,
        editorRevision: editor.getState().editorRevision,
        activeInteraction: editor.getState().activeInteraction,
        snapshot: { ...editor.getState().history.present, viewport: editor.getState().viewport },
      }),
      backupBeforeReplace: async () => {},
      commit: editor.getState().commitPreparedTransaction,
    })
    importCommitMs = round(performance.now() - tCommit0)
  }

  const row = {
    nodes: count,
    relations: Math.round(count * 0.3),
    schemaOk,
    semanticOk,
    compiledOk: compiled.ok,
    fullBytes: fullRaw.length,
    compactBytes: compactRaw.length,
    jsonParseMs: jsonParseFullMs,
    schemaValidationMs,
    semanticValidationMs,
    fingerprintMs,
    layoutMs,
    compactCompileTotalMs,
    importCommitMs,
  }

  if (baseUrl) {
    const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE })
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await page.goto(baseUrl, { timeout: 30000 })
      await page.getByText('Saved locally', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Import / Export' }).click()
      await page.getByRole('tab', { name: 'Import' }).click()
      await page.getByLabel('Import mode').selectOption('replace')
      await page.getByLabel(/JSON payload/).fill(fullRaw)
      await page.getByRole('button', { name: 'Preview import' }).click()
      await page.getByLabel('Import preview').waitFor()
      const start = performance.now()
      await page.getByRole('button', { name: 'Backup & replace board' }).click()
      await page.locator('.board-info').filter({ hasText: `${count} nodes` }).waitFor({ timeout: 30000 })
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      row.browserImportToCanvasMs = round(performance.now() - start)
      row.mountedNodes = await page.locator('.react-flow__node').count()
      row.domElements = await page.evaluate(() => document.querySelectorAll('*').length)
    } finally {
      await browser.close()
    }
  }

  console.log(JSON.stringify(row))
}
