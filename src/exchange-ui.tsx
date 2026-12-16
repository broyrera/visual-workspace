import { useEffect, useRef, useState } from 'react'
import { Copy, Download, FileUp } from 'lucide-react'
import { Dialog } from './editor-ui'
import type { Board, DocumentMetadata, DocumentSnapshot, ValidationIssue, Viewport } from './domain'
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

export type ExchangeTab = 'export' | 'import' | 'context'

function downloadJson(filename: string, payload: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2) + '\n'], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function slug(title: string) {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'visual-workspace'
}

export function ExchangeDialog({
  initialTab,
  snapshot,
  editorRevision,
  selectedNodeIds,
  getCurrent,
  backupBeforeReplace,
  commitImport,
  onImported,
  close,
}: {
  initialTab: ExchangeTab
  snapshot: DocumentSnapshot
  editorRevision: string
  selectedNodeIds: string[]
  getCurrent: () => { documentId: string; editorRevision: string; snapshot: DocumentSnapshot }
  backupBeforeReplace: (current: DocumentSnapshot) => Promise<void>
  commitImport: (expectedDocumentId: string, expectedEditorRevision: string, next: DocumentState, viewport?: Viewport) => boolean
  onImported: (mode: 'replace' | 'append', viewport?: Viewport) => void
  close: () => void
}) {
  const [tab, setTab] = useState<ExchangeTab>(initialTab)
  const [fingerprint, setFingerprint] = useState('')
  const [statusMessage, setStatusMessage] = useState('')

  // Import state
  const [mode, setMode] = useState<'append' | 'replace'>('append')
  const [rawJson, setRawJson] = useState('')
  const [busy, setBusy] = useState(false)
  const [issues, setIssues] = useState<ValidationIssue[]>([])
  const [prepared, setPrepared] = useState<PreparedImport | null>(null)
  const prepareAbort = useRef<AbortController | null>(null)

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
        commit: commitImport,
      })
      if (!result.ok) {
        setIssues([result.issue])
        return
      }
      onImported(prepared.mode, prepared.nextViewport)
      close()
    } finally {
      setBusy(false)
    }
  }

  async function handleExportFull() {
    const payload = await exportDocument(snapshot)
    downloadJson(`${slug(snapshot.metadata.title)}.document.json`, payload)
    setStatusMessage('Full document JSON downloaded.')
  }

  function handleExportCompact() {
    const payload = exportCompactExchange(snapshot.board, snapshot.metadata)
    downloadJson(`${slug(snapshot.metadata.title)}.exchange.json`, payload)
    setStatusMessage('Compact AI exchange JSON downloaded.')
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

  return <Dialog title="Import & Export" close={close}>
    <div className="exchange-tabs" role="tablist" aria-label="Interoperability actions">
      <button type="button" role="tab" aria-selected={tab === 'export'} className={tab === 'export' ? 'primary' : ''}
        onClick={() => setTab('export')}>Export</button>
      <button type="button" role="tab" aria-selected={tab === 'import'} className={tab === 'import' ? 'primary' : ''}
        onClick={() => setTab('import')}>Import</button>
      <button type="button" role="tab" aria-selected={tab === 'context'} className={tab === 'context' ? 'primary' : ''}
        onClick={() => setTab('context')}>Context</button>
    </div>

    {tab === 'export' && <div className="exchange-section">
      <dl className="meta-summary">
        <div><dt>Title</dt><dd>{meta.title}</dd></div>
        <div><dt>Document ID</dt><dd className="mono">{meta.id}</dd></div>
        <div><dt>Revision</dt><dd className="mono">{editorRevision}</dd></div>
        <div><dt>Fingerprint</dt><dd className="mono" title={fingerprint}>{fingerprint ? `${fingerprint.slice(0, 16)}…` : 'Computing…'}</dd></div>
        <div><dt>Content</dt><dd>{board.nodes.length} nodes · {board.connections.length} links · {board.strokes.length} strokes</dd></div>
      </dl>
      <div className="dialog-actions">
        <button type="button" className="primary" onClick={() => void handleExportFull()}>
          <Download size={14} /> Export full JSON
        </button>
        <button type="button" onClick={handleExportCompact}>
          <Download size={14} /> Export compact AI JSON
        </button>
      </div>
      <p className="exchange-hint">
        Full JSON is a lossless backup (positions, routing, notes, strokes, collapse, open notes, and viewport).
        Compact JSON omits strokes and manual routing geometry for AI editing.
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
