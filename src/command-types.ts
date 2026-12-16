import { z } from 'zod'
import {
  connectionSchema, documentSchema, geometrySchema, hexColorSchema,
  linkStyleSchema, metadataSchema, nodeSchema, pointSchema, strokeSchema,
  viewportSchema,
  type Board, type DocumentMetadata, type ValidationCode, type Viewport,
} from './domain.ts'

export const toneSchema = nodeSchema.shape.tone
export type Tone = z.infer<typeof toneSchema>

export const partialLinkStyleSchema = linkStyleSchema.partial().strict()

export const geometryPatchSchema = z.object({
  control: pointSchema.nullable().optional(),
  waypoints: z.array(pointSchema).nullable().optional(),
  label: pointSchema.nullable().optional(),
  note: pointSchema.nullable().optional(),
}).strict()

export const createNodeCommandSchema = z.object({
  type: z.literal('createNode'),
  id: z.string().min(1).optional(),
  title: z.string().trim().min(1),
  position: pointSchema.optional(),
  parent: z.string().min(1).optional(),
  sibling: z.object({ id: z.string().min(1), before: z.boolean() }).strict().optional(),
  notes: z.string().optional(),
  tone: toneSchema.optional(),
  color: hexColorSchema.optional(),
}).strict()

export const updateNodeCommandSchema = z.object({
  type: z.literal('updateNode'),
  id: z.string().min(1),
  changes: z.object({
    title: z.string().trim().min(1).optional(),
    notes: z.string().nullable().optional(),
    tone: toneSchema.optional(),
    color: hexColorSchema.nullable().optional(),
  }).strict(),
}).strict()

export const moveNodesCommandSchema = z.object({
  type: z.literal('moveNodes'),
  moves: z.array(z.object({ id: z.string().min(1), position: pointSchema }).strict()).min(1),
}).strict()

export const deleteNodesCommandSchema = z.object({
  type: z.literal('deleteNodes'),
  ids: z.array(z.string().min(1)).min(1),
  mode: z.enum(['keep-children', 'subtree']),
}).strict()

export const reparentNodeCommandSchema = z.object({
  type: z.literal('reparentNode'),
  id: z.string().min(1),
  parent: z.string().min(1).nullable(),
  linkId: z.string().min(1).optional(),
}).strict()

export const reorderChildCommandSchema = z.object({
  type: z.literal('reorderChild'),
  id: z.string().min(1),
  direction: z.union([z.literal(-1), z.literal(1)]),
}).strict()

export const createConnectionCommandSchema = z.object({
  type: z.literal('createConnection'),
  id: z.string().min(1).optional(),
  kind: connectionSchema.shape.kind.default('relation'),
  source: z.string().min(1),
  target: z.string().min(1),
  title: z.string().optional(),
  notes: z.string().optional(),
  category: z.string().optional(),
  style: partialLinkStyleSchema.optional(),
  geometry: geometrySchema.optional(),
}).strict()

export const updateConnectionCommandSchema = z.object({
  type: z.literal('updateConnection'),
  id: z.string().min(1),
  changes: z.object({
    title: z.string().optional(),
    notes: z.string().nullable().optional(),
    category: z.string().optional(),
    style: partialLinkStyleSchema.optional(),
  }).strict(),
}).strict()

export const reconnectConnectionCommandSchema = z.object({
  type: z.literal('reconnectConnection'),
  id: z.string().min(1),
  source: z.string().min(1).optional(),
  target: z.string().min(1).optional(),
}).strict()

export const reverseConnectionCommandSchema = z.object({
  type: z.literal('reverseConnection'),
  id: z.string().min(1),
}).strict()

export const setConnectionGeometryCommandSchema = z.object({
  type: z.literal('setConnectionGeometry'),
  id: z.string().min(1),
  geometry: geometryPatchSchema.nullable(),
}).strict()

export const deleteConnectionsCommandSchema = z.object({
  type: z.literal('deleteConnections'),
  ids: z.array(z.string().min(1)).min(1),
}).strict()

export const createStrokeCommandSchema = z.object({
  type: z.literal('createStroke'),
  stroke: strokeSchema,
}).strict()

export const moveStrokesCommandSchema = z.object({
  type: z.literal('moveStrokes'),
  moves: z.array(z.object({ id: z.string().min(1), position: pointSchema }).strict()).min(1),
}).strict()

export const deleteStrokesCommandSchema = z.object({
  type: z.literal('deleteStrokes'),
  ids: z.array(z.string().min(1)).min(1),
}).strict()

export const setCollapsedCommandSchema = z.object({
  type: z.literal('setCollapsed'),
  id: z.string().min(1),
  collapsed: z.boolean(),
}).strict()

export const setNoteOpenCommandSchema = z.object({
  type: z.literal('setNoteOpen'),
  id: z.string().min(1),
  open: z.boolean(),
}).strict()

export const applyLayoutPositionsCommandSchema = z.object({
  type: z.literal('applyLayoutPositions'),
  positions: z.array(z.object({ id: z.string().min(1), position: pointSchema }).strict()),
}).strict()

export const pasteFragmentCommandSchema = z.object({
  type: z.literal('pasteFragment'),
  fragment: documentSchema,
  at: pointSchema.optional(),
}).strict()

export const renameDocumentCommandSchema = z.object({
  type: z.literal('renameDocument'),
  title: z.string().trim().min(1),
}).strict()

export const replaceDocumentCommandSchema = z.object({
  type: z.literal('replaceDocument'),
  state: z.object({
    board: documentSchema,
    metadata: metadataSchema,
  }).strict(),
}).strict()

export const appendDocumentCommandSchema = z.object({
  type: z.literal('appendDocument'),
  additions: z.object({
    nodes: z.array(nodeSchema),
    connections: z.array(connectionSchema),
    strokes: z.array(strokeSchema),
    collapsed: z.array(z.string().min(1)),
    openNotes: z.array(z.string().min(1)),
  }).strict(),
}).strict()

export const documentCommandSchema = z.discriminatedUnion('type', [
  createNodeCommandSchema,
  updateNodeCommandSchema,
  moveNodesCommandSchema,
  deleteNodesCommandSchema,
  reparentNodeCommandSchema,
  reorderChildCommandSchema,
  createConnectionCommandSchema,
  updateConnectionCommandSchema,
  reconnectConnectionCommandSchema,
  reverseConnectionCommandSchema,
  setConnectionGeometryCommandSchema,
  deleteConnectionsCommandSchema,
  createStrokeCommandSchema,
  moveStrokesCommandSchema,
  deleteStrokesCommandSchema,
  setCollapsedCommandSchema,
  setNoteOpenCommandSchema,
  applyLayoutPositionsCommandSchema,
  pasteFragmentCommandSchema,
  renameDocumentCommandSchema,
  replaceDocumentCommandSchema,
  appendDocumentCommandSchema,
])

export type DocumentCommand = z.infer<typeof documentCommandSchema>

export type CommandIssueCode =
  | ValidationCode
  | 'missing_entity'
  | 'invalid_command'
  | 'invalid_precondition'
  | 'interaction_active'
  | 'fingerprint_conflict'
  | 'metadata_conflict'
  | 'backup_failed'

export interface CommandIssue {
  code: CommandIssueCode
  path: string
  entityId?: string
  operationIndex?: number
  message: string
}

export interface CommandExecutionContext {
  actor: 'human' | 'patch' | 'import' | 'system'
  now: () => string
  nextId: () => string
}

export type CommandResult =
  | {
      ok: true
      nextState: { board: Board; metadata: DocumentMetadata }
      affectedIds: string[]
      createdIds: string[]
    }
  | {
      ok: false
      issues: CommandIssue[]
    }

export type InteractionKind = 'drag' | 'text' | 'route'

export interface TransactionRequest {
  actor: CommandExecutionContext['actor']
  commands: DocumentCommand[]
  nextViewport?: Viewport
  requiresBackup?: boolean
  baseFingerprint?: string
  baseMetadataTitle?: string
  warnings?: string[]
  description?: string
}

export interface TransactionDiff {
  isNoOp: boolean
  addedNodes: Array<{ id: string; title: string; parent?: string; position: { x: number; y: number } }>
  modifiedNodes: Array<{
    id: string
    title: string
    changedFields: string[]
    before: Record<string, unknown>
    after: Record<string, unknown>
  }>
  deletedNodes: Array<{ id: string; title: string; parent?: string }>
  reparentedNodes: Array<{ id: string; title: string; fromParent?: string; toParent?: string }>
  addedConnections: Array<{ id: string; kind: 'hierarchy' | 'relation'; source: string; target: string; title: string }>
  modifiedConnections: Array<{
    id: string
    kind: 'hierarchy' | 'relation'
    title: string
    changedFields: string[]
    before: Record<string, unknown>
    after: Record<string, unknown>
  }>
  deletedConnections: Array<{ id: string; kind: 'hierarchy' | 'relation'; source: string; target: string; title: string }>
  addedStrokes: string[]
  modifiedStrokes: string[]
  deletedStrokes: string[]
  metadataChanges?: { titleBefore: string; titleAfter: string }
  affectedSubtrees: string[]
  destructiveOperations: Array<{
    kind: 'delete_nodes' | 'delete_connections' | 'delete_strokes' | 'replace_document'
    summary: string
    count: number
  }>
}

export interface PreparedTransaction {
  readonly handleId: string
  readonly actor: CommandExecutionContext['actor']
  readonly baseDocumentId: string
  readonly baseEditorRevision: string
  readonly baseFingerprint?: string
  readonly requiresBackup: boolean
  readonly commandCount: number
  readonly affectedIds: string[]
  readonly createdIds: string[]
  readonly diff: TransactionDiff
  readonly warnings: string[]
}

export type PrepareTransactionResult =
  | { ok: true; prepared: PreparedTransaction }
  | { ok: false; issues: CommandIssue[] }

export type TransactionCommitResult =
  | {
      ok: true
      transactionId: string
      documentId: string
      previousEditorRevision: string
      editorRevision: string
      affectedIds: string[]
      createdIds: string[]
      diff: TransactionDiff
    }
  | { ok: false; issues: CommandIssue[] }

export const MAX_PATCH_OPERATIONS = 10_000

export const defaultCommandContext: CommandExecutionContext = {
  actor: 'human',
  now: () => new Date().toISOString(),
  nextId: () => crypto.randomUUID(),
}

export { viewportSchema }
