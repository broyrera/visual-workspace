import { z } from 'zod'

export const BRIDGE_PROTOCOL_VERSION = 1 as const
export const DEFAULT_BRIDGE_PORT = 47832
export const DEFAULT_BRIDGE_TIMEOUT_MS = 15_000
export const HEAVY_BRIDGE_TIMEOUT_MS = 30_000

export const bridgeActionNameSchema = z.enum([
  'get_canvas_state',
  'get_canvas_context',
  'get_canvas_render',
  'import_diagram',
  'apply_canvas_patch',
  'layout_canvas',
  'focus_canvas',
  'check_canvas',
  'get_canvas_capabilities',
])

export type BridgeActionName = z.infer<typeof bridgeActionNameSchema>

export const MAX_RENDER_DIMENSION = 2048
export const MAX_RENDER_PNG_BASE64 = 6 * 1024 * 1024
export const RENDER_TIMEOUT_MS = 12_000

export class CanvasRenderError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

export const canvasRenderScope = z.enum(['viewport', 'board', 'selection', 'region'])
const renderBoundsSchema = z.object({
  x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive(),
})

export const canvasRenderRequestSchema = z.strictObject({
  scope: canvasRenderScope.default('viewport'),
  entityIds: z.array(z.string().min(1)).min(1).max(500).optional(),
  region: z.strictObject({
    x: z.number().min(-1e8).max(1e8), y: z.number().min(-1e8).max(1e8),
    width: z.number().positive().max(1e8), height: z.number().positive().max(1e8),
  }).optional(),
  maxWidth: z.number().int().min(1).max(MAX_RENDER_DIMENSION).optional(),
  maxHeight: z.number().int().min(1).max(MAX_RENDER_DIMENSION).optional(),
  background: z.boolean().optional(),
})

export const canvasRenderResponseSchema = z.object({
  png: z.string().min(8).max(MAX_RENDER_PNG_BASE64).startsWith('iVBORw0KGgo'),
  metadata: z.object({
    documentId: z.string().min(1),
    editorRevision: z.string().min(1),
    scope: canvasRenderScope,
    bounds: renderBoundsSchema,
    width: z.number().int().min(1).max(MAX_RENDER_DIMENSION),
    height: z.number().int().min(1).max(MAX_RENDER_DIMENSION),
    partial: z.boolean(),
    downscaled: z.boolean(),
  }),
})

export type CanvasRenderRequest = z.infer<typeof canvasRenderRequestSchema>
export type CanvasRenderResponse = z.infer<typeof canvasRenderResponseSchema>
export const canvasRenderCapabilities = {
  tool: 'get_canvas_render',
  mimeType: 'image/png',
  scopes: canvasRenderScope.options,
  maxWidth: MAX_RENDER_DIMENSION,
  maxHeight: MAX_RENDER_DIMENSION,
  readOnly: true,
}

export const canvasSessionSummarySchema = z.object({
  documentId: z.string().min(1),
  title: z.string(),
  editorRevision: z.string().min(1),
  entityCount: z.number().int().nonnegative(),
  connectionCount: z.number().int().nonnegative(),
  selectedIds: z.array(z.string()),
  activeInteraction: z.string().nullable(),
  updatedAt: z.string(),
})

export type CanvasSessionSummary = z.infer<typeof canvasSessionSummarySchema>

export const bridgeErrorSchema = z.object({
  code: z.string().min(1),
  message: z.string(),
  issues: z.array(z.unknown()).optional(),
  currentRevision: z.string().optional(),
  currentDocumentId: z.string().optional(),
})

export type BridgeError = z.infer<typeof bridgeErrorSchema>

export const clientHelloMessageSchema = z.object({
  type: z.literal('hello'),
  protocolVersion: z.literal(BRIDGE_PROTOCOL_VERSION),
  token: z.string().min(1),
  sessionId: z.string().min(1),
  state: canvasSessionSummarySchema,
})

export const clientStateUpdateMessageSchema = z.object({
  type: z.literal('state_update'),
  state: canvasSessionSummarySchema,
})

export const clientResponseMessageSchema = z.discriminatedUnion('ok', [
  z.object({
    type: z.literal('response'),
    requestId: z.string().min(1),
    ok: z.literal(true),
    result: z.unknown(),
  }),
  z.object({
    type: z.literal('response'),
    requestId: z.string().min(1),
    ok: z.literal(false),
    error: bridgeErrorSchema,
  }),
])

export const clientToServerMessageSchema = z.discriminatedUnion('type', [
  clientHelloMessageSchema,
  clientStateUpdateMessageSchema,
  clientResponseMessageSchema,
])

export type ClientToServerMessage = z.infer<typeof clientToServerMessageSchema>

export const serverWelcomeMessageSchema = z.object({
  type: z.literal('welcome'),
  protocolVersion: z.literal(BRIDGE_PROTOCOL_VERSION),
  sessionId: z.string().min(1),
  serverVersion: z.string(),
})

export const serverErrorMessageSchema = z.object({
  type: z.literal('error'),
  code: z.string().min(1),
  message: z.string(),
})

export const serverRequestMessageSchema = z.object({
  type: z.literal('request'),
  requestId: z.string().min(1),
  action: bridgeActionNameSchema,
  params: z.unknown().optional(),
})

export const serverAgentStatusMessageSchema = z.object({
  type: z.literal('agent_status'),
  busy: z.boolean(),
  action: bridgeActionNameSchema.optional(),
})

export const serverToClientMessageSchema = z.discriminatedUnion('type', [
  serverWelcomeMessageSchema,
  serverErrorMessageSchema,
  serverRequestMessageSchema,
  serverAgentStatusMessageSchema,
])

export type ServerToClientMessage = z.infer<typeof serverToClientMessageSchema>

export type BridgeConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'agent_editing'
  | 'error'

export function isPrivateLanHostname(hostname: string): boolean {
  if (hostname.endsWith('.local')) return true
  const parts = hostname.split('.')
  if (parts.length !== 4 || parts.some(p => !/^\d{1,3}$/.test(p))) return false
  const [a, b, c, d] = parts.map(Number)
  if ([a, b, c, d].some(n => n < 0 || n > 255)) return false
  if (a === 10) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  return false
}

export function isAllowedLocalOrigin(origin: string | undefined): boolean {
  return isAllowedBridgeOrigin(origin, false)
}

export function isAllowedBridgeOrigin(origin: string | undefined, allowPrivateLan = false): boolean {
  if (!origin) return true
  try {
    const parsed = new URL(origin)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    const host = parsed.hostname
    if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1') {
      return true
    }
    return allowPrivateLan && isPrivateLanHostname(host)
  } catch {
    return false
  }
}
