import { z } from 'zod'

export const DEFAULT_BOARD_TITLE = 'Product foundations'
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024

export const pointSchema = z.object({ x: z.number(), y: z.number() }).strict()
export const hexColorSchema = z.string().regex(/^#[0-9a-f]{6}$/i)
export const nodeSchema = z.object({
  id: z.string().min(1),
  position: pointSchema,
  title: z.string(),
  notes: z.string().optional(),
  tone: z.enum(['blue', 'purple', 'green', 'amber']),
  color: hexColorSchema.optional(),
}).strict()
export const linkStyleSchema = z.object({
  pattern: z.enum(['solid', 'dashed', 'dotted']),
  routing: z.enum(['straight', 'curve', 'elbow']),
  color: hexColorSchema,
  width: z.number().min(1).max(5),
  arrows: z.enum(['none', 'end', 'both']),
}).strict()
export const geometrySchema = z.object({
  control: pointSchema.optional(),
  waypoints: z.array(pointSchema).optional(),
  label: pointSchema.optional(),
  note: pointSchema.optional(),
}).strict()
export const connectionSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  kind: z.enum(['hierarchy', 'relation']),
  title: z.string(),
  notes: z.string(),
  category: z.string(),
  style: linkStyleSchema,
  geometry: geometrySchema.optional(),
}).strict()
export const strokeSchema = z.object({
  id: z.string().min(1),
  position: pointSchema,
  points: z.array(pointSchema).min(1),
  width: z.number().positive(),
  height: z.number().positive(),
}).strict()
export const documentSchema = z.object({
  version: z.literal(2),
  nodes: z.array(nodeSchema),
  connections: z.array(connectionSchema),
  strokes: z.array(strokeSchema),
  collapsed: z.array(z.string().min(1)),
  openNotes: z.array(z.string().min(1)),
}).strict()
export const viewportSchema = z.object({
  x: z.number(),
  y: z.number(),
  zoom: z.number().min(0.2).max(2.5),
}).strict()
export const metadataSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
}).strict()

export type Point = z.infer<typeof pointSchema>
export type Board = z.infer<typeof documentSchema>
export type Geometry = z.infer<typeof geometrySchema>
export type Link = z.infer<typeof connectionSchema>
export type Stroke = Board['strokes'][number]
export type Viewport = z.infer<typeof viewportSchema>
export type DocumentMetadata = z.infer<typeof metadataSchema>
export type DocumentSnapshot = {
  metadata: DocumentMetadata
  board: Board
  viewport: Viewport
}

export type ValidationCode =
  | 'invalid_json'
  | 'too_large'
  | 'unsupported_version'
  | 'unknown_field'
  | 'invalid_coordinate'
  | 'schema_error'
  | 'duplicate_id'
  | 'missing_endpoint'
  | 'multiple_parents'
  | 'hierarchy_cycle'
  | 'invalid_view_ref'
  | 'unknown_parent'
  | 'revision_conflict'

export interface ValidationIssue {
  code: ValidationCode
  path: string
  entityId?: string
  message: string
}

export function createMetadata(
  title = DEFAULT_BOARD_TITLE,
  id: string = crypto.randomUUID(),
  now = new Date().toISOString(),
): DocumentMetadata {
  return { id, title, createdAt: now, updatedAt: now }
}

/**
 * Deterministic canonical JSON serialization for SHA-256 content fingerprinting:
 * - Object keys are sorted lexicographically and `undefined` properties are omitted.
 * - Array order is preserved (including node and structural sibling connection order).
 * - Negative zero (`-0`) is normalized to `0`.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value)
  }
  if (typeof value === 'number') {
    return Object.is(value, -0) ? '0' : JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return '[' + value.map(item => (item === undefined ? 'null' : canonicalJson(item))).join(',') + ']'
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>
    const keys = Object.keys(obj).filter(key => obj[key] !== undefined).sort()
    return '{' + keys.map(key => `${JSON.stringify(key)}:${canonicalJson(obj[key])}`).join(',') + '}'
  }
  throw new TypeError(`Cannot canonicalize value of type ${typeof value}`)
}

export async function computeBoardFingerprint(board: Board): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(board))
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

export function hierarchy(board: Board) {
  const nodes = new Map(board.nodes.map(node => [node.id, node]))
  const parents = new Map<string, string>()
  const children = new Map<string, string[]>()
  for (const edge of board.connections) {
    if (edge.kind !== 'hierarchy') continue
    parents.set(edge.target, edge.source)
    const siblings = children.get(edge.source) ?? []
    siblings.push(edge.target)
    children.set(edge.source, siblings)
  }
  const roots = board.nodes.filter(node => !parents.has(node.id)).map(node => node.id)
  const collapsed = new Set(board.collapsed)
  const representatives = new Map<string, string>()
  const visit: string[] = []
  const stack = roots.map(id => ({ id, hiddenBy: undefined as string | undefined }))
  while (stack.length) {
    const { id, hiddenBy } = stack.pop()!
    if (representatives.has(id)) continue
    representatives.set(id, hiddenBy ?? id)
    visit.push(id)
    const next = hiddenBy ?? (collapsed.has(id) ? id : undefined)
    for (const child of children.get(id) ?? []) stack.push({ id: child, hiddenBy: next })
  }
  const totals = new Map<string, number>()
  for (let i = visit.length - 1; i >= 0; i--) {
    const id = visit[i]
    const parent = parents.get(id)
    if (parent !== undefined) totals.set(parent, (totals.get(parent) ?? 0) + 1 + (totals.get(id) ?? 0))
  }
  const descendants = (id: string) => {
    const seen = new Set<string>()
    const pending = [...(children.get(id) ?? [])]
    while (pending.length) {
      const child = pending.pop()!
      if (seen.has(child)) continue
      seen.add(child)
      for (const next of children.get(child) ?? []) pending.push(next)
    }
    return seen
  }
  const representative = (id: string) => representatives.get(id) ?? id
  return { nodes, children, parents, roots, descendants, totals, representative, visited: visit.length }
}

export function project(board: Board, graph = hierarchy(board)) {
  return board.connections.flatMap(edge => {
    const source = graph.representative(edge.source)
    const target = graph.representative(edge.target)
    if (edge.kind === 'hierarchy' && (source !== edge.source || target !== edge.target)) return []
    if (source === target && (source !== edge.source || target !== edge.target)) return []
    return [{ ...edge, source, target, proxy: source !== edge.source || target !== edge.target }]
  })
}

export function incidentIndex<T extends Pick<Link, 'id' | 'source' | 'target'>>(links: T[]) {
  const incident = new Map<string, T[]>()
  for (const link of links) {
    for (const id of link.source === link.target ? [link.source] : [link.source, link.target]) {
      const list = incident.get(id) ?? []
      list.push(link)
      incident.set(id, list)
    }
  }
  return incident
}

export function neighborhood(id: string, links: Pick<Link, 'id' | 'source' | 'target'>[]) {
  const nodes = new Set([id])
  const edges = new Set<string>()
  for (const edge of links) {
    if (edge.source !== id && edge.target !== id) continue
    nodes.add(edge.source)
    nodes.add(edge.target)
    edges.add(edge.id)
  }
  return { nodes, edges }
}

export function toggle(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id]
}

export const defaultStyle: Link['style'] = {
  pattern: 'dashed', routing: 'curve', color: '#b4a0ce', width: 2, arrows: 'end',
}

export function formatZodPath(path: PropertyKey[], prefix = '') {
  const formatted = path.reduce<string>((acc, part) => {
    if (typeof part === 'number') return `${acc}[${part}]`
    const key = String(part)
    return acc ? `${acc}.${key}` : key
  }, '')
  if (!prefix) return formatted || 'root'
  return formatted ? `${prefix}.${formatted}` : prefix
}

export function mapZodIssues(issues: z.core.$ZodIssue[], prefix = ''): ValidationIssue[] {
  return issues.map(issue => {
    const path = formatZodPath(issue.path, prefix)
    const leaf = issue.path.at(-1)
    if (issue.code === 'unrecognized_keys') {
      return {
        code: 'unknown_field',
        path,
        message: `Unsupported field(s) at ${path}: ${issue.keys.join(', ')}`,
      }
    }
    if ((leaf === 'x' || leaf === 'y' || leaf === 'width' || leaf === 'height' || leaf === 'zoom') &&
        (issue.code === 'invalid_type' || issue.code === 'too_small' || issue.code === 'too_big')) {
      return {
        code: 'invalid_coordinate',
        path,
        message: `Invalid coordinate or dimension at ${path}: ${issue.message}`,
      }
    }
    return { code: 'schema_error', path, message: `${path}: ${issue.message}` }
  })
}

export function validateBoard(
  input: unknown,
  options: { allowV1?: boolean; prefix?: string } = {},
): { ok: true; board: Board } | { ok: false; issues: ValidationIssue[] } {
  const prefix = options.prefix ?? ''
  const pathOf = (sub: string) => (prefix ? `${prefix}.${sub}` : sub)
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      ok: false,
      issues: [{ code: 'schema_error', path: prefix || 'document', message: 'Document must be an object' }],
    }
  }
  const raw = input as Record<string, unknown>
  if (raw.version !== 2 && !(options.allowV1 && raw.version === 1)) {
    return {
      ok: false,
      issues: [{
        code: 'unsupported_version',
        path: pathOf('version'),
        message: `Unsupported document version: ${String(raw.version)}`,
      }],
    }
  }
  let candidate: unknown = raw
  if (options.allowV1 && raw.version === 1) {
    const v1Connections = z.array(connectionSchema.omit({ geometry: true })).safeParse(raw.connections)
    if (!v1Connections.success) {
      return { ok: false, issues: mapZodIssues(v1Connections.error.issues, pathOf('connections')) }
    }
    candidate = { ...raw, version: 2, connections: v1Connections.data }
  }
  const parsed = documentSchema.safeParse(candidate)
  if (!parsed.success) {
    return { ok: false, issues: mapZodIssues(parsed.error.issues, prefix) }
  }
  const board = parsed.data
  const issues: ValidationIssue[] = []
  const seenIds = new Set<string>()
  const recordId = (id: string, path: string) => {
    if (seenIds.has(id)) {
      issues.push({ code: 'duplicate_id', path, entityId: id, message: `Duplicate ID "${id}"` })
    } else seenIds.add(id)
  }
  board.nodes.forEach((node, index) => recordId(node.id, pathOf(`nodes[${index}].id`)))
  board.strokes.forEach((stroke, index) => recordId(stroke.id, pathOf(`strokes[${index}].id`)))
  board.connections.forEach((edge, index) => recordId(edge.id, pathOf(`connections[${index}].id`)))

  const nodeIds = new Set(board.nodes.map(node => node.id))
  const parents = new Map<string, string>()
  const relationIds = new Set<string>()
  board.connections.forEach((edge, index) => {
    if (!nodeIds.has(edge.source)) {
      issues.push({
        code: 'missing_endpoint',
        path: pathOf(`connections[${index}].source`),
        entityId: edge.id,
        message: `Connection "${edge.id}" references missing source "${edge.source}"`,
      })
    }
    if (!nodeIds.has(edge.target)) {
      issues.push({
        code: 'missing_endpoint',
        path: pathOf(`connections[${index}].target`),
        entityId: edge.id,
        message: `Connection "${edge.id}" references missing target "${edge.target}"`,
      })
    }
    if (edge.kind === 'hierarchy') {
      if (parents.has(edge.target)) {
        issues.push({
          code: 'multiple_parents',
          path: pathOf(`connections[${index}].target`),
          entityId: edge.target,
          message: `Multiple parents for node "${edge.target}"`,
        })
      } else {
        parents.set(edge.target, edge.source)
      }
    } else {
      relationIds.add(edge.id)
    }
  })

  if (!issues.some(issue => issue.code === 'missing_endpoint' || issue.code === 'multiple_parents')) {
    const graph = hierarchy(board)
    if (graph.visited !== nodeIds.size) {
      const cycleNode = board.nodes.find(node => !graph.totals.has(node.id) && graph.parents.has(node.id))?.id
      issues.push({
        code: 'hierarchy_cycle',
        path: pathOf('connections'),
        entityId: cycleNode,
        message: 'Hierarchy cycle detected in structural connections',
      })
    }
  }

  board.collapsed.forEach((id, index) => {
    if (!nodeIds.has(id)) {
      issues.push({
        code: 'invalid_view_ref',
        path: pathOf(`collapsed[${index}]`),
        entityId: id,
        message: `Unknown node ID "${id}" in collapsed list`,
      })
    }
  })
  board.openNotes.forEach((id, index) => {
    if (!relationIds.has(id)) {
      issues.push({
        code: 'invalid_view_ref',
        path: pathOf(`openNotes[${index}]`),
        entityId: id,
        message: `Unknown relation ID "${id}" in openNotes list`,
      })
    }
  })

  return issues.length ? { ok: false, issues } : { ok: true, board }
}

export function decode(raw: string): { board: Board; viewport: Viewport } {
  const parsed = z.object({
    board: z.object({ version: z.number() }).passthrough(),
    viewport: viewportSchema,
  }).parse(JSON.parse(raw))
  const validated = validateBoard(parsed.board, { allowV1: true })
  if (!validated.ok) throw new Error(validated.issues[0].message)
  return { board: validated.board, viewport: parsed.viewport }
}

export type History<T = Board> = { past: T[]; present: T; future: T[] }
export function record<T>(history: History<T>, present: T): History<T> {
  return present === history.present ? history : { past: [...history.past.slice(-49), history.present], present, future: [] }
}
export function undo<T>(history: History<T>): History<T> {
  const previous = history.past.at(-1)
  return previous ? { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future] } : history
}
export function redo<T>(history: History<T>): History<T> {
  const next = history.future[0]
  return next ? { past: [...history.past, history.present], present: next, future: history.future.slice(1) } : history
}
