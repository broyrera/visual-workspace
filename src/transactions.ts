import {
  computeBoardFingerprint,
  getEntityText,
  hierarchy,
  validateBoard,
  type Board,
  type DocumentMetadata,
  type DocumentSnapshot,
  type Link,
  type Point,
  type Viewport,
  type VisualEntity,
} from './domain.ts'
import { executeCommand } from './commands.ts'
import {
  MAX_PATCH_OPERATIONS,
  defaultCommandContext,
  type CommandExecutionContext,
  type DocumentCommand,
  type InteractionKind,
  type PreparedTransaction,
  type PrepareTransactionResult,
  type TransactionCommitResult,
  type TransactionDiff,
  type TransactionRequest,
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

export function canonicalDeepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return (a === 0 && b === 0) || Object.is(a, b)
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (!canonicalDeepEqual(a[i], b[i])) return false
    }
    return true
  }
  const objA = a as Record<string, unknown>
  const objB = b as Record<string, unknown>
  const keysA = Object.keys(objA).filter(k => objA[k] !== undefined)
  const keysB = Object.keys(objB).filter(k => objB[k] !== undefined)
  if (keysA.length !== keysB.length) return false
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(objB, key)) return false
    if (!canonicalDeepEqual(objA[key], objB[key])) return false
  }
  return true
}

function cloneAndFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    return Object.freeze(value.map(item => cloneAndFreeze(item))) as unknown as T
  }
  const src = value as Record<string, unknown>
  const copy: Record<string, unknown> = {}
  for (const key of Object.keys(src)) {
    const entry = src[key]
    if (entry !== undefined) {
      Object.defineProperty(copy, key, {
        value: cloneAndFreeze(entry),
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
  }
  return Object.freeze(copy) as T
}

function diffEntityFields(
  prev: VisualEntity,
  next: VisualEntity,
  wasCollapsed: boolean,
  isCollapsed: boolean,
): { changedFields: string[]; before: Record<string, unknown>; after: Record<string, unknown> } {
  const changedFields: string[] = []
  const before: Record<string, unknown> = {}
  const after: Record<string, unknown> = {}
  const recordField = (field: string, prevVal: unknown, nextVal: unknown) => {
    changedFields.push(field)
    before[field] = prevVal
    after[field] = nextVal
  }

  if (prev.kind !== 'line' && next.kind !== 'line') {
    if (!samePoint(prev.position, next.position)) {
      recordField('position', prev.position, next.position)
    }
  }
  if (prev.parentId !== next.parentId) recordField('parentId', prev.parentId ?? null, next.parentId ?? null)
  if (Boolean(prev.locked) !== Boolean(next.locked)) recordField('locked', Boolean(prev.locked), Boolean(next.locked))
  if (Boolean(prev.hidden) !== Boolean(next.hidden)) recordField('hidden', Boolean(prev.hidden), Boolean(next.hidden))
  if (prev.kind !== next.kind) {
    recordField('kind', prev.kind, next.kind)
    return { changedFields, before, after }
  }

  if ('size' in prev && 'size' in next && !canonicalDeepEqual(prev.size, next.size)) {
    recordField('size', prev.size, next.size)
  }

  switch (prev.kind) {
    case 'mindmap': {
      const curr = next as typeof prev
      if (prev.title !== curr.title) recordField('title', prev.title, curr.title)
      if (prev.notes !== curr.notes) recordField('notes', prev.notes ?? null, curr.notes ?? null)
      if (prev.tone !== curr.tone) recordField('tone', prev.tone, curr.tone)
      if (prev.color !== curr.color) recordField('color', prev.color ?? null, curr.color ?? null)
      if (wasCollapsed !== isCollapsed) recordField('collapsed', wasCollapsed, isCollapsed)
      break
    }
    case 'shape': {
      const curr = next as typeof prev
      if (prev.shape !== curr.shape) recordField('shape', prev.shape, curr.shape)
      if (prev.text !== curr.text) recordField('text', prev.text ?? null, curr.text ?? null)
      if (prev.notes !== curr.notes) recordField('notes', prev.notes ?? null, curr.notes ?? null)
      if (!canonicalDeepEqual(prev.style, curr.style)) recordField('style', prev.style, curr.style)
      break
    }
    case 'text': {
      const curr = next as typeof prev
      if (prev.content !== curr.content) recordField('content', prev.content, curr.content)
      if (!canonicalDeepEqual(prev.style, curr.style)) recordField('style', prev.style, curr.style)
      break
    }
    case 'sticky': {
      const curr = next as typeof prev
      if (prev.content !== curr.content) recordField('content', prev.content, curr.content)
      if (prev.notes !== curr.notes) recordField('notes', prev.notes ?? null, curr.notes ?? null)
      if (!canonicalDeepEqual(prev.style, curr.style)) recordField('style', prev.style, curr.style)
      break
    }
    case 'line': {
      const curr = next as typeof prev
      if (!canonicalDeepEqual(prev.start, curr.start)) recordField('start', prev.start, curr.start)
      if (!canonicalDeepEqual(prev.end, curr.end)) recordField('end', prev.end, curr.end)
      if (prev.label !== curr.label) recordField('label', prev.label ?? null, curr.label ?? null)
      if (prev.notes !== curr.notes) recordField('notes', prev.notes ?? null, curr.notes ?? null)
      if (prev.category !== curr.category) recordField('category', prev.category ?? null, curr.category ?? null)
      if (!canonicalDeepEqual(prev.semantics, curr.semantics)) recordField('semantics', prev.semantics ?? null, curr.semantics ?? null)
      if (!canonicalDeepEqual(prev.labels ?? [], curr.labels ?? [])) recordField('labels', prev.labels ?? [], curr.labels ?? [])
      if (!canonicalDeepEqual(prev.style, curr.style)) recordField('style', prev.style, curr.style)
      if (!canonicalDeepEqual(prev.geometry, curr.geometry)) recordField('geometry', prev.geometry ?? null, curr.geometry ?? null)
      break
    }
    case 'freehand': {
      const curr = next as typeof prev
      if (!canonicalDeepEqual(prev.points, curr.points)) recordField('points', prev.points, curr.points)
      break
    }
    case 'icon': {
      const curr = next as typeof prev
      if (prev.icon !== curr.icon) recordField('icon', prev.icon, curr.icon)
      if (prev.color !== curr.color) recordField('color', prev.color, curr.color)
      if (prev.label !== curr.label) recordField('label', prev.label ?? null, curr.label ?? null)
      if (prev.notes !== curr.notes) recordField('notes', prev.notes ?? null, curr.notes ?? null)
      break
    }
    case 'container': {
      const curr = next as typeof prev
      if (prev.title !== curr.title) recordField('title', prev.title, curr.title)
      if (prev.notes !== curr.notes) recordField('notes', prev.notes ?? null, curr.notes ?? null)
      if (prev.padding !== curr.padding) recordField('padding', prev.padding ?? null, curr.padding ?? null)
      if (!canonicalDeepEqual(prev.layout, curr.layout)) recordField('layout', prev.layout ?? null, curr.layout ?? null)
      if (!canonicalDeepEqual(prev.style, curr.style)) recordField('style', prev.style, curr.style)
      break
    }
    case 'group': {
      const curr = next as typeof prev
      if (prev.name !== curr.name) recordField('name', prev.name ?? null, curr.name ?? null)
      if (prev.notes !== curr.notes) recordField('notes', prev.notes ?? null, curr.notes ?? null)
      break
    }
  }
  return { changedFields, before, after }
}

export function computeTransactionDiff(
  before: { board: Board; metadata: DocumentMetadata },
  after: { board: Board; metadata: DocumentMetadata },
  commands: DocumentCommand[] = [],
): TransactionDiff {
  const beforeEntities = new Map(before.board.entities.map(entity => [entity.id, entity]))
  const afterEntities = new Map(after.board.entities.map(entity => [entity.id, entity]))
  const beforeParents = parentMap(before.board)
  const afterParents = parentMap(after.board)
  const beforeCollapsed = new Set(before.board.collapsed)
  const afterCollapsed = new Set(after.board.collapsed)

  const addedEntities: TransactionDiff['addedEntities'] = []
  const modifiedEntities: TransactionDiff['modifiedEntities'] = []
  const deletedEntities: TransactionDiff['deletedEntities'] = []
  const reparentedNodes: TransactionDiff['reparentedNodes'] = []
  const touchedNodeIds = new Set<string>()

  for (const entity of after.board.entities) {
    const prev = beforeEntities.get(entity.id)
    const nextParent = afterParents.get(entity.id)
    const label = getEntityText(entity)
    if (!prev) {
      const pos = entity.kind === 'line'
        ? (entity.start.kind === 'free' ? entity.start.point : { x: 0, y: 0 })
        : entity.position
      addedEntities.push({
        id: entity.id,
        kind: entity.kind,
        title: label,
        ...(nextParent ? { parent: nextParent } : {}),
        position: pos,
        ...('size' in entity ? { size: entity.size } : {}),
      })
      touchedNodeIds.add(entity.id)
      continue
    }
    const prevParent = beforeParents.get(entity.id)
    if (prevParent !== nextParent) {
      reparentedNodes.push({
        id: entity.id,
        title: label,
        ...(prevParent ? { fromParent: prevParent } : {}),
        ...(nextParent ? { toParent: nextParent } : {}),
      })
      touchedNodeIds.add(entity.id)
    }

    const { changedFields, before: beforeFields, after: afterFields } = diffEntityFields(
      prev,
      entity,
      beforeCollapsed.has(entity.id),
      afterCollapsed.has(entity.id),
    )
    if (changedFields.length) {
      modifiedEntities.push({
        id: entity.id,
        kind: entity.kind,
        title: label,
        changedFields,
        before: beforeFields,
        after: afterFields,
      })
      touchedNodeIds.add(entity.id)
    }
  }

  for (const prev of before.board.entities) {
    if (!afterEntities.has(prev.id)) {
      const prevParent = beforeParents.get(prev.id)
      deletedEntities.push({
        id: prev.id,
        kind: prev.kind,
        title: getEntityText(prev),
        ...(prevParent ? { parent: prevParent } : {}),
      })
      if (prevParent && afterEntities.has(prevParent)) touchedNodeIds.add(prevParent)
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
      if (afterEntities.has(edge.source)) touchedNodeIds.add(edge.source)
      if (afterEntities.has(edge.target)) touchedNodeIds.add(edge.target)
      continue
    }
    const changedFields: string[] = []
    const beforeFields: Record<string, unknown> = {}
    const afterFields: Record<string, unknown> = {}
    if (prev.kind !== edge.kind) {
      changedFields.push('kind'); beforeFields.kind = prev.kind; afterFields.kind = edge.kind
    }
    if (prev.source !== edge.source) {
      changedFields.push('source'); beforeFields.source = prev.source; afterFields.source = edge.source
    }
    if (prev.target !== edge.target) {
      changedFields.push('target'); beforeFields.target = prev.target; afterFields.target = edge.target
    }
    if (!canonicalDeepEqual(prev.sourceAnchor ?? null, edge.sourceAnchor ?? null)) {
      changedFields.push('sourceAnchor'); beforeFields.sourceAnchor = prev.sourceAnchor ?? null; afterFields.sourceAnchor = edge.sourceAnchor ?? null
    }
    if (!canonicalDeepEqual(prev.targetAnchor ?? null, edge.targetAnchor ?? null)) {
      changedFields.push('targetAnchor'); beforeFields.targetAnchor = prev.targetAnchor ?? null; afterFields.targetAnchor = edge.targetAnchor ?? null
    }
    if (prev.parentId !== edge.parentId) {
      changedFields.push('parentId'); beforeFields.parentId = prev.parentId ?? null; afterFields.parentId = edge.parentId ?? null
    }
    if (Boolean(prev.locked) !== Boolean(edge.locked)) {
      changedFields.push('locked'); beforeFields.locked = Boolean(prev.locked); afterFields.locked = Boolean(edge.locked)
    }
    if (Boolean(prev.hidden) !== Boolean(edge.hidden)) {
      changedFields.push('hidden'); beforeFields.hidden = Boolean(prev.hidden); afterFields.hidden = Boolean(edge.hidden)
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
    if (!canonicalDeepEqual(prev.semantics, edge.semantics)) {
      changedFields.push('semantics'); beforeFields.semantics = prev.semantics; afterFields.semantics = edge.semantics
    }
    if (!canonicalDeepEqual(prev.style, edge.style)) {
      changedFields.push('style'); beforeFields.style = prev.style; afterFields.style = edge.style
    }
    if (!canonicalDeepEqual(prev.labels ?? [], edge.labels ?? [])) {
      changedFields.push('labels'); beforeFields.labels = prev.labels ?? []; afterFields.labels = edge.labels ?? []
    }
    if (!canonicalDeepEqual(prev.geometry, edge.geometry)) {
      changedFields.push('geometry'); beforeFields.geometry = prev.geometry ?? null; afterFields.geometry = edge.geometry ?? null
    }
    if (beforeOpenNotes.has(edge.id) !== afterOpenNotes.has(edge.id)) {
      changedFields.push('openNote'); beforeFields.openNote = beforeOpenNotes.has(edge.id); afterFields.openNote = afterOpenNotes.has(edge.id)
    }
    if (changedFields.length) {
      modifiedConnections.push({ id: edge.id, kind: edge.kind, title: edge.title, changedFields, before: beforeFields, after: afterFields })
      for (const nodeId of [prev.source, prev.target, edge.source, edge.target]) {
        if (afterEntities.has(nodeId)) touchedNodeIds.add(nodeId)
      }
    }
  }

  for (const prev of before.board.connections) {
    if (!afterLinks.has(prev.id)) {
      deletedConnections.push({ id: prev.id, kind: prev.kind, source: prev.source, target: prev.target, title: prev.title })
      if (afterEntities.has(prev.source)) touchedNodeIds.add(prev.source)
      if (afterEntities.has(prev.target)) touchedNodeIds.add(prev.target)
    }
  }

  const metadataChanges = before.metadata.title !== after.metadata.title
    ? { titleBefore: before.metadata.title, titleAfter: after.metadata.title }
    : undefined

  // Compute topmost surviving ancestor/root for touched entities.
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
      summary: `Replaces the active board (${before.board.entities.length} entities) with ${after.board.entities.length} imported entities`,
      count: before.board.entities.length,
    })
  } else {
    if (deletedEntities.length) {
      destructiveOperations.push({
        kind: 'delete_entities',
        summary: `Deletes ${deletedEntities.length} entity(s)`,
        count: deletedEntities.length,
      })
    }
    if (deletedConnections.length) {
      destructiveOperations.push({
        kind: 'delete_connections',
        summary: `Deletes ${deletedConnections.length} connection(s)`,
        count: deletedConnections.length,
      })
    }
  }

  const hasReplace = commands.some(cmd => cmd.type === 'replaceDocument')
  const sameBoard = canonicalDeepEqual(before.board, after.board)
  const sameMetadata = hasReplace
    ? canonicalDeepEqual(before.metadata, after.metadata)
    : (before.metadata.id === after.metadata.id &&
       before.metadata.title === after.metadata.title &&
       before.metadata.createdAt === after.metadata.createdAt)
  const isNoOp = sameBoard && sameMetadata

  return cloneAndFreeze({
    isNoOp,
    addedEntities,
    modifiedEntities,
    deletedEntities,
    reparentedNodes,
    addedConnections,
    modifiedConnections,
    deletedConnections,
    ...(metadataChanges ? { metadataChanges } : {}),
    affectedSubtrees: [...subtreeRoots],
    destructiveOperations,
  })
}

export async function prepareTransaction(
  snapshot: DocumentSnapshot & { editorRevision: string },
  request: TransactionRequest,
  context: CommandExecutionContext = { ...defaultCommandContext, actor: request.actor },
): Promise<PrepareTransactionResult> {
  if (request.commands.length > MAX_PATCH_OPERATIONS) {
    return {
      ok: false,
      issues: [{
        code: 'too_large',
        path: 'commands',
        message: `Transaction command count (${request.commands.length}) exceeds maximum allowed (${MAX_PATCH_OPERATIONS})`,
      }],
    }
  }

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
  const validatedState = { board: finalValidation.board, metadata: { ...candidate.metadata } }
  const diff = computeTransactionDiff(baseState, validatedState, request.commands)
  const requiresBackup = request.commands.some(cmd => cmd.type === 'replaceDocument') || !!request.requiresBackup

  const handle: PreparedTransaction = Object.freeze({
    handleId: context.nextId(),
    actor: request.actor,
    baseDocumentId: snapshot.metadata.id,
    baseEditorRevision: snapshot.editorRevision,
    ...(request.baseFingerprint !== undefined ? { baseFingerprint: request.baseFingerprint } : {}),
    requiresBackup,
    commandCount: request.commands.length,
    affectedIds: Object.freeze([...affectedSet]) as string[],
    createdIds: Object.freeze([...createdSet]) as string[],
    diff,
    warnings: Object.freeze([...(request.warnings ?? [])]) as string[],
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
