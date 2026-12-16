import { z } from 'zod'
import {
  DEFAULT_BOARD_TITLE, MAX_DOCUMENT_BYTES,
  canonicalJson, computeBoardFingerprint, connectionSchema, createMetadata,
  defaultStyle, documentSchema, geometrySchema, hexColorSchema, hierarchy,
  linkStyleSchema, mapZodIssues, metadataSchema, neighborhood, nodeSchema,
  pointSchema, validateBoard, viewportSchema,
  type Board, type DocumentMetadata, type DocumentSnapshot, type Link,
  type Point, type ValidationIssue, type Viewport,
} from './domain.ts'
import type { InteractionKind, PreparedTransaction } from './command-types.ts'
import type { DocumentState } from './editor-state.ts'
import type { Direction, LayoutPlan, LayoutProvider, LayoutRequest } from './layout.ts'
import type { Box } from './routing.ts'
import { BoxIndex } from './spatial.ts'
import { commitTransaction, prepareTransaction } from './transactions.ts'
import { enclosing } from './viewport.ts'

export { canonicalJson, computeBoardFingerprint }

const CARD_SIZE = { width: 178, height: 48 }
const DEFAULT_SPACING = 45
const DEFAULT_LEVELS = 125

export const compactNodeSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  parent: z.string().min(1).optional(),
  notes: z.string().optional(),
  tone: z.enum(['blue', 'purple', 'green', 'amber']).optional(),
  color: hexColorSchema.optional(),
  collapsed: z.boolean().optional(),
  position: pointSchema.optional(),
}).strict()

export const compactRelationSchema = z.object({
  id: z.string().min(1).optional(),
  source: z.string().min(1),
  target: z.string().min(1),
  title: z.string().optional(),
  category: z.string().optional(),
  notes: z.string().optional(),
  style: linkStyleSchema.partial().strict().optional(),
}).strict()

export const compactExchangeSchema = z.object({
  format: z.literal('visual-workspace'),
  version: z.literal(1),
  title: z.string().min(1).optional(),
  direction: z.enum(['RIGHT', 'LEFT', 'DOWN', 'UP']).optional(),
  nodes: z.array(compactNodeSchema),
  relations: z.array(compactRelationSchema).optional(),
}).strict()

export const fullDocumentExportSchema = z.object({
  format: z.literal('visual-workspace-document'),
  version: z.literal(1),
  metadata: metadataSchema,
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  exportedAt: z.iso.datetime(),
  document: documentSchema,
  viewport: viewportSchema.optional(),
}).strict()

export const contextScopeSchema = z.enum(['board', 'selection', 'subtree', 'neighborhood'])

export const contextExportSchema = z.object({
  format: z.literal('visual-workspace-context'),
  version: z.literal(1),
  documentId: z.string().min(1),
  title: z.string().min(1),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  scope: contextScopeSchema,
  focusIds: z.array(z.string().min(1)),
  nodes: z.array(z.object({
    id: z.string().min(1),
    title: z.string(),
    parent: z.string().min(1).optional(),
    notes: z.string().optional(),
    tone: nodeSchema.shape.tone,
    color: hexColorSchema.optional(),
    collapsed: z.boolean(),
    childCount: z.number().int().nonnegative(),
    descendantCount: z.number().int().nonnegative(),
    position: pointSchema.optional(),
  }).strict()),
  relations: z.array(z.object({
    id: z.string().min(1),
    source: z.string().min(1),
    target: z.string().min(1),
    title: z.string(),
    category: z.string(),
    notes: z.string().optional(),
    style: linkStyleSchema.optional(),
    geometry: geometrySchema.optional(),
  }).strict()),
  hierarchyConnections: z.array(z.object({
    id: z.string().min(1),
    source: z.string().min(1),
    target: z.string().min(1),
    title: z.string(),
    notes: z.string().optional(),
    style: linkStyleSchema.optional(),
  }).strict()),
  boundaryConnections: z.array(z.object({
    id: z.string().min(1),
    kind: connectionSchema.shape.kind,
    insideId: z.string().min(1),
    outsideId: z.string().min(1),
    outsideTitle: z.string(),
    direction: z.enum(['incoming', 'outgoing']),
    title: z.string(),
    category: z.string(),
  }).strict()),
  omitted: z.object({
    notes: z.boolean(),
    geometry: z.boolean(),
    strokes: z.number().int().nonnegative(),
  }).strict(),
}).strict()

export type CompactNode = z.infer<typeof compactNodeSchema>
export type CompactRelation = z.infer<typeof compactRelationSchema>
export type CompactExchange = z.infer<typeof compactExchangeSchema>
export type FullDocumentExport = z.infer<typeof fullDocumentExportSchema>
export type ContextScope = z.infer<typeof contextScopeSchema>
export type ContextExport = z.infer<typeof contextExportSchema>

export interface ImportWarning {
  code:
    | 'fingerprint_mismatch'
    | 'id_remapped'
    | 'layout_fallback'
    | 'layout_warning'
    | 'position_overlap'
    | 'viewport_ignored_on_append'
  message: string
  entityId?: string
}

export interface CompileOptions {
  existingDocument?: Board
  mode: 'replace' | 'append'
  direction?: Direction
  layoutProvider?: LayoutProvider
  signal?: AbortSignal
}

export type CompileResult =
  | {
      ok: true
      board: Board
      title?: string
      idMapping: Record<string, string>
      warnings: ImportWarning[]
      usedFallbackLayout: boolean
    }
  | { ok: false; issues: ValidationIssue[] }

export interface PreparedImport {
  sourceFormat: 'visual-workspace-document' | 'visual-workspace' | 'legacy-snapshot'
  mode: 'replace' | 'append'
  baseDocumentId: string
  baseEditorRevision: string
  nextState: DocumentState
  nextViewport?: Viewport
  transaction: PreparedTransaction
  summary: {
    addedNodes: number
    addedConnections: number
    addedStrokes: number
    totalNodes: number
    totalConnections: number
    totalStrokes: number
    remappedIds: Record<string, string>
    usedFallbackLayout: boolean
  }
  warnings: ImportWarning[]
}

export async function exportDocument(snapshot: DocumentSnapshot): Promise<FullDocumentExport> {
  return {
    format: 'visual-workspace-document',
    version: 1,
    metadata: snapshot.metadata,
    fingerprint: await computeBoardFingerprint(snapshot.board),
    exportedAt: new Date().toISOString(),
    document: snapshot.board,
    viewport: snapshot.viewport,
  }
}

export function exportCompactExchange(
  board: Board,
  metadata: DocumentMetadata,
  options: { includePositions?: boolean } = {},
): CompactExchange {
  const graph = hierarchy(board)
  const collapsed = new Set(board.collapsed)
  return {
    format: 'visual-workspace',
    version: 1,
    title: metadata.title,
    nodes: board.nodes.map(node => ({
      id: node.id,
      title: node.title,
      ...(graph.parents.has(node.id) ? { parent: graph.parents.get(node.id) } : {}),
      ...(node.notes !== undefined ? { notes: node.notes } : {}),
      tone: node.tone,
      ...(node.color !== undefined ? { color: node.color } : {}),
      ...(collapsed.has(node.id) ? { collapsed: true } : {}),
      ...(options.includePositions ? { position: node.position } : {}),
    })),
    relations: board.connections
      .filter(link => link.kind === 'relation')
      .map(link => ({
        id: link.id,
        source: link.source,
        target: link.target,
        ...(link.title ? { title: link.title } : {}),
        ...(link.category ? { category: link.category } : {}),
        ...(link.notes ? { notes: link.notes } : {}),
        style: link.style,
      })),
  }
}

export async function exportContext(
  board: Board,
  metadata: DocumentMetadata,
  options: {
    scope: ContextScope
    focusIds?: string[]
    includeNotes?: boolean
    includeGeometry?: boolean
  },
): Promise<ContextExport> {
  const includeNotes = options.includeNotes ?? true
  const includeGeometry = options.includeGeometry ?? true
  const graph = hierarchy(board)
  const validFocus = (options.focusIds ?? []).filter(id => graph.nodes.has(id))
  const included = new Set<string>()

  if (options.scope === 'board') {
    for (const node of board.nodes) included.add(node.id)
  } else if (options.scope === 'selection') {
    for (const id of validFocus) included.add(id)
  } else if (options.scope === 'subtree') {
    for (const id of validFocus) {
      included.add(id)
      for (const descendant of graph.descendants(id)) included.add(descendant)
    }
  } else {
    for (const id of validFocus) {
      const hop = neighborhood(id, board.connections)
      for (const member of hop.nodes) included.add(member)
    }
  }

  const collapsed = new Set(board.collapsed)
  const nodes = board.nodes
    .filter(node => included.has(node.id))
    .map(node => {
      const parent = graph.parents.get(node.id)
      return {
        id: node.id,
        title: node.title,
        ...(parent && included.has(parent) ? { parent } : {}),
        ...(includeNotes && node.notes !== undefined ? { notes: node.notes } : {}),
        tone: node.tone,
        ...(node.color !== undefined ? { color: node.color } : {}),
        collapsed: collapsed.has(node.id),
        childCount: graph.children.get(node.id)?.length ?? 0,
        descendantCount: graph.totals.get(node.id) ?? 0,
        ...(includeGeometry ? { position: node.position } : {}),
      }
    })

  const relations: ContextExport['relations'] = []
  const hierarchyConnections: ContextExport['hierarchyConnections'] = []
  const boundaryConnections: ContextExport['boundaryConnections'] = []

  for (const edge of board.connections) {
    const sourceIn = included.has(edge.source)
    const targetIn = included.has(edge.target)
    if (sourceIn && targetIn) {
      if (edge.kind === 'hierarchy') {
        hierarchyConnections.push({
          id: edge.id,
          source: edge.source,
          target: edge.target,
          title: edge.title,
          ...(includeNotes && edge.notes ? { notes: edge.notes } : {}),
          ...(includeGeometry ? { style: edge.style } : {}),
        })
      } else {
        relations.push({
          id: edge.id,
          source: edge.source,
          target: edge.target,
          title: edge.title,
          category: edge.category,
          ...(includeNotes && edge.notes ? { notes: edge.notes } : {}),
          ...(includeGeometry ? { style: edge.style, ...(edge.geometry ? { geometry: edge.geometry } : {}) } : {}),
        })
      }
      continue
    }
    if (!sourceIn && !targetIn) continue
    const insideId = sourceIn ? edge.source : edge.target
    const outsideId = sourceIn ? edge.target : edge.source
    const outsideTitle = graph.nodes.get(outsideId)?.title ?? outsideId
    boundaryConnections.push({
      id: edge.id,
      kind: edge.kind,
      insideId,
      outsideId,
      outsideTitle,
      direction: sourceIn ? 'outgoing' : 'incoming',
      title: edge.title,
      category: edge.category,
    })
  }

  return {
    format: 'visual-workspace-context',
    version: 1,
    documentId: metadata.id,
    title: metadata.title,
    fingerprint: await computeBoardFingerprint(board),
    scope: options.scope,
    focusIds: validFocus,
    nodes,
    relations,
    hierarchyConnections,
    boundaryConnections,
    omitted: {
      notes: !includeNotes,
      geometry: !includeGeometry,
      strokes: board.strokes.length,
    },
  }
}

export function deterministicTreeFallback(board: Board, request: LayoutRequest): LayoutPlan {
  const graph = hierarchy(board)
  const spacingX = request.direction === 'LEFT' || request.direction === 'RIGHT' ? request.levels : request.spacing
  const spacingY = request.direction === 'LEFT' || request.direction === 'RIGHT' ? request.spacing : request.levels
  const stepX = CARD_SIZE.width + spacingX
  const stepY = CARD_SIZE.height + spacingY

  const span = new Map<string, number>()
  const postOrder: string[] = []
  const stack = graph.roots.map(id => ({ id, expanded: false }))
  const seen = new Set<string>()
  while (stack.length) {
    const top = stack.pop()!
    if (top.expanded) {
      postOrder.push(top.id)
      continue
    }
    if (seen.has(top.id)) continue
    seen.add(top.id)
    stack.push({ id: top.id, expanded: true })
    const children = graph.children.get(top.id) ?? []
    for (let i = children.length - 1; i >= 0; i--) stack.push({ id: children[i], expanded: false })
  }
  for (const id of postOrder) {
    const children = graph.children.get(id) ?? []
    const total = children.reduce((sum, child) => sum + (span.get(child) ?? 1), 0)
    span.set(id, Math.max(1, total))
  }

  const positions = new Map<string, Point>()
  const placeStack: Array<{ id: string; depth: number; slotStart: number }> = []
  let rootSlot = 0
  for (const root of graph.roots) {
    placeStack.push({ id: root, depth: 0, slotStart: rootSlot })
    rootSlot += span.get(root) ?? 1
  }
  while (placeStack.length) {
    const { id, depth, slotStart } = placeStack.pop()!
    const mySpan = span.get(id) ?? 1
    const cross = (slotStart + (mySpan - 1) / 2) * (request.direction === 'LEFT' || request.direction === 'RIGHT' ? stepY : stepX)
    const main = depth * (request.direction === 'LEFT' || request.direction === 'RIGHT' ? stepX : stepY)
    const point: Point =
      request.direction === 'RIGHT' ? { x: main, y: cross }
        : request.direction === 'LEFT' ? { x: -main, y: cross }
          : request.direction === 'DOWN' ? { x: cross, y: main }
            : { x: cross, y: -main }
    positions.set(id, point)
    let childSlot = slotStart
    const children = graph.children.get(id) ?? []
    const queued: typeof placeStack = []
    for (const child of children) {
      queued.push({ id: child, depth: depth + 1, slotStart: childSlot })
      childSlot += span.get(child) ?? 1
    }
    for (let i = queued.length - 1; i >= 0; i--) placeStack.push(queued[i])
  }

  return {
    positions,
    warnings: ['Fallback tree layout was used because ELK layout was unavailable.'],
    fallbackUsed: true,
    reason: 'elk_unavailable',
  }
}

function boardBoxes(board: Board): Box[] {
  return [
    ...board.nodes.map(node => ({ ...node.position, ...CARD_SIZE })),
    ...board.strokes.map(stroke => ({ ...stroke.position, width: stroke.width, height: stroke.height })),
  ]
}

function findNonOverlappingOffset(existing: Box[], incoming: Box[]): Point {
  if (!existing.length || !incoming.length) return { x: 0, y: 0 }
  const index = new BoxIndex()
  for (const box of existing) index.add(box)
  const overlapsExisting = (dx: number, dy: number) =>
    incoming.some(box => index.intersects({ x: box.x + dx, y: box.y + dy, width: box.width, height: box.height }, 24))
  if (!overlapsExisting(0, 0)) return { x: 0, y: 0 }

  const existingBounds = enclosing(existing)!
  const incomingBounds = enclosing(incoming)!
  const gap = 96
  const candidates: Point[] = []
  for (let row = 0; row <= 8; row++) {
    const dyBase = row === 0 ? 0 : row * (incomingBounds.height + gap)
    candidates.push(
      { x: existingBounds.x + existingBounds.width + gap - incomingBounds.x, y: existingBounds.y - incomingBounds.y + dyBase },
      { x: existingBounds.x - incomingBounds.x + dyBase, y: existingBounds.y + existingBounds.height + gap - incomingBounds.y },
    )
  }
  for (let step = 2; step <= 24; step++) {
    candidates.push(
      { x: existingBounds.x + existingBounds.width + gap * step - incomingBounds.x, y: existingBounds.y - incomingBounds.y },
      { x: existingBounds.x - incomingBounds.x, y: existingBounds.y + existingBounds.height + gap * step - incomingBounds.y },
    )
  }
  return candidates.find(offset => !overlapsExisting(offset.x, offset.y)) ?? candidates[0]
}

function setSafeEntry(record: Record<string, string>, key: string, value: string) {
  Object.defineProperty(record, key, { value, enumerable: true, writable: true, configurable: true })
}

function allocateExplicitId(desired: string, used: Set<string>, mapping: Record<string, string>) {
  if (!used.has(desired)) {
    used.add(desired)
    return desired
  }
  let suffix = 2
  while (used.has(`${desired}-${suffix}`)) suffix++
  const allocated = `${desired}-${suffix}`
  used.add(allocated)
  setSafeEntry(mapping, desired, allocated)
  return allocated
}

function allocateGeneratedId(desired: string, used: Set<string>) {
  if (!used.has(desired)) {
    used.add(desired)
    return desired
  }
  let suffix = 2
  while (used.has(`${desired}-${suffix}`)) suffix++
  const allocated = `${desired}-${suffix}`
  used.add(allocated)
  return allocated
}

function isAbortError(error: unknown) {
  return error instanceof Error && (error.name === 'AbortError' || error.message.includes('aborted'))
}

export async function compileExchange(input: unknown, options: CompileOptions): Promise<CompileResult> {
  options.signal?.throwIfAborted()
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, issues: [{ code: 'schema_error', path: 'root', message: 'Exchange payload must be an object' }] }
  }
  const raw = input as Record<string, unknown>
  if (raw.format !== 'visual-workspace') {
    return {
      ok: false,
      issues: [{ code: 'schema_error', path: 'format', message: 'Expected format "visual-workspace"' }],
    }
  }
  if (raw.version !== 1) {
    return {
      ok: false,
      issues: [{ code: 'unsupported_version', path: 'version', message: `Unsupported exchange version: ${String(raw.version)}` }],
    }
  }
  const parsed = compactExchangeSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, issues: mapZodIssues(parsed.error.issues) }
  }
  const exchange = parsed.data
  const issues: ValidationIssue[] = []
  const nodeIds = new Set<string>()
  const seenIds = new Set<string>()

  exchange.nodes.forEach((node, index) => {
    if (seenIds.has(node.id)) {
      issues.push({ code: 'duplicate_id', path: `nodes[${index}].id`, entityId: node.id, message: `Duplicate node ID "${node.id}"` })
    } else {
      seenIds.add(node.id)
      nodeIds.add(node.id)
    }
  })
  exchange.nodes.forEach((node, index) => {
    if (node.parent && !nodeIds.has(node.parent)) {
      issues.push({
        code: 'unknown_parent',
        path: `nodes[${index}].parent`,
        entityId: node.id,
        message: `Node "${node.id}" references unknown parent "${node.parent}"`,
      })
    }
  })
  ;(exchange.relations ?? []).forEach((relation, index) => {
    if (relation.id) {
      if (seenIds.has(relation.id)) {
        issues.push({
          code: 'duplicate_id',
          path: `relations[${index}].id`,
          entityId: relation.id,
          message: `Duplicate ID "${relation.id}"`,
        })
      } else {
        seenIds.add(relation.id)
      }
    }
    if (!nodeIds.has(relation.source)) {
      issues.push({
        code: 'missing_endpoint',
        path: `relations[${index}].source`,
        entityId: relation.id,
        message: `Relation source "${relation.source}" does not exist in nodes`,
      })
    }
    if (!nodeIds.has(relation.target)) {
      issues.push({
        code: 'missing_endpoint',
        path: `relations[${index}].target`,
        entityId: relation.id,
        message: `Relation target "${relation.target}" does not exist in nodes`,
      })
    }
  })

  if (issues.length) return { ok: false, issues }

  // Verify hierarchy acyclicity on incoming nodes before layout.
  const preConnections: Link[] = []
  for (const node of exchange.nodes) {
    if (!node.parent) continue
    preConnections.push({
      id: `${node.parent}->${node.id}`,
      source: node.parent,
      target: node.id,
      kind: 'hierarchy',
      title: '',
      notes: '',
      category: '',
      style: defaultStyle,
    })
  }
  const preBoard: Board = {
    version: 2,
    nodes: exchange.nodes.map(node => ({
      id: node.id,
      position: node.position ?? { x: 0, y: 0 },
      title: node.title,
      ...(node.notes !== undefined ? { notes: node.notes } : {}),
      tone: node.tone ?? 'blue',
      ...(node.color !== undefined ? { color: node.color } : {}),
    })),
    connections: preConnections,
    strokes: [],
    collapsed: exchange.nodes.filter(node => node.collapsed).map(node => node.id),
    openNotes: [],
  }
  const preGraph = hierarchy(preBoard)
  if (preGraph.visited !== preBoard.nodes.length) {
    return {
      ok: false,
      issues: [{
        code: 'hierarchy_cycle',
        path: 'nodes',
        message: 'Hierarchy cycle detected in compact exchange parent references',
      }],
    }
  }

  const unpositioned = exchange.nodes.filter(node => !node.position)
  const warnings: ImportWarning[] = []
  let usedFallbackLayout = false
  let laidOutPositions = new Map<string, Point>()

  if (unpositioned.length) {
    const request: LayoutRequest = {
      scope: 'all',
      direction: options.direction ?? exchange.direction ?? 'RIGHT',
      spacing: DEFAULT_SPACING,
      levels: DEFAULT_LEVELS,
    }
    let plan: LayoutPlan | undefined
    if (options.layoutProvider) {
      try {
        plan = await options.layoutProvider.compute(preBoard, request, undefined, options.signal)
      } catch (error) {
        if (isAbortError(error)) throw error
        plan = deterministicTreeFallback(preBoard, request)
        warnings.push({
          code: 'layout_fallback',
          message: `ELK layout failed (${error instanceof Error ? error.message : 'unknown error'}); deterministic fallback placement was used.`,
        })
      }
    } else {
      plan = deterministicTreeFallback(preBoard, request)
    }
    options.signal?.throwIfAborted()

    for (const msg of plan.warnings) {
      if (!warnings.some(w => w.message === msg)) {
        warnings.push({
          code: plan.fallbackUsed ? 'layout_fallback' : 'layout_warning',
          message: msg,
        })
      }
    }

    const invalidIds = unpositioned
      .filter(node => {
        const pos = plan.positions.get(node.id)
        return !pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)
      })
      .map(node => node.id)

    if (invalidIds.length) {
      const fallback = deterministicTreeFallback(preBoard, request)
      usedFallbackLayout = true
      laidOutPositions = fallback.positions
      warnings.push({
        code: 'layout_fallback',
        message: `Layout provider returned incomplete or invalid positions for node(s): ${invalidIds.join(', ')}; deterministic fallback placement was used.`,
      })
    } else {
      usedFallbackLayout = plan.fallbackUsed
      laidOutPositions = plan.positions
    }
  }

  const existing = options.mode === 'append' ? options.existingDocument : undefined
  const usedIds = new Set<string>(
    existing
      ? [
          ...existing.nodes.map(node => node.id),
          ...existing.connections.map(edge => edge.id),
          ...existing.strokes.map(stroke => stroke.id),
        ]
      : [],
  )
  const idMapping: Record<string, string> = {}
  const mapNodeId = new Map<string, string>()
  for (const node of exchange.nodes) {
    mapNodeId.set(node.id, allocateExplicitId(node.id, usedIds, idMapping))
  }

  // Reserve explicitly requested relation IDs before generating hierarchy or anonymous relation IDs.
  const explicitRelationIds = new Map<number, string>()
  ;(exchange.relations ?? []).forEach((relation, index) => {
    if (relation.id) {
      explicitRelationIds.set(index, allocateExplicitId(relation.id, usedIds, idMapping))
    }
  })

  const explicitItems: Array<{ id: string; title: string; box: Box }> = []
  const unpositionedBoxes: Array<{ id: string; box: Box }> = []
  const initialPositions = new Map<string, Point>()

  for (const node of exchange.nodes) {
    const nextId = mapNodeId.get(node.id)!
    const pos = node.position ?? laidOutPositions.get(node.id)!
    initialPositions.set(nextId, pos)
    if (node.position) {
      explicitItems.push({ id: nextId, title: node.title, box: { ...node.position, ...CARD_SIZE } })
    } else {
      unpositionedBoxes.push({ id: nextId, box: { ...pos, ...CARD_SIZE } })
    }
  }

  const existingBoxes = existing ? boardBoxes(existing) : []

  // Warn on overlaps involving explicitly positioned nodes while preserving their exact coordinates.
  if (explicitItems.length) {
    const overlapIndex = new BoxIndex()
    for (const box of existingBoxes) overlapIndex.add(box)
    for (const item of explicitItems) {
      if (overlapIndex.intersects(item.box, 0)) {
        warnings.push({
          code: 'position_overlap',
          entityId: item.id,
          message: `Explicit position for node "${item.title}" (${item.id}) overlaps another node or existing content.`,
        })
      }
      overlapIndex.add(item.box)
    }
  }

  // Shift automatically positioned nodes clear of existing content and explicitly positioned nodes.
  if (unpositionedBoxes.length && (existingBoxes.length || explicitItems.length)) {
    const obstacles: Box[] = [
      ...existingBoxes,
      ...explicitItems.map(item => item.box),
    ]
    const shift = findNonOverlappingOffset(obstacles, unpositionedBoxes.map(item => item.box))
    if (shift.x || shift.y) {
      for (const item of unpositionedBoxes) {
        const cur = initialPositions.get(item.id)!
        initialPositions.set(item.id, { x: cur.x + shift.x, y: cur.y + shift.y })
      }
    }
  }

  for (const [oldId, newId] of Object.entries(idMapping)) {
    warnings.push({
      code: 'id_remapped',
      entityId: newId,
      message: `Existing ID "${oldId}" collided and was remapped to "${newId}".`,
    })
  }

  const compiledNodes: Board['nodes'] = exchange.nodes.map(node => {
    const nextId = mapNodeId.get(node.id)!
    return {
      id: nextId,
      position: initialPositions.get(nextId)!,
      title: node.title,
      ...(node.notes !== undefined ? { notes: node.notes } : {}),
      tone: node.tone ?? 'blue',
      ...(node.color !== undefined ? { color: node.color } : {}),
    }
  })

  const compiledConnections: Link[] = []
  for (const node of exchange.nodes) {
    if (!node.parent) continue
    const source = mapNodeId.get(node.parent)!
    const target = mapNodeId.get(node.id)!
    const id = allocateGeneratedId(`${source}-${target}`, usedIds)
    compiledConnections.push({
      id,
      source,
      target,
      kind: 'hierarchy',
      title: '',
      notes: '',
      category: '',
      style: defaultStyle,
    })
  }
  ;(exchange.relations ?? []).forEach((relation, index) => {
    const source = mapNodeId.get(relation.source)!
    const target = mapNodeId.get(relation.target)!
    const id = explicitRelationIds.get(index) ?? allocateGeneratedId(`rel-${index + 1}-${source}-${target}`, usedIds)
    compiledConnections.push({
      id,
      source,
      target,
      kind: 'relation',
      title: relation.title ?? '',
      notes: relation.notes ?? '',
      category: relation.category ?? '',
      style: { ...defaultStyle, ...relation.style },
    })
  })

  const compiledCollapsed = exchange.nodes
    .filter(node => node.collapsed)
    .map(node => mapNodeId.get(node.id)!)

  const candidateBoard: Board = existing
    ? {
        version: 2,
        nodes: [...existing.nodes, ...compiledNodes],
        connections: [...existing.connections, ...compiledConnections],
        strokes: existing.strokes,
        collapsed: [...existing.collapsed, ...compiledCollapsed],
        openNotes: existing.openNotes,
      }
    : {
        version: 2,
        nodes: compiledNodes,
        connections: compiledConnections,
        strokes: [],
        collapsed: compiledCollapsed,
        openNotes: [],
      }

  const validated = validateBoard(candidateBoard)
  if (!validated.ok) return { ok: false, issues: validated.issues }

  return {
    ok: true,
    board: validated.board,
    title: exchange.title,
    idMapping,
    warnings,
    usedFallbackLayout,
  }
}

export async function prepareImport(
  rawText: string,
  options: {
    mode: 'replace' | 'append'
    current: DocumentState
    baseEditorRevision: string
    layoutProvider?: LayoutProvider
    signal?: AbortSignal
  },
): Promise<{ ok: true; prepared: PreparedImport } | { ok: false; issues: ValidationIssue[] }> {
  options.signal?.throwIfAborted()
  const byteLength = new TextEncoder().encode(rawText).byteLength
  if (byteLength > MAX_DOCUMENT_BYTES) {
    return {
      ok: false,
      issues: [{
        code: 'too_large',
        path: 'root',
        message: `Import payload (${byteLength} bytes) exceeds maximum allowed size (${MAX_DOCUMENT_BYTES} bytes)`,
      }],
    }
  }

  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(rawText)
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

  if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
    return {
      ok: false,
      issues: [{ code: 'schema_error', path: 'root', message: 'Import JSON must be an object' }],
    }
  }

  const raw = parsedJson as Record<string, unknown>
  const now = new Date().toISOString()

  if (raw.format === 'visual-workspace') {
    const compiled = await compileExchange(raw, {
      existingDocument: options.mode === 'append' ? options.current.board : undefined,
      mode: options.mode,
      layoutProvider: options.layoutProvider,
      signal: options.signal,
    })
    if (!compiled.ok) return compiled
    const nextMeta: DocumentMetadata =
      options.mode === 'append'
        ? { ...options.current.metadata, updatedAt: now }
        : createMetadata(compiled.title ?? 'Imported diagram')
    const baseSnapshot: DocumentSnapshot & { editorRevision: string } = {
      ...options.current,
      viewport: { x: 0, y: 0, zoom: 1 },
      editorRevision: options.baseEditorRevision,
    }
    const txCommand = options.mode === 'replace'
      ? { type: 'replaceDocument' as const, state: { board: compiled.board, metadata: nextMeta } }
      : {
          type: 'appendDocument' as const,
          additions: {
            nodes: compiled.board.nodes.slice(options.current.board.nodes.length),
            connections: compiled.board.connections.slice(options.current.board.connections.length),
            strokes: compiled.board.strokes.slice(options.current.board.strokes.length),
            collapsed: compiled.board.collapsed.slice(options.current.board.collapsed.length),
            openNotes: compiled.board.openNotes.slice(options.current.board.openNotes.length),
          },
        }
    const preparedTx = await prepareTransaction(baseSnapshot, {
      actor: 'import',
      commands: [txCommand],
      requiresBackup: options.mode === 'replace',
      warnings: compiled.warnings.map(w => w.message),
    })
    if (!preparedTx.ok) {
      return { ok: false, issues: preparedTx.issues.map(({ code, path, entityId, message }) => ({ code: code as ValidationIssue['code'], path, entityId, message })) }
    }

    return {
      ok: true,
      prepared: {
        sourceFormat: 'visual-workspace',
        mode: options.mode,
        baseDocumentId: options.current.metadata.id,
        baseEditorRevision: options.baseEditorRevision,
        nextState: { board: compiled.board, metadata: nextMeta },
        transaction: preparedTx.prepared,
        summary: {
          addedNodes: options.mode === 'append'
            ? compiled.board.nodes.length - options.current.board.nodes.length
            : compiled.board.nodes.length,
          addedConnections: options.mode === 'append'
            ? compiled.board.connections.length - options.current.board.connections.length
            : compiled.board.connections.length,
          addedStrokes: 0,
          totalNodes: compiled.board.nodes.length,
          totalConnections: compiled.board.connections.length,
          totalStrokes: compiled.board.strokes.length,
          remappedIds: compiled.idMapping,
          usedFallbackLayout: compiled.usedFallbackLayout,
        },
        warnings: compiled.warnings,
      },
    }
  }

  let sourceFormat: PreparedImport['sourceFormat']
  let importedBoard: Board
  let importedMetadata: DocumentMetadata | undefined
  let importedViewport: Viewport | undefined
  const warnings: ImportWarning[] = []

  if (raw.format === 'visual-workspace-document') {
    if (raw.version !== 1) {
      return {
        ok: false,
        issues: [{
          code: 'unsupported_version',
          path: 'version',
          message: `Unsupported document export version: ${String(raw.version)}`,
        }],
      }
    }
    const envelope = fullDocumentExportSchema.safeParse(raw)
    if (!envelope.success) {
      return { ok: false, issues: mapZodIssues(envelope.error.issues) }
    }
    const boardCheck = validateBoard(envelope.data.document, { prefix: 'document' })
    if (!boardCheck.ok) return boardCheck
    const actualFingerprint = await computeBoardFingerprint(boardCheck.board)
    options.signal?.throwIfAborted()
    if (actualFingerprint !== envelope.data.fingerprint) {
      warnings.push({
        code: 'fingerprint_mismatch',
        message: 'Document content does not match its exported SHA-256 fingerprint.',
      })
    }
    sourceFormat = 'visual-workspace-document'
    importedBoard = boardCheck.board
    importedMetadata = envelope.data.metadata
    importedViewport = envelope.data.viewport
  } else if ('board' in raw && 'viewport' in raw && !('format' in raw)) {
    const legacyBoardCheck = validateBoard(raw.board, { allowV1: true, prefix: 'board' })
    if (!legacyBoardCheck.ok) return legacyBoardCheck
    const vp = viewportSchema.safeParse(raw.viewport)
    if (!vp.success) return { ok: false, issues: mapZodIssues(vp.error.issues, 'viewport') }
    sourceFormat = 'legacy-snapshot'
    importedBoard = legacyBoardCheck.board
    importedViewport = vp.data
  } else {
    return {
      ok: false,
      issues: [{
        code: 'schema_error',
        path: 'format',
        message: 'Expected format "visual-workspace-document" or "visual-workspace"',
      }],
    }
  }

  if (options.mode === 'replace') {
    const nextMeta = importedMetadata
      ? { ...importedMetadata }
      : createMetadata(DEFAULT_BOARD_TITLE)
    const preparedTx = await prepareTransaction(
      { ...options.current, viewport: { x: 0, y: 0, zoom: 1 }, editorRevision: options.baseEditorRevision },
      {
        actor: 'import',
        commands: [{ type: 'replaceDocument', state: { board: importedBoard, metadata: nextMeta } }],
        nextViewport: importedViewport,
        requiresBackup: true,
        warnings: warnings.map(w => w.message),
      },
    )
    if (!preparedTx.ok) {
      return { ok: false, issues: preparedTx.issues.map(({ code, path, entityId, message }) => ({ code: code as ValidationIssue['code'], path, entityId, message })) }
    }
    return {
      ok: true,
      prepared: {
        sourceFormat,
        mode: 'replace',
        baseDocumentId: options.current.metadata.id,
        baseEditorRevision: options.baseEditorRevision,
        nextState: { board: importedBoard, metadata: nextMeta },
        nextViewport: importedViewport,
        transaction: preparedTx.prepared,
        summary: {
          addedNodes: importedBoard.nodes.length,
          addedConnections: importedBoard.connections.length,
          addedStrokes: importedBoard.strokes.length,
          totalNodes: importedBoard.nodes.length,
          totalConnections: importedBoard.connections.length,
          totalStrokes: importedBoard.strokes.length,
          remappedIds: {},
          usedFallbackLayout: false,
        },
        warnings,
      },
    }
  }

  // Append lossless/legacy snapshot cleanly without colliding IDs or mutating existing items.
  if (importedViewport) {
    warnings.push({
      code: 'viewport_ignored_on_append',
      message: 'Imported viewport was ignored because append mode preserves the current view.',
    })
  }

  const existing = options.current.board
  const usedIds = new Set<string>([
    ...existing.nodes.map(node => node.id),
    ...existing.connections.map(edge => edge.id),
    ...existing.strokes.map(stroke => stroke.id),
  ])
  const remappedIds: Record<string, string> = {}
  const idMap = new Map<string, string>()

  for (const node of importedBoard.nodes) idMap.set(node.id, allocateExplicitId(node.id, usedIds, remappedIds))
  for (const stroke of importedBoard.strokes) idMap.set(stroke.id, allocateExplicitId(stroke.id, usedIds, remappedIds))
  for (const edge of importedBoard.connections) idMap.set(edge.id, allocateExplicitId(edge.id, usedIds, remappedIds))

  for (const [oldId, newId] of Object.entries(remappedIds)) {
    warnings.push({
      code: 'id_remapped',
      entityId: newId,
      message: `Existing ID "${oldId}" collided and was remapped to "${newId}".`,
    })
  }

  const shift = findNonOverlappingOffset(boardBoxes(existing), boardBoxes(importedBoard))
  const addedNodes = importedBoard.nodes.map(node => ({
    ...node,
    id: idMap.get(node.id)!,
    position: { x: node.position.x + shift.x, y: node.position.y + shift.y },
  }))
  const addedStrokes = importedBoard.strokes.map(stroke => ({
    ...stroke,
    id: idMap.get(stroke.id)!,
    position: { x: stroke.position.x + shift.x, y: stroke.position.y + shift.y },
  }))
  const addedConnections = importedBoard.connections.map(edge => ({
    ...edge,
    id: idMap.get(edge.id)!,
    source: idMap.get(edge.source)!,
    target: idMap.get(edge.target)!,
  }))
  const addedCollapsed = importedBoard.collapsed.map(id => idMap.get(id)!)
  const addedOpenNotes = importedBoard.openNotes.map(id => idMap.get(id)!)
  const nextState: DocumentState = {
    board: {
      version: 2,
      nodes: [...existing.nodes, ...addedNodes],
      connections: [...existing.connections, ...addedConnections],
      strokes: [...existing.strokes, ...addedStrokes],
      collapsed: [...existing.collapsed, ...addedCollapsed],
      openNotes: [...existing.openNotes, ...addedOpenNotes],
    },
    metadata: { ...options.current.metadata, updatedAt: now },
  }
  const preparedTx = await prepareTransaction(
    { ...options.current, viewport: { x: 0, y: 0, zoom: 1 }, editorRevision: options.baseEditorRevision },
    {
      actor: 'import',
      commands: [{
        type: 'appendDocument',
        additions: {
          nodes: addedNodes,
          connections: addedConnections,
          strokes: addedStrokes,
          collapsed: addedCollapsed,
          openNotes: addedOpenNotes,
        },
      }],
      warnings: warnings.map(w => w.message),
    },
  )
  if (!preparedTx.ok) {
    return { ok: false, issues: preparedTx.issues.map(({ code, path, entityId, message }) => ({ code: code as ValidationIssue['code'], path, entityId, message })) }
  }

  return {
    ok: true,
    prepared: {
      sourceFormat,
      mode: 'append',
      baseDocumentId: options.current.metadata.id,
      baseEditorRevision: options.baseEditorRevision,
      nextState: {
        board: nextState.board,
        metadata: nextState.metadata,
      },
      transaction: preparedTx.prepared,
      summary: {
        addedNodes: importedBoard.nodes.length,
        addedConnections: importedBoard.connections.length,
        addedStrokes: importedBoard.strokes.length,
        totalNodes: nextState.board.nodes.length,
        totalConnections: nextState.board.connections.length,
        totalStrokes: nextState.board.strokes.length,
        remappedIds,
        usedFallbackLayout: false,
      },
      warnings,
    },
  }
}

export async function executeImportCommit(
  prepared: PreparedImport,
  deps: {
    getCurrent: () => {
      documentId: string
      editorRevision: string
      activeInteraction?: InteractionKind | null
      snapshot: DocumentSnapshot
    }
    backupBeforeReplace: (snapshot: DocumentSnapshot) => Promise<void>
    commit: (
      expectedDocumentId: string,
      expectedEditorRevision: string,
      next: DocumentState,
      viewport?: Viewport,
      options?: { allowDuringInteraction?: boolean; isNoOp?: boolean },
    ) => { ok: true; editorRevision: string } | { ok: false; code: 'revision_conflict' | 'interaction_active' } | boolean
  },
): Promise<{ ok: true } | { ok: false; issue: ValidationIssue }> {
  const result = await commitTransaction(prepared.transaction, {
    getCurrent: () => {
      const current = deps.getCurrent()
      return { ...current, activeInteraction: current.activeInteraction ?? null }
    },
    backupBeforeReplace: deps.backupBeforeReplace,
    commit: (docId, rev, next, vp, opts) => {
      const res = deps.commit(docId, rev, next, vp, opts)
      if (typeof res === 'boolean') {
        return res ? { ok: true, editorRevision: rev } : { ok: false, code: 'revision_conflict' }
      }
      return res
    },
  })
  if (!result.ok) {
    const first = result.issues[0]
    return {
      ok: false,
      issue: {
        code: (first.code === 'backup_failed' ? 'schema_error' : first.code) as ValidationIssue['code'],
        path: first.path,
        entityId: first.entityId,
        message: first.message,
      },
    }
  }
  return { ok: true }
}
