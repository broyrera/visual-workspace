import { z } from 'zod'

const point = z.object({ x: z.number(), y: z.number() })
const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i)
const node = z.object({
  id: z.string(), position: point, title: z.string(), notes: z.string().optional(),
  tone: z.enum(['blue', 'purple', 'green', 'amber']), color: hexColor.optional(),
})
const style = z.object({
  pattern: z.enum(['solid', 'dashed', 'dotted']),
  routing: z.enum(['straight', 'curve', 'elbow']),
  color: hexColor,
  width: z.number().min(1).max(5),
  arrows: z.enum(['none', 'end', 'both']),
})
const geometry = z.object({
  control: point.optional(), waypoints: z.array(point).optional(),
  label: point.optional(), note: point.optional(),
})
const connection = z.object({
  id: z.string(), source: z.string(), target: z.string(),
  kind: z.enum(['hierarchy', 'relation']),
  title: z.string(), notes: z.string(), category: z.string(), style, geometry: geometry.optional(),
})
const documentSchema = z.object({
  version: z.literal(2), nodes: z.array(node), connections: z.array(connection),
  strokes: z.array(z.object({
    id: z.string(), position: point, points: z.array(point).min(1),
    width: z.number().positive(), height: z.number().positive(),
  })),
  collapsed: z.array(z.string()), openNotes: z.array(z.string()),
})
const viewportSchema = point.extend({ zoom: z.number().min(0.2).max(2.5) })
export type Point = z.infer<typeof point>
export type Board = z.infer<typeof documentSchema>
export type Geometry = z.infer<typeof geometry>
export type Link = z.infer<typeof connection>
export type Stroke = Board['strokes'][number]
export type Viewport = z.infer<typeof viewportSchema>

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

export function decode(raw: string): { board: Board; viewport: Viewport } {
  const parsed = z.object({ board: z.object({ version: z.number() }).passthrough(), viewport: viewportSchema }).parse(JSON.parse(raw))
  const board = documentSchema.parse(parsed.board.version === 1
    ? { ...parsed.board, version: 2, connections: z.array(connection.omit({ geometry: true })).parse(parsed.board.connections) }
    : parsed.board)
  const { viewport } = parsed
  const nodeIds = new Set(board.nodes.map(node => node.id))
  const ids = [...board.nodes, ...board.strokes, ...board.connections].map(item => item.id)
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate ID')
  const { parents, visited } = hierarchy(board)
  if (parents.size !== board.connections.filter(link => link.kind === 'hierarchy').length) throw new Error('Multiple parents')
  for (const edge of board.connections) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) throw new Error('Missing endpoint')
  }
  if (visited !== nodeIds.size) throw new Error('Hierarchy cycle')
  const relationIds = new Set(board.connections.filter(link => link.kind === 'relation').map(link => link.id))
  if (board.collapsed.some(id => !nodeIds.has(id)) || board.openNotes.some(id => !relationIds.has(id))) {
    throw new Error('Unknown view ID')
  }
  return { board, viewport }
}

export type History = { past: Board[]; present: Board; future: Board[] }
export function record(history: History, board: Board): History {
  return board === history.present ? history : { past: [...history.past.slice(-49), history.present], present: board, future: [] }
}
export function undo(history: History): History {
  const previous = history.past.at(-1)
  return previous ? { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future] } : history
}
export function redo(history: History): History {
  const next = history.future[0]
  return next ? { past: [...history.past, history.present], present: next, future: history.future.slice(1) } : history
}
