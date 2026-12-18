import { z } from 'zod'
import {
  MAX_PATCH_OPERATIONS, compositionLayoutModeSchema, metadataSchema,
} from '@visual-workspace/document-engine'

export const PROTOCOL_VERSION = 1
export const WORKER_BUILD = 'document-engine-worker/1'
export const MAX_FRAME_BYTES = 32 * 1024 * 1024
const MAX_DEPTH = 96

export const operations = [
  'handshake', 'validate_document', 'fingerprint', 'evaluate_commands', 'evaluate_patch',
  'compile_exchange', 'export_context', 'layout', 'visual_diagnostics', 'render_canvas', 'capabilities',
] as const

const header = {
  protocolVersion: z.literal(PROTOCOL_VERSION),
  correlationId: z.string().min(1).max(200),
}
const documentHeader = {
  ...header,
  documentId: z.string().min(1).max(200),
  baseRevision: z.string().regex(/^(0|[1-9]\d{0,18})$/).refine(value => value.length < 19 || value <= '9223372036854775807'),
}
const document = {
  ...documentHeader,
  snapshot: z.strictObject({ board: z.unknown(), metadata: metadataSchema }),
}
const mutation = {
  ...document,
  execution: z.strictObject({
    timestamp: z.iso.datetime(),
    idSeed: z.string().min(1).max(200),
  }),
}
const entityIds = z.array(z.string().min(1)).max(MAX_PATCH_OPERATIONS).optional()
const direction = z.enum(['RIGHT', 'LEFT', 'DOWN', 'UP']).optional()

export const requestSchema = z.discriminatedUnion('operation', [
  z.strictObject({ ...header, operation: z.literal('handshake'), documentId: z.null(), baseRevision: z.null() }),
  z.strictObject({ ...header, operation: z.literal('capabilities'), documentId: z.null(), baseRevision: z.null() }),
  z.strictObject({ ...documentHeader, operation: z.literal('validate_document'), board: z.unknown() }),
  z.strictObject({ ...document, operation: z.literal('fingerprint') }),
  z.strictObject({
    ...mutation, operation: z.literal('evaluate_commands'),
    commands: z.array(z.unknown()).max(MAX_PATCH_OPERATIONS),
    baseFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    baseMetadataTitle: z.string().optional(),
  }),
  z.strictObject({ ...mutation, operation: z.literal('evaluate_patch'), patch: z.unknown() }),
  z.strictObject({
    ...mutation, operation: z.literal('compile_exchange'), exchange: z.unknown(),
    mode: z.enum(['append', 'replace']), direction,
  }),
  z.strictObject({
    ...document, operation: z.literal('export_context'),
    scope: z.enum(['board', 'selection', 'subtree', 'neighborhood']),
    entityIds, includeNotes: z.boolean().optional(), includeGeometry: z.boolean().optional(),
  }),
  z.strictObject({
    ...document, operation: z.literal('layout'),
    layout: z.discriminatedUnion('algorithm', [
      z.strictObject({
        algorithm: z.literal('mindmap'), scope: z.enum(['all', 'root', 'subtree', 'selection']),
        entityIds, direction, spacing: z.number().min(12).max(400).optional(), levels: z.number().min(40).max(600).optional(),
      }),
      z.strictObject({
        algorithm: z.literal('composition'), scope: z.enum(['all', 'selection', 'container']), mode: compositionLayoutModeSchema,
        entityIds, direction, containerId: z.string().min(1).optional(),
        spacing: z.number().min(12).max(400).optional(), levels: z.number().min(40).max(600).optional(),
        padding: z.number().min(0).max(160).optional(), columns: z.number().int().min(1).max(24).optional(),
        fitContainer: z.boolean().optional(),
      }),
    ]),
  }),
  z.strictObject({ ...document, operation: z.literal('visual_diagnostics') }),
  z.strictObject({
    ...document,
    operation: z.literal('render_canvas'),
    scope: z.enum(['board', 'selection', 'region']).optional(),
    entityIds,
    region: z.strictObject({
      x: z.number().finite(),
      y: z.number().finite(),
      width: z.number().finite().positive(),
      height: z.number().finite().positive(),
    }).optional(),
    maxWidth: z.number().int().min(64).max(2048).optional(),
    maxHeight: z.number().int().min(64).max(2048).optional(),
    background: z.boolean().optional(),
  }),
])

export type Request = z.infer<typeof requestSchema>

export function responseHeader(raw: unknown) {
  const { correlationId, operation, documentId, baseRevision } =
    raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const echo = (value: unknown) => typeof value === 'string' && value.length <= 200 ? value : null
  return {
    protocolVersion: PROTOCOL_VERSION,
    correlationId: echo(correlationId), operation: echo(operation),
    documentId: echo(documentId), baseRevision: echo(baseRevision),
  }
}

export function exceedsJSONDepth(text: string) {
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
    } else if (char === '"') inString = true
    else if (char === '{' || char === '[') {
      if (++depth > MAX_DEPTH) return true
    } else if (char === '}' || char === ']') depth--
  }
  return false
}
