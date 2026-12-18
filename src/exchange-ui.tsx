import { useEffect, useRef, useState } from 'react'
import { Copy, Download, FileUp } from 'lucide-react'
import { Dialog } from './editor-ui'
import type { Board, DocumentMetadata, DocumentSnapshot, ValidationIssue, Viewport } from './domain'
import type {
  CommandIssue, InteractionKind, PreparedTransaction, TransactionDiff,
} from './command-types'
import type { DocumentState } from './editor-state'
import {
  computeBoardFingerprint,
  executeImportCommit,
  exportCompactExchange,
  exportContext,
  exportDocument,
  prepareImport,
  type ContextScope,
  type PreparedImport,
} from './exchange'
import { browserElkLayoutProvider } from './layout'
import { preparePatchTransaction } from './patch'
import { commitTransaction } from './transactions'
import { renderBoardSvg, RenderScopeError } from '@visual-workspace/document-engine/render/svg-render'
import { useResolvedTheme, type ResolvedTheme } from './theme'

export type ExchangeTab = 'export' | 'import' | 'patch' | 'context'

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function downloadJson(filename: string, payload: unknown) {
  downloadBlob(filename, new Blob([JSON.stringify(payload, null, 2) + '\n'], { type: 'application/json' }))
}

async function svgToPngBlob(svg: string, width: number, height: number): Promise<Blob> {
  const scale = width * 2 <= 4096 && height * 2 <= 4096 ? 2 : 1
  const outW = Math.max(1, Math.round(width * scale))
  const outH = Math.max(1, Math.round(height * scale))
  const svgUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image()
      image.onload = () => resolve(image)
      image.onerror = () => reject(new Error('Could not render SVG into an image.'))
      image.src = svgUrl
    })
    const canvas = document.createElement('canvas')
    canvas.width = outW
    canvas.height = outH
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas 2D context is unavailable.')
    ctx.drawImage(img, 0, 0, outW, outH)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => {
        if (blob) resolve(blob)
        else reject(new Error('Could not encode PNG image.'))
      }, 'image/png')
    })
  } finally {
    URL.revokeObjectURL(svgUrl)
  }
}

function slug(title: string) {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'visual-workspace'
}

function DiffPreview({ diff }: { diff: TransactionDiff }) {
  if (diff.isNoOp) {
    return <div className="exchange-preview" aria-label="Patch preview">
      <p><strong>No-op patch</strong> · Candidate document matches the active board.</p>
    </div>
  }
  return <div className="exchange-preview" aria-label="Patch preview">
    <p>
      <strong>Changes ready</strong> · +{diff.addedEntities.length} / ~{diff.modifiedEntities.length} / -{diff.deletedEntities.length} items ·
      {' '}+{diff.addedConnections.length} / ~{diff.modifiedConnections.length} / -{diff.deletedConnections.length} links
    </p>
    {diff.metadataChanges && <p className="diff-line">
      Title: <span className="diff-before">{diff.metadataChanges.titleBefore}</span> →{' '}
      <span className="diff-after">{diff.metadataChanges.titleAfter}</span>
    </p>}
    {diff.reparentedNodes.map(item => <p key={`rep-${item.id}`} className="diff-line">
      Reparent <strong>{item.title}</strong>: {item.fromParent ?? 'root'} → {item.toParent ?? 'root'}
    </p>)}
    {diff.modifiedEntities.map(item => <p key={`mod-e-${item.id}`} className="diff-line">
      Update {item.kind} <strong>{item.title || item.id}</strong> ({item.changedFields.join(', ')})
    </p>)}
    {diff.modifiedConnections.map(item => <p key={`mod-c-${item.id}`} className="diff-line">
      Update {item.kind} <strong>{item.title || item.id}</strong> ({item.changedFields.join(', ')})
    </p>)}
    {diff.affectedSubtrees.length > 0 && <p className="exchange-hint">
      Affected subtree roots: {diff.affectedSubtrees.join(', ')}
    </p>}
    {diff.destructiveOperations.length > 0 && <ul className="exchange-issues destructive-list" aria-label="Destructive operations">
      {diff.destructiveOperations.map((item, index) => <li key={index}>
        <strong>Destructive:</strong> {item.summary}
      </li>)}
    </ul>}
  </div>
}

export function ExchangeDialog({
  initialTab,
  exportOnly,
  onExportFull,
  snapshot,
  editorRevision,
  selectedNodeIds,
  getCurrent,
  backupBeforeReplace,
  commitPreparedTransaction,
  onApplied,
  close,
}: {
  initialTab: ExchangeTab
  exportOnly?: boolean
  onExportFull?: () => Promise<void>
  snapshot: DocumentSnapshot
  editorRevision: string
  selectedNodeIds: string[]
  getCurrent: () => {
    documentId: string
    editorRevision: string
    activeInteraction: InteractionKind | null
    snapshot: DocumentSnapshot
  }
  backupBeforeReplace: (current: DocumentSnapshot) => Promise<void>
  commitPreparedTransaction: (
    expectedDocumentId: string,
    expectedEditorRevision: string,
    next: DocumentState,
    viewport?: Viewport,
    options?: { allowDuringInteraction?: boolean; isNoOp?: boolean; clearSelection?: boolean },
  ) => { ok: true; editorRevision: string } | { ok: false; code: 'revision_conflict' | 'interaction_active' }
  onApplied: (message: string, viewport?: Viewport) => void
  close: () => void
}) {
  const resolvedTheme = useResolvedTheme()
  const [tab, setTab] = useState<ExchangeTab>(initialTab)
  const [fingerprint, setFingerprint] = useState('')
  const [statusMessage, setStatusMessage] = useState('')
  const [exportError, setExportError] = useState('')
  const [exportTheme, setExportTheme] = useState<ResolvedTheme>(resolvedTheme)
  const [exportBackground, setExportBackground] = useState(true)

  // Import state
  const [mode, setMode] = useState<'append' | 'replace'>('append')
  const [rawJson, setRawJson] = useState('')
  const [busy, setBusy] = useState(false)
  const [issues, setIssues] = useState<ValidationIssue[]>([])
  const [prepared, setPrepared] = useState<PreparedImport | null>(null)
  const prepareAbort = useRef<AbortController | null>(null)

  // Patch state
  const [patchText, setPatchText] = useState('')
  const [patchIssues, setPatchIssues] = useState<CommandIssue[]>([])
  const [preparedPatch, setPreparedPatch] = useState<PreparedTransaction | null>(null)

  // Context export state
  const [scope, setScope] = useState<ContextScope>(selectedNodeIds.length ? 'subtree' : 'board')
  const [includeNotes, setIncludeNotes] = useState(true)
  const [includeGeometry, setIncludeGeometry] = useState(false)
  const [contextPreview, setContextPreview] = useState('')

  useEffect(() => {
    let active = true
    void computeBoardFingerprint(snapshot.board).then(hash => {
      if (active) setFingerprint(hash)
    })
    return () => { active = false }
  }, [snapshot.board])

  useEffect(() => () => { prepareAbort.current?.abort() }, [])

  useEffect(() => {
    if (tab !== 'context') return
    let active = true
    void exportContext(snapshot.board, snapshot.metadata, {
      scope,
      focusIds: selectedNodeIds,
      includeNotes,
      includeGeometry,
    }).then(ctx => {
      if (active) setContextPreview(JSON.stringify(ctx, null, 2))
    })
    return () => { active = false }
  }, [tab, snapshot.board, snapshot.metadata, scope, selectedNodeIds, includeNotes, includeGeometry])

  const isStale = !!prepared && (
    prepared.baseDocumentId !== snapshot.metadata.id ||
    prepared.baseEditorRevision !== editorRevision
  )
  const isPatchStale = !!preparedPatch && (
    preparedPatch.baseDocumentId !== snapshot.metadata.id ||
    preparedPatch.baseEditorRevision !== editorRevision
  )

  async function runPreview(sourceText = rawJson, nextMode = mode) {
    if (!sourceText.trim()) {
      setIssues([{ code: 'invalid_json', path: 'root', message: 'Paste JSON or choose a file to preview.' }])
      setPrepared(null)
      return
    }
    prepareAbort.current?.abort()
    const controller = new AbortController()
    prepareAbort.current = controller
    setBusy(true)
    setStatusMessage('')
    try {
      const current = getCurrent()
      const result = await prepareImport(sourceText, {
        mode: nextMode,
        current: { board: current.snapshot.board, metadata: current.snapshot.metadata },
        baseEditorRevision: current.editorRevision,
        layoutProvider: browserElkLayoutProvider,
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      if (!result.ok) {
        setIssues(result.issues)
        setPrepared(null)
      } else {
        setIssues([])
        setPrepared(result.prepared)
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setIssues([{
          code: 'schema_error',
          path: 'root',
          message: error instanceof Error ? error.message : 'Failed to prepare import',
        }])
        setPrepared(null)
      }
    } finally {
      if (prepareAbort.current === controller) setBusy(false)
    }
  }

  async function applyImport() {
    if (!prepared || isStale) return
    setBusy(true)
    setIssues([])
    try {
      const result = await executeImportCommit(prepared, {
        getCurrent,
        backupBeforeReplace,
        commit: (docId, rev, next, vp, opts) =>
          commitPreparedTransaction(docId, rev, next, vp, { ...opts, clearSelection: true }),
      })
      if (!result.ok) {
        setIssues([result.issue])
        return
      }
      onApplied(
        prepared.mode === 'replace' ? 'Board replaced from import' : 'Imported items appended to board',
        prepared.nextViewport,
      )
      close()
    } finally {
      setBusy(false)
    }
  }

  async function runPatchPreview(sourceText = patchText) {
    if (!sourceText.trim()) {
      setPatchIssues([{ code: 'invalid_json', path: 'root', message: 'Paste patch JSON or choose a patch file to preview.' }])
      setPreparedPatch(null)
      return
    }
    setBusy(true)
    setStatusMessage('')
    try {
      const current = getCurrent()
      const res = await preparePatchTransaction(sourceText, {
        ...current.snapshot,
        editorRevision: current.editorRevision,
      })
      if (!res.ok) {
        setPatchIssues(res.issues)
        setPreparedPatch(null)
      } else {
        setPatchIssues([])
        setPreparedPatch(res.prepared)
      }
    } finally {
      setBusy(false)
    }
  }

  async function applyPatch() {
    if (!preparedPatch || isPatchStale) return
    setBusy(true)
    setPatchIssues([])
    try {
      const res = await commitTransaction(preparedPatch, {
        getCurrent,
        backupBeforeReplace,
        commit: (docId, rev, next, vp, opts) =>
          commitPreparedTransaction(docId, rev, next, vp, { ...opts, clearSelection: false }),
      })
      if (!res.ok) {
        setPatchIssues(res.issues)
        return
      }
      onApplied(res.diff.isNoOp ? 'Patch had no changes' : `Patch applied (${preparedPatch.commandCount} operations)`)
      close()
    } finally {
      setBusy(false)
    }
  }

  async function handleExportFull() {
    if (onExportFull) return onExportFull()
    const payload = await exportDocument(snapshot)
    downloadJson(`${slug(snapshot.metadata.title)}.document.json`, payload)
    setStatusMessage('Full document JSON downloaded.')
  }

  function handleExportCompact() {
    const payload = exportCompactExchange(snapshot.board, snapshot.metadata)
    downloadJson(`${slug(snapshot.metadata.title)}.exchange.json`, payload)
    setExportError('')
    setStatusMessage('Compact AI exchange JSON downloaded.')
  }

  function handleExportSvg() {
    setExportError('')
    try {
      const rendered = renderBoardSvg(snapshot.board, {
        scope: 'board',
        theme: exportTheme,
        background: exportBackground,
      })
      downloadBlob(`${slug(snapshot.metadata.title)}.svg`, new Blob([rendered.svg], { type: 'image/svg+xml;charset=utf-8' }))
      setStatusMessage(`SVG downloaded (${exportTheme} theme).`)
    } catch (error) {
      setExportError(error instanceof RenderScopeError ? error.message : 'Failed to export SVG.')
    }
  }

  async function handleExportPng() {
    setExportError('')
    try {
      const rendered = renderBoardSvg(snapshot.board, {
        scope: 'board',
        theme: exportTheme,
        background: exportBackground,
      })
      const blob = await svgToPngBlob(rendered.svg, rendered.metadata.width, rendered.metadata.height)
      downloadBlob(`${slug(snapshot.metadata.title)}.png`, blob)
      setStatusMessage(`PNG downloaded (${exportTheme} theme).`)
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Failed to export PNG.')
    }
  }

  async function handleCopyContext() {
    const text = contextPreview || JSON.stringify(
      await exportContext(snapshot.board, snapshot.metadata, {
        scope,
        focusIds: selectedNodeIds,
        includeNotes,
        includeGeometry,
      }),
      null,
      2,
    )
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      setStatusMessage('Context JSON copied to clipboard.')
    } else {
      downloadJson(`${slug(snapshot.metadata.title)}.context.json`, JSON.parse(text))
      setStatusMessage('Clipboard unavailable; context JSON downloaded.')
    }
  }

  const meta: DocumentMetadata = snapshot.metadata
  const board: Board = snapshot.board

  return <Dialog title={exportOnly ? "Export document" : "Import, Export & Patch"} close={close}>
    <div className="exchange-tabs" role="tablist" aria-label="Interoperability actions">
      <button type="button" role="tab" aria-selected={tab === 'export'} className={tab === 'export' ? 'primary' : ''}
        onClick={() => setTab('export')}>Export</button>
      {!exportOnly && <><button type="button" role="tab" aria-selected={tab === 'import'} className={tab === 'import' ? 'primary' : ''}
        onClick={() => setTab('import')}>Import</button>
      <button type="button" role="tab" aria-selected={tab === 'patch'} className={tab === 'patch' ? 'primary' : ''}
        onClick={() => setTab('patch')}>Patch</button></>}
      <button type="button" role="tab" aria-selected={tab === 'context'} className={tab === 'context' ? 'primary' : ''}
        onClick={() => setTab('context')}>Context</button>
    </div>

    {tab === 'export' && <div className="exchange-section">
      <dl className="meta-summary">
        <div><dt>Title</dt><dd>{meta.title}</dd></div>
        <div><dt>Document ID</dt><dd className="mono">{meta.id}</dd></div>
        <div><dt>Revision</dt><dd className="mono">{editorRevision}</dd></div>
        <div><dt>Fingerprint</dt><dd className="mono" title={fingerprint}>{fingerprint ? `${fingerprint.slice(0, 16)}…` : 'Computing…'}</dd></div>
        <div><dt>Content</dt><dd>{board.entities.filter(e => e.kind !== 'freehand').length} items · {board.connections.length} links · {board.entities.filter(e => e.kind === 'freehand').length} strokes</dd></div>
      </dl>
      <div className="fields">
        <label>Image export theme
          <select aria-label="Image export theme" value={exportTheme} onChange={event => setExportTheme(event.target.value as ResolvedTheme)}>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        <div className="checkbox-stack">
          <label className="inline-check">
            <input type="checkbox" checked={exportBackground} onChange={event => setExportBackground(event.target.checked)} />
            Include background
          </label>
        </div>
      </div>
      <div className="dialog-actions">
        <button type="button" className="primary" onClick={() => void handleExportFull()}>
          <Download size={14} /> Export full JSON
        </button>
        <button type="button" onClick={handleExportCompact}>
          <Download size={14} /> Export compact AI JSON
        </button>
        <button type="button" onClick={handleExportSvg}>
          <Download size={14} /> Export SVG
        </button>
        <button type="button" onClick={() => void handleExportPng()}>
          <Download size={14} /> Export PNG
        </button>
      </div>
      {exportError && <p className="exchange-issues" role="alert">{exportError}</p>}
      <p className="exchange-hint">
        Full JSON is a lossless backup (positions, routing, notes, strokes, collapse, open notes, and viewport).
        Compact JSON omits strokes and manual routing geometry for AI editing. SVG and PNG render using the chosen theme.
      </p>
    </div>}

    {tab === 'import' && <div className="exchange-section">
      <div className="fields">
        <label>Import mode
          <select value={mode} onChange={event => {
            const nextMode = event.target.value as 'append' | 'replace'
            setMode(nextMode)
            if (rawJson.trim()) void runPreview(rawJson, nextMode)
          }}>
            <option value="append">Append to active board</option>
            <option value="replace">Replace active board (backs up first)</option>
          </select>
        </label>
        <label className="file-picker">Load JSON file
          <input type="file" accept=".json,application/json" onChange={event => {
            const file = event.target.files?.[0]
            if (!file) return
            void file.text().then(text => {
              setRawJson(text)
              void runPreview(text, mode)
            })
          }} />
        </label>
      </div>
      <label>JSON payload (full document or compact exchange)
        <textarea rows={7} value={rawJson} placeholder='Paste "visual-workspace" or "visual-workspace-document" JSON…'
          onChange={event => {
            setRawJson(event.target.value)
            setPrepared(null)
            setIssues([])
          }} />
      </label>
      <div className="dialog-actions">
        <button type="button" disabled={busy || !rawJson.trim()} onClick={() => void runPreview()}>
          <FileUp size={14} /> {busy ? 'Validating…' : 'Preview import'}
        </button>
        {prepared && <button type="button" className="primary" disabled={busy || isStale} onClick={() => void applyImport()}>
          {mode === 'replace' ? 'Backup & replace board' : 'Append to board'}
        </button>}
      </div>

      {isStale && <div className="exchange-alert warning" role="alert">
        The active board changed while this preview was open.
        <button type="button" onClick={() => void runPreview()}>Refresh preview</button>
      </div>}

      {issues.length > 0 && <ul className="exchange-issues" role="alert" aria-label="Import validation errors">
        {issues.map((issue, index) => <li key={index}>
          <strong>{issue.code}</strong> ({issue.path}): {issue.message}
        </li>)}
      </ul>}

      {prepared && <div className="exchange-preview" aria-label="Import preview">
        <p>
          <strong>Preview ready</strong> · {prepared.sourceFormat} ({prepared.mode})
        </p>
        <p>
          Adding {prepared.summary.addedNodes} nodes, {prepared.summary.addedConnections} links, {prepared.summary.addedStrokes} strokes
          {' '}→ total {prepared.summary.totalNodes} nodes.
        </p>
        {prepared.warnings.length > 0 && <ul className="exchange-warnings">
          {prepared.warnings.map((warning, index) => <li key={index}>{warning.message}</li>)}
        </ul>}
      </div>}
    </div>}

    {tab === 'patch' && <div className="exchange-section">
      <label className="file-picker">Load patch JSON file
        <input type="file" accept=".json,application/json" onChange={event => {
          const file = event.target.files?.[0]
          if (!file) return
          void file.text().then(text => {
            setPatchText(text)
            void runPatchPreview(text)
          })
        }} />
      </label>
      <label>Patch JSON (`visual-workspace-patch` v1)
        <textarea rows={7} value={patchText} placeholder='Paste "visual-workspace-patch" JSON…'
          onChange={event => {
            setPatchText(event.target.value)
            setPreparedPatch(null)
            setPatchIssues([])
          }} />
      </label>
      <div className="dialog-actions">
        <button type="button" disabled={busy || !patchText.trim()} onClick={() => void runPatchPreview()}>
          <FileUp size={14} /> {busy ? 'Validating…' : 'Preview patch'}
        </button>
        {preparedPatch && <button type="button" className="primary" disabled={busy || isPatchStale} onClick={() => void applyPatch()}>
          Apply patch
        </button>}
        <button type="button" onClick={close}>Cancel</button>
      </div>

      {isPatchStale && <div className="exchange-alert warning" role="alert">
        The active board changed while this patch preview was open.
        <button type="button" onClick={() => void runPatchPreview()}>Refresh preview</button>
      </div>}

      {patchIssues.length > 0 && <ul className="exchange-issues" role="alert" aria-label="Patch validation errors">
        {patchIssues.map((issue, index) => <li key={index}>
          <strong>{issue.code}</strong> ({issue.operationIndex !== undefined ? `op[${issue.operationIndex}] · ` : ''}{issue.path}): {issue.message}
        </li>)}
      </ul>}

      {preparedPatch && <DiffPreview diff={preparedPatch.diff} />}
    </div>}

    {tab === 'context' && <div className="exchange-section">
      <div className="fields">
        <label>Scope
          <select value={scope} onChange={event => setScope(event.target.value as ContextScope)}>
            <option value="board">Entire board</option>
            <option value="selection" disabled={!selectedNodeIds.length}>Selected nodes ({selectedNodeIds.length})</option>
            <option value="subtree" disabled={!selectedNodeIds.length}>Selected subtree</option>
            <option value="neighborhood" disabled={!selectedNodeIds.length}>Focused neighborhood (1-hop)</option>
          </select>
        </label>
        <div className="checkbox-stack">
          <label className="inline-check">
            <input type="checkbox" checked={includeNotes} onChange={event => setIncludeNotes(event.target.checked)} />
            Include notes
          </label>
          <label className="inline-check">
            <input type="checkbox" checked={includeGeometry} onChange={event => setIncludeGeometry(event.target.checked)} />
            Include geometry
          </label>
        </div>
      </div>
      <label>Scoped context JSON
        <textarea readOnly rows={8} value={contextPreview} />
      </label>
      <div className="dialog-actions">
        <button type="button" className="primary" onClick={() => void handleCopyContext()}>
          <Copy size={14} /> Copy context JSON
        </button>
      </div>
    </div>}

    {statusMessage && <p className="exchange-status" role="status">{statusMessage}</p>}
  </Dialog>
}
