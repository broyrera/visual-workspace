import { z } from 'zod'

export const BRIDGE_PROTOCOL_VERSION = 1 as const
export const DEFAULT_BRIDGE_PORT = 47832
export const DEFAULT_BRIDGE_TIMEOUT_MS = 15_000
export const HEAVY_BRIDGE_TIMEOUT_MS = 30_000

export const bridgeActionNameSchema = z.enum([
  'get_canvas_state',
  'get_canvas_context',
  'import_diagram',
  'apply_canvas_patch',
  'layout_canvas',
  'focus_canvas',
  'check_canvas',
  'get_canvas_capabilities',
])

export type BridgeActionName = z.infer<typeof bridgeActionNameSchema>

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
