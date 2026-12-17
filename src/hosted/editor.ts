import type { CommandExecutionContext, DocumentCommand } from '../command-types'
import { sha256SyncHex } from '../crypto-compat'
import type { Viewport } from '../domain'
import { createEditor } from '../editor-state'
import { ApiError, api, documentPath, type HostedDocument, type MutationResult } from './api'
import { cacheDocument, clearDraft, documentScope, saveDraft, type Draft } from './cache'

export type HostedStatus = 'Saving…' | 'Saved to workspace' | 'Offline · draft pending' |
  'Conflict · draft pending' | 'Save paused · draft pending' | 'Draft storage unavailable' | 'Read only'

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
  const readOnly = initial.role === 'viewer' || !!initial.archivedAt
  const draftId = crypto.randomUUID()
  const scope = documentScope(accountId, initial)
  const pending: Draft['pending'] = []
  let canonical = initial
  let blocked = false
  let confirmationRequired = false
  let running = false
  let detached = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let draftWrites = Promise.resolve()

  const status = (label: HostedStatus, message?: string) => { if (!detached) report(label, message) }

  function draft(): Draft {
    const current = editor.getState()
    return {
      id: draftId, scope, baseRevision: canonical.revision,
      snapshot: { ...current.history.present, viewport: current.viewport },
      pending: pending.map(item => ({ ...item })), updatedAt: Date.now(),
    }
  }

  function persistDraft() {
    const record = draft()
    const write = draftWrites.catch(() => undefined).then(() =>
      record.pending.length ? saveDraft(record).then(() => undefined) : clearDraft(draftId))
    draftWrites = write
    void write.catch(() => status('Draft storage unavailable', 'Download the recovery copy to keep your draft.'))
    return write
  }

  async function flush() {
    clearTimeout(timer)
    if (running || blocked || !pending.length) return
    running = true
    try {
      while (pending.length && !blocked) {
        status('Saving…')
        const item = pending[0]
        item.expectedRevision ??= canonical.revision
        await persistDraft()
        const saved = await api<MutationResult>(documentPath(initial.id) + '/mutations', 'POST', item)
        canonical = saved.document
        pending.shift()
        void cacheDocument(accountId, canonical).catch(() => undefined)
        if (!pending.length) {
          const current = editor.getState()
          original.commitPreparedTransaction(initial.id, current.editorRevision, {
            board: canonical.board, metadata: canonical.metadata,
          }, undefined, { allowDuringInteraction: true })
          editor.setState(state => ({ history: { present: state.history.present, past: [], future: [] } }))
        }
        await persistDraft()
      }
      status('Saved to workspace')
    } catch (error) {
      if (error instanceof ApiError) {
        const conflict = error.code === 'revision_conflict'
        confirmationRequired = error.code === 'confirmation_required'
        blocked = error.status < 500 && error.status !== 429
        status(conflict ? 'Conflict · draft pending' : 'Save paused · draft pending', error.message)
      } else if (error instanceof TypeError || error instanceof DOMException && ['TimeoutError', 'AbortError'].includes(error.name)) {
        status('Offline · draft pending', 'The server could not be reached. Retry when connected.')
      } else {
        status('Draft storage unavailable', 'Download the recovery copy before leaving.')
      }
    } finally {
      running = false
    }
  }

  function retry() {
    if (confirmationRequired && window.confirm('Apply these destructive changes to the hosted document?')) {
      pending[0] = { ...pending[0], confirmDestructive: true }
      confirmationRequired = false
      blocked = false
    }
    void flush()
  }

  function prepare(commands: DocumentCommand[]) {
    if (readOnly || blocked || pending.length >= 256) {
      const message = readOnly ? 'This hosted document is read only.' :
        blocked ? 'Resolve the paused save or recover the draft before editing.' : 'Wait for the pending saves to finish.'
      return { ok: false as const, issues: [{ code: 'invalid_precondition' as const, path: 'commands', message }] }
    }
    const destructive = commands.some(command => command.type === 'deleteEntities' || command.type === 'deleteConnections' ||
      command.type === 'deleteNodes' || command.type === 'deleteStrokes')
    if (destructive && !window.confirm('Delete the selected items from this hosted document?')) {
      return { ok: false as const, issues: [{ code: 'invalid_precondition' as const, path: 'commands', message: 'Deletion cancelled.' }] }
    }
    const clientMutationId = crypto.randomUUID()
    return { ok: true as const, item: { clientMutationId, commands, confirmDestructive: destructive },
      context: previewContext(initial.id, accountId, clientMutationId) }
  }

  function enqueue(item: Draft['pending'][number]) {
    pending.push(item)
    void persistDraft().catch(() => undefined)
    status('Saving…')
    clearTimeout(timer)
    timer = setTimeout(() => void flush(), 120)
  }

  editor.setState({
    dispatchCommand: (command, options) => {
      const prep = prepare([command])
      if (!prep.ok) return prep
      const previous = editor.getState().history.present
      const result = original.dispatchCommand(command, { ...options, coalesce: true, context: prep.context })
      if (result.ok && result.nextState !== previous) enqueue(prep.item)
      return result
    },
    dispatchTransaction: (commands, options) => {
      const prep = prepare(commands)
      if (!prep.ok) return prep
      const previous = editor.getState().history.present
      const result = original.dispatchTransaction(commands, { ...options, context: prep.context })
      if (result.ok && result.nextState !== previous) {
        editor.setState(state => ({ history: { present: state.history.present, past: [], future: [] } }))
        enqueue(prep.item)
      }
      return result
    },
    commitPreparedTransaction: () => ({ ok: false, code: 'revision_conflict' }),
    back: () => undefined,
    forward: () => undefined,
  })

  return {
    editor, draft, retry, readOnly, flush,
    get revision() { return canonical.revision },
    get hasDraft() { return pending.length > 0 },
    get canRetry() { return pending.length > 0 && (!blocked || confirmationRequired) },
    attach() {
      detached = false
      const online = () => { void flush() }
      window.addEventListener('online', online)
      return () => {
        detached = true
        window.removeEventListener('online', online)
        void flush()
      }
    },
  }
}
