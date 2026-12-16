import { computeBoardFingerprint, hierarchy, validateBoard, type Board, type DocumentMetadata, type DocumentSnapshot, type Link, type Point, type Viewport } from './domain.ts'
import { executeCommand } from './commands.ts'
import {
  defaultCommandContext,
  type CommandExecutionContext, type DocumentCommand,
  type InteractionKind, type PreparedTransaction, type PrepareTransactionResult,
  type TransactionCommitResult, type TransactionDiff, type TransactionRequest,
} from './command-types.ts'

interface InternalPrepared {
  candidateState: { board: Board; metadata: DocumentMetadata }
  nextViewport?: Viewport
  requiresBackup: boolean
  consumed: boolean
}

const preparedRegistry = new WeakMap<PreparedTransaction, InternalPrepared>()

function parentMap(board: Board) {
  const parents = new Map<string, string>()
  for (const edge of board.connections) {
    if (edge.kind === 'hierarchy') parents.set(edge.target, edge.source)
  }
  return parents
}

function samePoint(a?: Point, b?: Point) {
  return a === b || (!!a && !!b && a.x === b.x && a.y === b.y)
}

function sameJson(a: unknown, b: unknown) {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

export function computeTransactionDiff(
  before: { board: Board; metadata: DocumentMetadata },
  after: { board: Board; metadata: DocumentMetadata },
  commands: DocumentCommand[] = [],
): TransactionDiff {
  const beforeNodes = new Map(before.board.nodes.map(node => [node.id, node]))
  const afterNodes = new Map(after.board.nodes.map(node => [node.id, node]))
  const beforeParents = parentMap(before.board)
  const afterParents = parentMap(after.board)
  const beforeCollapsed = new Set(before.board.collapsed)
  const afterCollapsed = new Set(after.board.collapsed)

  const addedNodes: TransactionDiff['addedNodes'] = []
  const modifiedNodes: TransactionDiff['modifiedNodes'] = []
  const deletedNodes: TransactionDiff['deletedNodes'] = []
  const reparentedNodes: TransactionDiff['reparentedNodes'] = []
  const touchedNodeIds = new Set<string>()

  for (const node of after.board.nodes) {
    const prev = beforeNodes.get(node.id)
    const nextParent = afterParents.get(node.id)
    if (!prev) {
      addedNodes.push({ id: node.id, title: node.title, ...(nextParent ? { parent: nextParent } : {}), position: node.position })
      touchedNodeIds.add(node.id)
      continue
    }
    const prevParent = beforeParents.get(node.id)
    if (prevParent !== nextParent) {
      reparentedNodes.push({
        id: node.id,
        title: node.title,
        ...(prevParent ? { fromParent: prevParent } : {}),
        ...(nextParent ? { toParent: nextParent } : {}),
      })
      touchedNodeIds.add(node.id)
    }

    const changedFields: string[] = []
    const beforeFields: Record<string, unknown> = {}
    const afterFields: Record<string, unknown> = {}
    if (prev.title !== node.title) {
      changedFields.push('title'); beforeFields.title = prev.title; afterFields.title = node.title
    }
    if (prev.notes !== node.notes) {
      changedFields.push('notes'); beforeFields.notes = prev.notes ?? null; afterFields.notes = node.notes ?? null
    }
    if (prev.tone !== node.tone) {
      changedFields.push('tone'); beforeFields.tone = prev.tone; afterFields.tone = node.tone
    }
    if (prev.color !== node.color) {
      changedFields.push('color'); beforeFields.color = prev.color ?? null; afterFields.color = node.color ?? null
    }
    if (!samePoint(prev.position, node.position)) {
      changedFields.push('position'); beforeFields.position = prev.position; afterFields.position = node.position
    }
    if (beforeCollapsed.has(node.id) !== afterCollapsed.has(node.id)) {
      changedFields.push('collapsed'); beforeFields.collapsed = beforeCollapsed.has(node.id); afterFields.collapsed = afterCollapsed.has(node.id)
    }
    if (changedFields.length) {
      modifiedNodes.push({ id: node.id, title: node.title, changedFields, before: beforeFields, after: afterFields })
      touchedNodeIds.add(node.id)
    }
  }

  for (const prev of before.board.nodes) {
    if (!afterNodes.has(prev.id)) {
      const prevParent = beforeParents.get(prev.id)
      deletedNodes.push({ id: prev.id, title: prev.title, ...(prevParent ? { parent: prevParent } : {}) })
      if (prevParent && afterNodes.has(prevParent)) touchedNodeIds.add(prevParent)
    }
  }

  const beforeLinks = new Map<string, Link>(before.board.connections.map(edge => [edge.id, edge]))
  const afterLinks = new Map<string, Link>(after.board.connections.map(edge => [edge.id, edge]))
  const beforeOpenNotes = new Set(before.board.openNotes)
  const afterOpenNotes = new Set(after.board.openNotes)

  const addedConnections: TransactionDiff['addedConnections'] = []
  const modifiedConnections: TransactionDiff['modifiedConnections'] = []
  const deletedConnections: TransactionDiff['deletedConnections'] = []

  for (const edge of after.board.connections) {
    const prev = beforeLinks.get(edge.id)
    if (!prev) {
      addedConnections.push({ id: edge.id, kind: edge.kind, source: edge.source, target: edge.target, title: edge.title })
      continue
    }
    const changedFields: string[] = []
    const beforeFields: Record<string, unknown> = {}
    const afterFields: Record<string, unknown> = {}
    if (prev.source !== edge.source) {
      changedFields.push('source'); beforeFields.source = prev.source; afterFields.source = edge.source
    }
    if (prev.target !== edge.target) {
      changedFields.push('target'); beforeFields.target = prev.target; afterFields.target = edge.target
    }
    if (prev.title !== edge.title) {
      changedFields.push('title'); beforeFields.title = prev.title; afterFields.title = edge.title
    }
    if (prev.notes !== edge.notes) {
      changedFields.push('notes'); beforeFields.notes = prev.notes; afterFields.notes = edge.notes
    }
    if (prev.category !== edge.category) {
      changedFields.push('category'); beforeFields.category = prev.category; afterFields.category = edge.category
    }
    if (!sameJson(prev.style, edge.style)) {
      changedFields.push('style'); beforeFields.style = prev.style; afterFields.style = edge.style
    }
    if (!sameJson(prev.geometry, edge.geometry)) {
      changedFields.push('geometry'); beforeFields.geometry = prev.geometry ?? null; afterFields.geometry = edge.geometry ?? null
    }
    if (beforeOpenNotes.has(edge.id) !== afterOpenNotes.has(edge.id)) {
      changedFields.push('openNote'); beforeFields.openNote = beforeOpenNotes.has(edge.id); afterFields.openNote = afterOpenNotes.has(edge.id)
    }
    if (changedFields.length) {
      modifiedConnections.push({ id: edge.id, kind: edge.kind, title: edge.title, changedFields, before: beforeFields, after: afterFields })
    }
  }

  for (const prev of before.board.connections) {
    if (!afterLinks.has(prev.id)) {
      deletedConnections.push({ id: prev.id, kind: prev.kind, source: prev.source, target: prev.target, title: prev.title })
    }
  }

  const beforeStrokes = new Map(before.board.strokes.map(stroke => [stroke.id, stroke]))
  const afterStrokes = new Map(after.board.strokes.map(stroke => [stroke.id, stroke]))
  const addedStrokes: string[] = []
  const modifiedStrokes: string[] = []
  const deletedStrokes: string[] = []

  for (const stroke of after.board.strokes) {
    const prev = beforeStrokes.get(stroke.id)
    if (!prev) addedStrokes.push(stroke.id)
    else if (!samePoint(prev.position, stroke.position) || prev.width !== stroke.width || prev.height !== stroke.height) {
      modifiedStrokes.push(stroke.id)
    }
  }
  for (const stroke of before.board.strokes) {
    if (!afterStrokes.has(stroke.id)) deletedStrokes.push(stroke.id)
  }

  const metadataChanges = before.metadata.title !== after.metadata.title
    ? { titleBefore: before.metadata.title, titleAfter: after.metadata.title }
    : undefined

  // Compute topmost surviving ancestor/root for touched nodes.
  const afterGraph = hierarchy(after.board)
  const subtreeRoots = new Set<string>()
  for (const id of touchedNodeIds) {
    let root = id
    const seen = new Set<string>()
    while (afterGraph.parents.has(root) && !seen.has(root)) {
      seen.add(root)
      root = afterGraph.parents.get(root)!
    }
    subtreeRoots.add(root)
  }

  const destructiveOperations: TransactionDiff['destructiveOperations'] = []
  if (commands.some(cmd => cmd.type === 'replaceDocument')) {
    destructiveOperations.push({
      kind: 'replace_document',
      summary: `Replaces the active board (${before.board.nodes.length} nodes) with ${after.board.nodes.length} imported nodes`,
      count: before.board.nodes.length,
    })
  } else {
    if (deletedNodes.length) {
      destructiveOperations.push({
        kind: 'delete_nodes',
        summary: `Deletes ${deletedNodes.length} node(s)`,
        count: deletedNodes.length,
      })
    }
    if (deletedConnections.length) {
      destructiveOperations.push({
        kind: 'delete_connections',
        summary: `Deletes ${deletedConnections.length} connection(s)`,
        count: deletedConnections.length,
      })
    }
    if (deletedStrokes.length) {
      destructiveOperations.push({
        kind: 'delete_strokes',
        summary: `Deletes ${deletedStrokes.length} stroke(s)`,
        count: deletedStrokes.length,
      })
    }
  }

  const siblingOrderChanged =
    before.board.connections.length === after.board.connections.length &&
    before.board.connections.some((edge, index) => edge.id !== after.board.connections[index]?.id)

  const isNoOp =
    !addedNodes.length &&
    !modifiedNodes.length &&
    !deletedNodes.length &&
    !reparentedNodes.length &&
    !addedConnections.length &&
    !modifiedConnections.length &&
    !deletedConnections.length &&
    !addedStrokes.length &&
    !modifiedStrokes.length &&
    !deletedStrokes.length &&
    !metadataChanges &&
    !siblingOrderChanged &&
    before.metadata.id === after.metadata.id

  return {
    isNoOp,
    addedNodes,
    modifiedNodes,
    deletedNodes,
    reparentedNodes,
    addedConnections,
    modifiedConnections,
    deletedConnections,
    addedStrokes,
    modifiedStrokes,
    deletedStrokes,
    ...(metadataChanges ? { metadataChanges } : {}),
    affectedSubtrees: [...subtreeRoots],
    destructiveOperations,
  }
}

export async function prepareTransaction(
  snapshot: DocumentSnapshot & { editorRevision: string },
  request: TransactionRequest,
  context: CommandExecutionContext = { ...defaultCommandContext, actor: request.actor },
): Promise<PrepareTransactionResult> {
  if (request.baseMetadataTitle !== undefined && snapshot.metadata.title !== request.baseMetadataTitle) {
    return {
      ok: false,
      issues: [{
        code: 'metadata_conflict',
        path: 'baseMetadata.title',
        message: `Document title changed from "${request.baseMetadataTitle}" to "${snapshot.metadata.title}"`,
      }],
    }
  }

  if (request.baseFingerprint !== undefined) {
    const actual = await computeBoardFingerprint(snapshot.board)
    if (actual !== request.baseFingerprint) {
      return {
        ok: false,
        issues: [{
          code: 'fingerprint_conflict',
          path: 'baseFingerprint',
          message: `Board content has changed since fingerprint ${request.baseFingerprint.slice(0, 12)}…`,
        }],
      }
    }
  }

  const baseState = { board: snapshot.board, metadata: snapshot.metadata }
  let candidate = baseState
  const affectedSet = new Set<string>()
  const createdSet = new Set<string>()

  for (let i = 0; i < request.commands.length; i++) {
    const command = request.commands[i]
    const result = executeCommand(candidate, command, context)
    if (!result.ok) {
      return {
        ok: false,
        issues: result.issues.map(item => ({ ...item, operationIndex: i })),
      }
    }
    candidate = result.nextState
    for (const id of result.affectedIds) affectedSet.add(id)
    for (const id of result.createdIds) createdSet.add(id)
  }

  const finalValidation = validateBoard(candidate.board)
  if (!finalValidation.ok) {
    return { ok: false, issues: finalValidation.issues }
  }
  const validatedState = { board: finalValidation.board, metadata: candidate.metadata }
  const diff = computeTransactionDiff(baseState, validatedState, request.commands)

  const handle: PreparedTransaction = Object.freeze({
    handleId: context.nextId(),
    actor: request.actor,
    baseDocumentId: snapshot.metadata.id,
    baseEditorRevision: snapshot.editorRevision,
    ...(request.baseFingerprint !== undefined ? { baseFingerprint: request.baseFingerprint } : {}),
    requiresBackup: !!request.requiresBackup,
    commandCount: request.commands.length,
    affectedIds: Object.freeze([...affectedSet]) as string[],
    createdIds: Object.freeze([...createdSet]) as string[],
    diff: Object.freeze(diff),
    warnings: Object.freeze([...(request.warnings ?? [])]) as string[],
  })

  preparedRegistry.set(handle, {
    candidateState: validatedState,
    nextViewport: request.nextViewport,
    requiresBackup: !!request.requiresBackup,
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
