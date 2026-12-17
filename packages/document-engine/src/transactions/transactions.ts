import { validateBoard, type Board, type DocumentMetadata, type DocumentSnapshot, type Viewport } from '../domain/domain.ts'
import {
  defaultCommandContext,
  type CommandExecutionContext,
  type InteractionKind,
  type PreparedTransaction,
  type PrepareTransactionResult,
  type TransactionCommitResult,
  type TransactionRequest,
} from '../commands/command-types.ts'
import { evaluateCandidate } from './evaluation.ts'
export { canonicalDeepEqual, computeTransactionDiff, evaluateTransaction, type TransactionCandidate } from './evaluation.ts'

interface InternalPrepared {
  candidateState: { board: Board; metadata: DocumentMetadata }
  nextViewport?: Viewport
  requiresBackup: boolean
  consumed: boolean
}

const preparedRegistry = new WeakMap<PreparedTransaction, InternalPrepared>()

export async function prepareTransaction(
  snapshot: DocumentSnapshot & { editorRevision: string },
  request: TransactionRequest,
  context: CommandExecutionContext = { ...defaultCommandContext, actor: request.actor },
): Promise<PrepareTransactionResult> {
  const evaluated = await evaluateCandidate(snapshot, request, context)
  if (!evaluated.ok) return evaluated
  const { nextState: validatedState, diff, requiresBackup, affectedIds, createdIds, warnings } = evaluated.value

  const handle: PreparedTransaction = Object.freeze({
    handleId: context.nextId(),
    actor: request.actor,
    baseDocumentId: snapshot.metadata.id,
    baseEditorRevision: snapshot.editorRevision,
    ...(request.baseFingerprint !== undefined ? { baseFingerprint: request.baseFingerprint } : {}),
    requiresBackup,
    commandCount: request.commands.length,
    affectedIds: Object.freeze(affectedIds) as string[],
    createdIds: Object.freeze(createdIds) as string[],
    diff,
    warnings: Object.freeze(warnings) as string[],
  })

  preparedRegistry.set(handle, {
    candidateState: validatedState,
    nextViewport: request.nextViewport ? { ...request.nextViewport } : undefined,
    requiresBackup,
    consumed: false,
  })

  return { ok: true, prepared: handle }
}

export async function commitTransaction(
  prepared: PreparedTransaction,
  deps: {
    getCurrent: () => {
      documentId: string
      editorRevision: string
      activeInteraction: InteractionKind | null
      snapshot: DocumentSnapshot
    }
    backupBeforeReplace?: (snapshot: DocumentSnapshot) => Promise<void>
    commit: (
      expectedDocumentId: string,
      expectedEditorRevision: string,
      next: { board: Board; metadata: DocumentMetadata },
      nextViewport?: Viewport,
      options?: { allowDuringInteraction?: boolean; isNoOp?: boolean },
    ) => { ok: true; editorRevision: string } | { ok: false; code: 'revision_conflict' | 'interaction_active' }
    allowDuringInteraction?: boolean
    generateTransactionId?: () => string
  },
): Promise<TransactionCommitResult> {
  const internal = preparedRegistry.get(prepared)
  if (!internal || internal.consumed) {
    return {
      ok: false,
      issues: [{
        code: 'invalid_precondition',
        path: 'prepared',
        message: 'Prepared transaction handle is invalid or has already been committed.',
      }],
    }
  }

  const current = deps.getCurrent()
  if (current.activeInteraction && !deps.allowDuringInteraction) {
    return {
      ok: false,
      issues: [{
        code: 'interaction_active',
        path: 'interaction',
        message: `Cannot commit transaction while a ${current.activeInteraction} interaction is in progress.`,
      }],
    }
  }
  if (current.documentId !== prepared.baseDocumentId || current.editorRevision !== prepared.baseEditorRevision) {
    return {
      ok: false,
      issues: [{
        code: 'revision_conflict',
        path: 'revision',
        message: 'The active document changed while previewing. Refresh the preview before applying.',
      }],
    }
  }

  if (prepared.diff.isNoOp && !internal.nextViewport) {
    internal.consumed = true
    return {
      ok: true,
      transactionId: (deps.generateTransactionId ?? (() => crypto.randomUUID()))(),
      documentId: current.documentId,
      previousEditorRevision: current.editorRevision,
      editorRevision: current.editorRevision,
      affectedIds: [],
      createdIds: [],
      diff: prepared.diff,
    }
  }

  const revalidated = validateBoard(internal.candidateState.board)
  if (!revalidated.ok) return { ok: false, issues: revalidated.issues }

  if (internal.requiresBackup) {
    if (!deps.backupBeforeReplace) {
      return {
        ok: false,
        issues: [{
          code: 'backup_failed',
          path: 'backup',
          message: 'Replacement aborted because no backup handler was provided.',
        }],
      }
    }
    try {
      await deps.backupBeforeReplace(current.snapshot)
    } catch (error) {
      return {
        ok: false,
        issues: [{
          code: 'backup_failed',
          path: 'backup',
          message: `Replacement aborted because backup failed: ${error instanceof Error ? error.message : 'unknown error'}`,
        }],
      }
    }
  }

  const committed = deps.commit(
    prepared.baseDocumentId,
    prepared.baseEditorRevision,
    { board: revalidated.board, metadata: internal.candidateState.metadata },
    internal.nextViewport,
    { allowDuringInteraction: deps.allowDuringInteraction, isNoOp: prepared.diff.isNoOp },
  )

  if (!committed.ok) {
    return {
      ok: false,
      issues: [{
        code: committed.code,
        path: committed.code === 'interaction_active' ? 'interaction' : 'revision',
        message: committed.code === 'interaction_active'
          ? 'Cannot commit transaction while an active interaction is in progress.'
          : 'The active document changed during preparation or backup. Refresh and try again.',
      }],
    }
  }

  internal.consumed = true
  return {
    ok: true,
    transactionId: (deps.generateTransactionId ?? (() => crypto.randomUUID()))(),
    documentId: internal.candidateState.metadata.id,
    previousEditorRevision: prepared.baseEditorRevision,
    editorRevision: committed.editorRevision,
    affectedIds: prepared.affectedIds,
    createdIds: prepared.createdIds,
    diff: prepared.diff,
  }
}
