import { buildTransitionCommands } from '../commands.ts'
import type { CommandExecutionContext, DocumentCommand } from '../command-types.ts'
import { sha256SyncHex } from '../crypto-compat.ts'
import type { DocumentSnapshot, DocumentState, Viewport } from '../domain.ts'
import { createEditor } from '../editor-state.ts'
import { canonicalDeepEqual } from '../transactions.ts'
import { ApiError, api, documentPath, type CommandMutation, type HostedDocument, type MutationResult } from './api.ts'
import { createCollaboration } from './collaboration.ts'

export type HostedStatus = 'Saving…' | 'Saved to workspace' | 'Offline · unsaved changes' |
  'Conflict · unsaved changes' | 'Save paused · unsaved changes' | 'Read only' | 'Access revoked'

type PendingMutation = Omit<CommandMutation, 'expectedRevision'> & { expectedRevision?: string }
type HistoryEntry = { before: DocumentState; after: DocumentState }
export type UnsavedDraft = { baseRevision: string; snapshot: DocumentSnapshot; pending: PendingMutation[] }

const encoder = new TextEncoder()
const sha = (input: string) => sha256SyncHex(encoder.encode(input))

// Match the worker's trusted ID derivation for commands that allocate IDs during optimistic editing.
function previewContext(documentId: string, actorId: string, mutationId: string): CommandExecutionContext {
  const seed = sha([documentId, actorId, mutationId].join(':'))
  let counter = 0
  const timestamp = new Date().toISOString()
  return { actor: 'system', now: () => timestamp, nextId: () => {
    const hex = sha(JSON.stringify([seed, ++counter]))
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
  } }
}

export function createHostedEditor(
  initial: HostedDocument, accountId: string, viewport: Viewport, report: (status: HostedStatus, message?: string) => void,
) {
  const editor = createEditor(initial.board, initial.metadata, viewport)
  const original = editor.getState()
  let readOnly = initial.role === 'viewer' || !!initial.archivedAt
  let revoked = false
  const pending: PendingMutation[] = []
  const HISTORY_LIMIT = 50
  const undoStack: HistoryEntry[] = []
  const redoStack: HistoryEntry[] = []
  let canonical = initial
  let blocked = false
  let confirmationRequired = false
  let running = false
  let detached = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let latestRevision = BigInt(initial.revision)
  let resyncRequested = false
  let fetching = false
  let canvasHeld = false
  let needsApply = false
  let syncTimer: ReturnType<typeof setTimeout> | undefined

  const status = (label: HostedStatus, message?: string) => { if (!detached) report(label, message) }

  function syncHistoryStacks() {
    editor.setState(state => ({
      history: {
        past: undoStack.map(entry => entry.before),
        present: state.history.present,
        future: redoStack.map(entry => entry.after),
      },
    }))
  }

  function recordHistory(before: DocumentState, after: DocumentState, coalesce: boolean) {
    if (coalesce && undoStack.length > 0) {
      undoStack[undoStack.length - 1] = { before: undoStack[undoStack.length - 1].before, after }
    } else {
      undoStack.push({ before, after })
      if (undoStack.length > HISTORY_LIMIT) undoStack.shift()
    }
    redoStack.length = 0
  }

  function applyCanonical() {
    if (!needsApply || revoked || pending.length || canvasHeld || editor.getState().activeInteraction) return
    needsApply = false
    const current = editor.getState()
    const nextSnapshot: DocumentState = { board: canonical.board, metadata: canonical.metadata }
    const sameContent =
      canonicalDeepEqual(current.history.present.board, nextSnapshot.board) &&
      current.history.present.metadata.id === nextSnapshot.metadata.id &&
      current.history.present.metadata.title === nextSnapshot.metadata.title
    if (sameContent) {
      editor.setState(() => ({
        history: {
          past: undoStack.map(entry => entry.before),
          present: nextSnapshot,
          future: redoStack.map(entry => entry.after),
        },
      }))
      return
    }
    original.commitPreparedTransaction(initial.id, current.editorRevision, nextSnapshot)
    syncHistoryStacks()
  }

  function setAccess(value: boolean) {
    if (readOnly === value || revoked) return
    readOnly = value
    if (pending.length) status('Save paused · unsaved changes', value ? 'Your access changed. Download the unsaved document before leaving.' : 'Editing is available. Retry your pending changes.')
    else status(value ? 'Read only' : 'Saved to workspace')
  }

  function observeRevision(value: string) {
    const revision = BigInt(value)
    if (revision > latestRevision) latestRevision = revision
  }

  function synchronize() {
    applyCanonical()
    if (detached || revoked || fetching || running || pending.length || canvasHeld || editor.getState().activeInteraction ||
        !resyncRequested && latestRevision <= BigInt(canonical.revision)) return
    clearTimeout(syncTimer)
    syncTimer = undefined
    fetching = true
    resyncRequested = false
    void api<HostedDocument>(documentPath(initial.id)).then(doc => {
      if (detached || revoked) return
      setAccess(doc.role === 'viewer' || !!doc.archivedAt)
      if (running || pending.length || canvasHeld || editor.getState().activeInteraction) {
        resyncRequested = true
        return
      }
      if (BigInt(doc.revision) > BigInt(canonical.revision)) {
        canonical = doc
        needsApply = true
        applyCanonical()
      }
    }).catch(error => {
      if (detached || revoked) return
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
        collaboration.revoke(error.status === 401 ? 'session_expired' : 'document_unavailable')
        return
      }
      resyncRequested = true
      syncTimer = setTimeout(() => { syncTimer = undefined; synchronize() }, 2_000)
    }).finally(() => {
      fetching = false
      if (syncTimer === undefined) synchronize()
    })
  }

  const collaboration = createCollaboration(initial.id, {
    access(access) {
      setAccess(access.role === 'viewer' || !!access.archived)
      observeRevision(access.revision)
      // Every subscription follows a connection or permission change.
      resyncRequested = true
      synchronize()
      if (!blocked && !readOnly && pending.length) void flush()
    },
    commit(revision, actorId, mutationId, agentId) {
      if (!agentId && actorId === accountId && pending.some(item => item.clientMutationId === mutationId)) return
      observeRevision(revision)
      synchronize()
    },
    resync(revision) {
      if (revision) observeRevision(revision)
      resyncRequested = true
      synchronize()
    },
    revoked(code) {
      revoked = true
      readOnly = true
      status('Access revoked', code === 'session_expired' ?
        'Your session ended. Sign in again to continue.' : 'Your workspace access ended.')
    },
  })

  function draft(): UnsavedDraft {
    const current = editor.getState()
    return {
      baseRevision: canonical.revision,
      snapshot: { ...current.history.present, viewport: current.viewport },
      pending: pending.map(item => ({ ...item })),
    }
  }

  async function flush() {
    clearTimeout(timer)
    if (running || blocked || readOnly || revoked || !pending.length) return
    running = true
    try {
      while (pending.length && !blocked && !readOnly && !revoked) {
        status('Saving…')
        const item = pending[0]
        item.expectedRevision ??= canonical.revision
        const saved = await api<MutationResult>(documentPath(initial.id) + '/mutations', 'POST', item)
        if (revoked) return
        canonical = saved.document
        pending.shift()
        needsApply = true
        applyCanonical()
      }
      if (!revoked && !pending.length) status(readOnly ? 'Read only' : 'Saved to workspace')
    } catch (error) {
      if (revoked) return
      if (error instanceof ApiError) {
        if (error.status === 401 || error.status === 404) {
          collaboration.revoke(error.status === 401 ? 'session_expired' : 'document_unavailable')
          return
        }
        if (error.status === 403) {
          setAccess(true)
          return
        }
        const conflict = error.code === 'revision_conflict'
        confirmationRequired = error.code === 'confirmation_required'
        blocked = error.status < 500 && error.status !== 429
        status(conflict ? 'Conflict · unsaved changes' : 'Save paused · unsaved changes', error.message)
      } else if (error instanceof TypeError || error instanceof DOMException && ['TimeoutError', 'AbortError'].includes(error.name)) {
        status('Offline · unsaved changes', 'The server could not be reached. Retry while this tab remains open.')
      } else {
        status('Save paused · unsaved changes', 'Download the unsaved document before leaving.')
      }
    } finally {
      running = false
      synchronize()
    }
  }

  function retry(confirmDestructive = false) {
    if (confirmationRequired && confirmDestructive) {
      pending[0] = { ...pending[0], confirmDestructive: true }
      confirmationRequired = false
      blocked = false
    }
    void flush()
  }

  function prepare(commands: DocumentCommand[]) {
    if (readOnly || blocked || pending.length >= 256) {
      const message = readOnly ? 'This hosted document is read only.' :
        blocked ? 'Resolve the paused save or download the unsaved document before editing.' : 'Wait for the pending saves to finish.'
      return { ok: false as const, issues: [{ code: 'invalid_precondition' as const, path: 'commands', message }] }
    }
    const destructive = commands.some(command => command.type === 'deleteEntities' || command.type === 'deleteConnections' ||
      command.type === 'deleteNodes' || command.type === 'deleteStrokes')
    const clientMutationId = crypto.randomUUID()
    return { ok: true as const, item: { clientMutationId, commands, confirmDestructive: destructive },
      context: previewContext(initial.id, accountId, clientMutationId) }
  }

  function enqueue(item: PendingMutation) {
    pending.push(item)
    status('Saving…')
    clearTimeout(timer)
    timer = setTimeout(() => void flush(), 120)
  }

  function stepHistory(direction: 'undo' | 'redo') {
    const interaction = editor.getState().activeInteraction
    if (readOnly || revoked || blocked || pending.length >= 256 || (interaction && interaction !== 'text')) return
    const sourceStack = direction === 'undo' ? undoStack : redoStack
    const targetStack = direction === 'undo' ? redoStack : undoStack
    const entry = sourceStack[sourceStack.length - 1]
    if (!entry) return
    const from = direction === 'undo' ? entry.after : entry.before
    const to = direction === 'undo' ? entry.before : entry.after
    const commands = buildTransitionCommands(from, to)
    if (!commands.length) {
      sourceStack.pop()
      targetStack.push(entry)
      if (targetStack.length > HISTORY_LIMIT) targetStack.shift()
      syncHistoryStacks()
      return
    }
    const prep = prepare(commands)
    if (!prep.ok) return
    const previous = editor.getState().history.present
    const result = original.dispatchTransaction(commands, { context: prep.context })
    if (!result.ok) {
      status('Conflict · unsaved changes', result.issues[0]?.message ?? `Cannot ${direction} because the board changed.`)
      return
    }
    sourceStack.pop()
    targetStack.push(entry)
    if (targetStack.length > HISTORY_LIMIT) targetStack.shift()
    syncHistoryStacks()
    if (result.nextState !== previous) enqueue(prep.item)
  }

  editor.setState({
    dispatchCommand: (command, options) => {
      const prep = prepare([command])
      if (!prep.ok) return prep
      const previous = editor.getState().history.present
      const result = original.dispatchCommand(command, { ...options, context: prep.context })
      if (result.ok && result.nextState !== previous) {
        recordHistory(previous, result.nextState, Boolean(options?.coalesce))
        enqueue(prep.item)
      }
      return result
    },
    dispatchTransaction: (commands, options) => {
      const prep = prepare(commands)
      if (!prep.ok) return prep
      const previous = editor.getState().history.present
      const result = original.dispatchTransaction(commands, { ...options, context: prep.context })
      if (result.ok && result.nextState !== previous) {
        recordHistory(previous, result.nextState, false)
        enqueue(prep.item)
      }
      return result
    },
    commitPreparedTransaction: () => ({ ok: false, code: 'revision_conflict' }),
    back: () => stepHistory('undo'),
    forward: () => stepHistory('redo'),
  })

  return {
    editor, draft, retry, flush, collaboration,
    holdCanvas() { canvasHeld = true },
    get readOnly() { return readOnly },
    get revoked() { return revoked },
    get revision() { return canonical.revision },
    get hasUnsavedChanges() { return pending.length > 0 },
    get needsConfirmation() { return confirmationRequired },
    get canRetry() { return !readOnly && !revoked && pending.length > 0 && (!blocked || confirmationRequired) },
    attach() {
      detached = false
      const online = () => { void flush() }
      const stop = collaboration.start()
      const release = () => {
        if (!canvasHeld) return
        canvasHeld = false
        queueMicrotask(synchronize)
      }
      window.addEventListener('pointerup', release, true)
      window.addEventListener('pointercancel', release, true)
      window.addEventListener('blur', release)
      const unsubscribe = editor.subscribe((state, previous) => {
        if (state.selected !== previous.selected || state.activeInteraction !== previous.activeInteraction) {
          collaboration.stage({ selectedIds: state.selected.slice(0, 32).filter(id => id.length <= 200), editing: state.activeInteraction !== null })
        }
        if (previous.activeInteraction && !state.activeInteraction) synchronize()
      })
      window.addEventListener('online', online)
      return () => {
        detached = true
        clearTimeout(syncTimer)
        stop()
        unsubscribe()
        window.removeEventListener('pointerup', release, true)
        window.removeEventListener('pointercancel', release, true)
        window.removeEventListener('blur', release)
        window.removeEventListener('online', online)
        void flush()
      }
    },
  }
}
