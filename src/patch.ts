import { z } from 'zod'
import {
  MAX_DOCUMENT_BYTES, connectionSchema, geometrySchema, hexColorSchema,
  mapZodIssues, pointSchema,
  type DocumentSnapshot,
} from './domain.ts'
import {
  defaultCommandContext, geometryPatchSchema, partialLinkStyleSchema, toneSchema,
  type CommandExecutionContext, type CommandIssue, type DocumentCommand,
  type PrepareTransactionResult,
} from './command-types.ts'
import { prepareTransaction } from './transactions.ts'

export const patchOperationSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('node.create'),
    id: z.string().min(1).optional(),
    title: z.string().trim().min(1),
    position: pointSchema.optional(),
    parent: z.string().min(1).optional(),
    notes: z.string().optional(),
    tone: toneSchema.optional(),
    color: hexColorSchema.optional(),
  }).strict(),
  z.object({
    op: z.literal('node.update'),
    id: z.string().min(1),
    changes: z.object({
      title: z.string().trim().min(1).optional(),
      notes: z.string().nullable().optional(),
      tone: toneSchema.optional(),
      color: hexColorSchema.nullable().optional(),
    }).strict(),
  }).strict(),
  z.object({
    op: z.literal('node.move'),
    id: z.string().min(1),
    position: pointSchema,
  }).strict(),
  z.object({
    op: z.literal('nodes.move'),
    moves: z.array(z.object({ id: z.string().min(1), position: pointSchema }).strict()).min(1),
  }).strict(),
  z.object({
    op: z.literal('node.delete'),
    id: z.string().min(1),
    mode: z.enum(['keep-children', 'subtree']),
  }).strict(),
  z.object({
    op: z.literal('nodes.delete'),
    ids: z.array(z.string().min(1)).min(1),
    mode: z.enum(['keep-children', 'subtree']),
  }).strict(),
  z.object({
    op: z.literal('node.reparent'),
    id: z.string().min(1),
    parent: z.string().min(1).nullable(),
  }).strict(),
  z.object({
    op: z.literal('node.reorder'),
    id: z.string().min(1),
    direction: z.union([z.literal(-1), z.literal(1)]),
  }).strict(),
  z.object({
    op: z.literal('connection.create'),
    id: z.string().min(1).optional(),
    kind: connectionSchema.shape.kind.default('relation'),
    source: z.string().min(1),
    target: z.string().min(1),
    title: z.string().optional(),
    notes: z.string().optional(),
    category: z.string().optional(),
    style: partialLinkStyleSchema.optional(),
    geometry: geometrySchema.optional(),
  }).strict(),
  z.object({
    op: z.literal('connection.update'),
    id: z.string().min(1),
    changes: z.object({
      title: z.string().optional(),
      notes: z.string().nullable().optional(),
      category: z.string().optional(),
      style: partialLinkStyleSchema.optional(),
    }).strict(),
  }).strict(),
  z.object({
    op: z.literal('connection.reconnect'),
    id: z.string().min(1),
    source: z.string().min(1).optional(),
    target: z.string().min(1).optional(),
  }).strict(),
  z.object({
    op: z.literal('connection.reverse'),
    id: z.string().min(1),
  }).strict(),
  z.object({
    op: z.literal('connection.geometry'),
    id: z.string().min(1),
    geometry: geometryPatchSchema.nullable(),
  }).strict(),
  z.object({
    op: z.literal('connection.delete'),
    id: z.string().min(1),
  }).strict(),
  z.object({
    op: z.literal('hierarchy.setCollapsed'),
    id: z.string().min(1),
    collapsed: z.boolean(),
  }).strict(),
  z.object({
    op: z.literal('note.setOpen'),
    id: z.string().min(1),
    open: z.boolean(),
  }).strict(),
  z.object({
    op: z.literal('document.rename'),
    title: z.string().trim().min(1),
  }).strict(),
])

export const patchSchema = z.object({
  format: z.literal('visual-workspace-patch'),
  version: z.literal(1),
  documentId: z.string().min(1),
  baseFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  baseMetadata: z.object({
    title: z.string().min(1).optional(),
  }).strict().optional(),
  operations: z.array(patchOperationSchema).min(1),
}).strict()

export type PatchOperation = z.infer<typeof patchOperationSchema>
export type DocumentPatch = z.infer<typeof patchSchema>

function toCommand(operation: PatchOperation): DocumentCommand {
  switch (operation.op) {
    case 'node.create':
      return {
        type: 'createNode',
        ...(operation.id !== undefined ? { id: operation.id } : {}),
        title: operation.title,
        ...(operation.position !== undefined ? { position: operation.position } : {}),
        ...(operation.parent !== undefined ? { parent: operation.parent } : {}),
        ...(operation.notes !== undefined ? { notes: operation.notes } : {}),
        ...(operation.tone !== undefined ? { tone: operation.tone } : {}),
        ...(operation.color !== undefined ? { color: operation.color } : {}),
      }
    case 'node.update':
      return { type: 'updateNode', id: operation.id, changes: operation.changes }
    case 'node.move':
      return { type: 'moveNodes', moves: [{ id: operation.id, position: operation.position }] }
    case 'nodes.move':
      return { type: 'moveNodes', moves: operation.moves }
    case 'node.delete':
      return { type: 'deleteNodes', ids: [operation.id], mode: operation.mode }
    case 'nodes.delete':
      return { type: 'deleteNodes', ids: operation.ids, mode: operation.mode }
    case 'node.reparent':
      return { type: 'reparentNode', id: operation.id, parent: operation.parent }
    case 'node.reorder':
      return { type: 'reorderChild', id: operation.id, direction: operation.direction }
    case 'connection.create':
      return {
        type: 'createConnection',
        ...(operation.id !== undefined ? { id: operation.id } : {}),
        kind: operation.kind,
        source: operation.source,
        target: operation.target,
        ...(operation.title !== undefined ? { title: operation.title } : {}),
        ...(operation.notes !== undefined ? { notes: operation.notes } : {}),
        ...(operation.category !== undefined ? { category: operation.category } : {}),
        ...(operation.style !== undefined ? { style: operation.style } : {}),
        ...(operation.geometry !== undefined ? { geometry: operation.geometry } : {}),
      }
    case 'connection.update':
      return { type: 'updateConnection', id: operation.id, changes: operation.changes }
    case 'connection.reconnect':
      return {
        type: 'reconnectConnection',
        id: operation.id,
        ...(operation.source !== undefined ? { source: operation.source } : {}),
        ...(operation.target !== undefined ? { target: operation.target } : {}),
      }
    case 'connection.reverse':
      return { type: 'reverseConnection', id: operation.id }
    case 'connection.geometry':
      return { type: 'setConnectionGeometry', id: operation.id, geometry: operation.geometry }
    case 'connection.delete':
      return { type: 'deleteConnections', ids: [operation.id] }
    case 'hierarchy.setCollapsed':
      return { type: 'setCollapsed', id: operation.id, collapsed: operation.collapsed }
    case 'note.setOpen':
      return { type: 'setNoteOpen', id: operation.id, open: operation.open }
    case 'document.rename':
      return { type: 'renameDocument', title: operation.title }
  }
}

export function compilePatch(
  rawInput: string | unknown,
  activeDocumentId: string,
): { ok: true; patch: DocumentPatch; commands: DocumentCommand[] } | { ok: false; issues: CommandIssue[] } {
  let parsedJson: unknown = rawInput
  if (typeof rawInput === 'string') {
    const byteLength = new TextEncoder().encode(rawInput).byteLength
    if (byteLength > MAX_DOCUMENT_BYTES) {
      return {
        ok: false,
        issues: [{
          code: 'too_large',
          path: 'root',
          message: `Patch payload (${byteLength} bytes) exceeds maximum allowed size (${MAX_DOCUMENT_BYTES} bytes)`,
        }],
      }
    }
    try {
      parsedJson = JSON.parse(rawInput)
    } catch (error) {
      return {
        ok: false,
        issues: [{
          code: 'invalid_json',
          path: 'root',
          message: error instanceof Error ? error.message : 'Invalid JSON',
        }],
      }
    }
  }

  if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
    return {
      ok: false,
      issues: [{ code: 'schema_error', path: 'root', message: 'Patch payload must be an object' }],
    }
  }
  const raw = parsedJson as Record<string, unknown>
  if (raw.format !== 'visual-workspace-patch') {
    return {
      ok: false,
      issues: [{ code: 'schema_error', path: 'format', message: 'Expected format "visual-workspace-patch"' }],
    }
  }
  if (raw.version !== 1) {
    return {
      ok: false,
      issues: [{ code: 'unsupported_version', path: 'version', message: `Unsupported patch version: ${String(raw.version)}` }],
    }
  }

  const parsed = patchSchema.safeParse(parsedJson)
  if (!parsed.success) {
    return { ok: false, issues: mapZodIssues(parsed.error.issues) }
  }
  const patch = parsed.data

  if (patch.documentId !== activeDocumentId) {
    return {
      ok: false,
      issues: [{
        code: 'revision_conflict',
        path: 'documentId',
        entityId: patch.documentId,
        message: `Patch targets document "${patch.documentId}", but active document is "${activeDocumentId}"`,
      }],
    }
  }

  if (patch.operations.some(op => op.op === 'document.rename') && patch.baseMetadata?.title === undefined) {
    return {
      ok: false,
      issues: [{
        code: 'invalid_precondition',
        path: 'baseMetadata.title',
        message: 'document.rename operations require baseMetadata.title to detect concurrent title changes',
      }],
    }
  }

  return {
    ok: true,
    patch,
    commands: patch.operations.map(toCommand),
  }
}

export async function preparePatchTransaction(
  rawInput: string | unknown,
  snapshot: DocumentSnapshot & { editorRevision: string },
  context: CommandExecutionContext = { ...defaultCommandContext, actor: 'patch' },
): Promise<PrepareTransactionResult> {
  const compiled = compilePatch(rawInput, snapshot.metadata.id)
  if (!compiled.ok) return compiled

  return prepareTransaction(
    snapshot,
    {
      actor: 'patch',
      commands: compiled.commands,
      baseFingerprint: compiled.patch.baseFingerprint,
      baseMetadataTitle: compiled.patch.baseMetadata?.title,
    },
    context,
  )
}
