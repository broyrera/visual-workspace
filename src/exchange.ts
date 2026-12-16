import { z } from 'zod'
import {
  DEFAULT_BOARD_TITLE,
  DEFAULT_ENTITY_SIZES,
  MAX_DOCUMENT_BYTES,
  MINDMAP_CARD_SIZE,
  canonicalJson,
  computeBoardFingerprint,
  connectionLabelSchema,
  connectionSchema,
  connectionSemanticsSchema,
  containerStyleSchema,
  createDefaultEntity,
  createMetadata,
  defaultHierarchySemantics,
  defaultHierarchyStyle,
  defaultRelationSemantics,
  defaultStyle,
  documentSchema,
  geometrySchema,
  getConnectionPreset,
  getEntityText,
  hexColorSchema,
  hierarchy,
  iconNameSchema,
  isConnectableEntity,
  legacyDocumentSchema,
  lineStyleSchema,
  linkStyleSchema,
  mapZodIssues,
  metadataSchema,
  neighborhood,
  pointSchema,
  shapeKindSchema,
  shapeStyleSchema,
  sizeSchema,
  stickyStyleSchema,
  textStyleSchema,
  toneSchema,
  validateBoard,
  viewportSchema,
  type Board,
  type DocumentMetadata,
  type DocumentSnapshot,
  type EntityKind,
  type Link,
  type MindmapEntity,
  type Point,
  type Size,
  type ValidationIssue,
  type Viewport,
  type VisualEntity,
} from './domain.ts'
import { partialLinkStyleSchema, type InteractionKind, type PreparedTransaction } from './command-types.ts'
import type { DocumentState } from './editor-state.ts'
import { getEntityBounds, type Box } from './geometry.ts'
import type { Direction, LayoutPlan, LayoutProvider, LayoutRequest } from './layout.ts'
import { BoxIndex } from './spatial.ts'
import { commitTransaction, prepareTransaction } from './transactions.ts'
import { enclosing } from './viewport.ts'

export { canonicalJson, computeBoardFingerprint }

const DEFAULT_SPACING = 45
const DEFAULT_LEVELS = 125

export const compactNodeSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  parent: z.string().min(1).optional(),
  notes: z.string().optional(),
  tone: toneSchema.optional(),
  color: hexColorSchema.optional(),
  collapsed: z.boolean().optional(),
  position: pointSchema.optional(),
}).strict()

export const compactEntitySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('mindmap'),
    id: z.string().min(1),
    title: z.string().min(1),
    parent: z.string().min(1).optional(),
    notes: z.string().optional(),
    tone: toneSchema.optional(),
    color: hexColorSchema.optional(),
    collapsed: z.boolean().optional(),
    position: pointSchema.optional(),
  }).strict(),
  z.object({
    kind: z.literal('shape'),
    id: z.string().min(1),
    shape: shapeKindSchema,
    text: z.string().optional(),
    notes: z.string().optional(),
    position: pointSchema.optional(),
    size: sizeSchema.optional(),
    style: shapeStyleSchema.partial().strict().optional(),
  }).strict(),
  z.object({
    kind: z.literal('text'),
    id: z.string().min(1),
    content: z.string(),
    position: pointSchema.optional(),
    size: sizeSchema.optional(),
    style: textStyleSchema.partial().strict().optional(),
  }).strict(),
  z.object({
    kind: z.literal('sticky'),
    id: z.string().min(1),
    content: z.string(),
    notes: z.string().optional(),
    position: pointSchema.optional(),
    size: sizeSchema.optional(),
    style: stickyStyleSchema.partial().strict().optional(),
  }).strict(),
  z.object({
    kind: z.literal('line'),
    id: z.string().min(1),
    position: pointSchema.optional(),
    end: pointSchema.optional(),
    label: z.string().optional(),
    style: lineStyleSchema.partial().strict().optional(),
  }).strict(),
  z.object({
    kind: z.literal('icon'),
    id: z.string().min(1),
    icon: iconNameSchema,
    color: hexColorSchema.optional(),
    label: z.string().optional(),
    notes: z.string().optional(),
    position: pointSchema.optional(),
    size: sizeSchema.optional(),
  }).strict(),
  z.object({
    kind: z.literal('container'),
    id: z.string().min(1),
    title: z.string(),
    notes: z.string().optional(),
    position: pointSchema.optional(),
    size: sizeSchema.optional(),
    style: containerStyleSchema.partial().strict().optional(),
  }).strict(),
  z.object({
    kind: z.literal('freehand'),
    id: z.string().min(1),
    position: pointSchema,
    size: sizeSchema,
    points: z.array(pointSchema).min(1),
  }).strict(),
])

export const compactRelationStyleSchema = partialLinkStyleSchema.extend({
  arrows: z.enum(['none', 'end', 'both']).optional(),
}).strict()

export const compactRelationSchema = z.object({
  id: z.string().min(1).optional(),
  source: z.string().min(1),
  target: z.string().min(1),
  title: z.string().optional(),
  category: z.string().optional(),
  notes: z.string().optional(),
  preset: z.string().min(1).optional(),
  semantics: connectionSemanticsSchema.partial().strict().optional(),
  style: compactRelationStyleSchema.optional(),
  labels: z.array(connectionLabelSchema).optional(),
}).strict()

export const compactExchangeV1Schema = z.object({
  format: z.literal('visual-workspace'),
  version: z.literal(1),
  title: z.string().min(1).optional(),
  direction: z.enum(['RIGHT', 'LEFT', 'DOWN', 'UP']).optional(),
  nodes: z.array(compactNodeSchema),
  relations: z.array(compactRelationSchema).optional(),
}).strict()

export const compactExchangeV2Schema = z.object({
  format: z.literal('visual-workspace'),
  version: z.literal(2),
  title: z.string().min(1).optional(),
  direction: z.enum(['RIGHT', 'LEFT', 'DOWN', 'UP']).optional(),
  entities: z.array(compactEntitySchema),
  relations: z.array(compactRelationSchema).optional(),
}).strict()

export const compactExchangeSchema = z.discriminatedUnion('version', [
  compactExchangeV1Schema,
  compactExchangeV2Schema,
])

export const fullDocumentExportSchema = z.object({
  format: z.literal('visual-workspace-document'),
  version: z.literal(1),
  metadata: metadataSchema,
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  exportedAt: z.iso.datetime(),
  document: documentSchema,
  viewport: viewportSchema.optional(),
}).strict()

const legacyFullDocumentExportSchema = z.object({
  format: z.literal('visual-workspace-document'),
  version: z.literal(1),
  metadata: metadataSchema,
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  exportedAt: z.iso.datetime(),
  document: legacyDocumentSchema,
  viewport: viewportSchema.optional(),
}).strict()

export const contextScopeSchema = z.enum(['board', 'selection', 'subtree', 'neighborhood'])

export const contextEntitySchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['mindmap', 'shape', 'text', 'sticky', 'line', 'freehand', 'icon', 'container']),
  title: z.string(),
  parent: z.string().min(1).optional(),
  shape: shapeKindSchema.optional(),
  icon: iconNameSchema.optional(),
  text: z.string().optional(),
  content: z.string().optional(),
  label: z.string().optional(),
  notes: z.string().optional(),
  tone: toneSchema.optional(),
  color: hexColorSchema.optional(),
  collapsed: z.boolean().optional(),
  childCount: z.number().int().nonnegative().optional(),
  descendantCount: z.number().int().nonnegative().optional(),
  position: pointSchema.optional(),
  size: sizeSchema.optional(),
  end: pointSchema.optional(),
  style: z.record(z.string(), z.unknown()).optional(),
}).strict()

export const contextExportSchema = z.object({
  format: z.literal('visual-workspace-context'),
  version: z.literal(1),
  documentId: z.string().min(1),
  title: z.string().min(1),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  scope: contextScopeSchema,
  focusIds: z.array(z.string().min(1)),
  entities: z.array(contextEntitySchema),
  relations: z.array(z.object({
    id: z.string().min(1),
    source: z.string().min(1),
    target: z.string().min(1),
    title: z.string(),
    category: z.string(),
    semantics: connectionSemanticsSchema,
    notes: z.string().optional(),
    labels: z.array(connectionLabelSchema).optional(),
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
    semantics: connectionSemanticsSchema,
    title: z.string(),
    category: z.string(),
  }).strict()),
  omitted: z.object({
    notes: z.boolean(),
    geometry: z.boolean(),
  }).strict(),
}).strict()

export type CompactNode = z.infer<typeof compactNodeSchema>
export type CompactEntity = z.infer<typeof compactEntitySchema>
export type CompactRelation = z.infer<typeof compactRelationSchema>
export type CompactExchangeV1 = z.infer<typeof compactExchangeV1Schema>
export type CompactExchangeV2 = z.infer<typeof compactExchangeV2Schema>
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

function toCompactEntity(
  entity: VisualEntity,
  graph: ReturnType<typeof hierarchy>,
  collapsed: Set<string>,
  includePositions: boolean,
): CompactEntity {
  switch (entity.kind) {
    case 'mindmap':
      return {
        kind: 'mindmap',
        id: entity.id,
        title: entity.title,
        ...(graph.parents.has(entity.id) ? { parent: graph.parents.get(entity.id) } : {}),
        ...(entity.notes !== undefined ? { notes: entity.notes } : {}),
        tone: entity.tone,
        ...(entity.color !== undefined ? { color: entity.color } : {}),
        ...(collapsed.has(entity.id) ? { collapsed: true } : {}),
        ...(includePositions ? { position: entity.position } : {}),
      }
    case 'shape':
      return {
        kind: 'shape',
        id: entity.id,
        shape: entity.shape,
        ...(entity.text !== undefined ? { text: entity.text } : {}),
        ...(entity.notes !== undefined ? { notes: entity.notes } : {}),
        ...(includePositions ? { position: entity.position } : {}),
        size: entity.size,
        style: entity.style,
      }
    case 'text':
      return {
        kind: 'text',
        id: entity.id,
        content: entity.content,
        ...(includePositions ? { position: entity.position } : {}),
        size: entity.size,
        style: entity.style,
      }
    case 'sticky':
      return {
        kind: 'sticky',
        id: entity.id,
        content: entity.content,
        ...(entity.notes !== undefined ? { notes: entity.notes } : {}),
        ...(includePositions ? { position: entity.position } : {}),
        size: entity.size,
        style: entity.style,
      }
    case 'line':
      return {
        kind: 'line',
        id: entity.id,
        position: entity.position,
        end: entity.end,
        ...(entity.label !== undefined ? { label: entity.label } : {}),
        style: entity.style,
      }
    case 'icon':
      return {
        kind: 'icon',
        id: entity.id,
        icon: entity.icon,
        color: entity.color,
        ...(entity.label !== undefined ? { label: entity.label } : {}),
        ...(entity.notes !== undefined ? { notes: entity.notes } : {}),
        ...(includePositions ? { position: entity.position } : {}),
        size: entity.size,
      }
    case 'container':
      return {
        kind: 'container',
        id: entity.id,
        title: entity.title,
        ...(entity.notes !== undefined ? { notes: entity.notes } : {}),
        ...(includePositions ? { position: entity.position } : {}),
        size: entity.size,
        style: entity.style,
      }
    case 'freehand':
      return {
        kind: 'freehand',
        id: entity.id,
        position: entity.position,
        size: entity.size,
        points: entity.points,
      }
  }
}

export function exportCompactExchange(
  board: Board,
  metadata: DocumentMetadata,
  options: { includePositions?: boolean } = {},
): CompactExchangeV2 {
  const graph = hierarchy(board)
  const collapsed = new Set(board.collapsed)
  const includePositions = !!options.includePositions
  return {
    format: 'visual-workspace',
    version: 2,
    title: metadata.title,
    entities: board.entities.map(entity => toCompactEntity(entity, graph, collapsed, includePositions)),
    relations: board.connections
      .filter(link => link.kind === 'relation')
      .map(link => ({
        id: link.id,
        source: link.source,
        target: link.target,
        ...(link.title ? { title: link.title } : {}),
        ...(link.category ? { category: link.category } : {}),
        ...(link.notes ? { notes: link.notes } : {}),
        semantics: link.semantics,
        style: link.style,
        ...(link.labels?.length ? { labels: link.labels } : {}),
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
  const validFocus = (options.focusIds ?? []).filter(id => graph.entities.has(id))
  const included = new Set<string>()

  if (options.scope === 'board') {
    for (const entity of board.entities) included.add(entity.id)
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
  const entities: ContextExport['entities'] = board.entities
    .filter(entity => included.has(entity.id))
    .map(entity => {
      const base = {
        id: entity.id,
        kind: entity.kind,
        title: getEntityText(entity),
        ...(includeGeometry ? { position: entity.position } : {}),
      }
      if (entity.kind === 'mindmap') {
        const parent = graph.parents.get(entity.id)
        return {
          ...base,
          ...(parent && included.has(parent) ? { parent } : {}),
          ...(includeNotes && entity.notes !== undefined ? { notes: entity.notes } : {}),
          tone: entity.tone,
          ...(entity.color !== undefined ? { color: entity.color } : {}),
          collapsed: collapsed.has(entity.id),
          childCount: graph.children.get(entity.id)?.length ?? 0,
          descendantCount: graph.totals.get(entity.id) ?? 0,
        }
      }
      if (entity.kind === 'shape') {
        return {
          ...base,
          shape: entity.shape,
          ...(entity.text !== undefined ? { text: entity.text } : {}),
          ...(includeNotes && entity.notes !== undefined ? { notes: entity.notes } : {}),
          ...(includeGeometry ? { size: entity.size } : {}),
          style: entity.style,
        }
      }
      if (entity.kind === 'text') {
        return {
          ...base,
          content: entity.content,
          ...(includeGeometry ? { size: entity.size } : {}),
          style: entity.style,
        }
      }
      if (entity.kind === 'sticky') {
        return {
          ...base,
          content: entity.content,
          ...(includeNotes && entity.notes !== undefined ? { notes: entity.notes } : {}),
          ...(includeGeometry ? { size: entity.size } : {}),
          style: entity.style,
        }
      }
      if (entity.kind === 'line') {
        return {
          ...base,
          ...(entity.label !== undefined ? { label: entity.label } : {}),
          ...(includeGeometry ? { end: entity.end } : {}),
          style: entity.style,
        }
      }
      if (entity.kind === 'icon') {
        return {
          ...base,
          icon: entity.icon,
          color: entity.color,
          ...(entity.label !== undefined ? { label: entity.label } : {}),
          ...(includeNotes && entity.notes !== undefined ? { notes: entity.notes } : {}),
          ...(includeGeometry ? { size: entity.size } : {}),
        }
      }
      if (entity.kind === 'container') {
        return {
          ...base,
          ...(includeNotes && entity.notes !== undefined ? { notes: entity.notes } : {}),
          ...(includeGeometry ? { size: entity.size } : {}),
          style: entity.style,
        }
      }
      return {
        ...base,
        ...(includeGeometry ? { size: entity.size } : {}),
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
          semantics: edge.semantics,
          ...(includeNotes && edge.notes ? { notes: edge.notes } : {}),
          ...(edge.labels?.length ? { labels: edge.labels } : {}),
          ...(includeGeometry ? { style: edge.style, ...(edge.geometry ? { geometry: edge.geometry } : {}) } : {}),
        })
      }
      continue
    }
    if (!sourceIn && !targetIn) continue
    const insideId = sourceIn ? edge.source : edge.target
    const outsideId = sourceIn ? edge.target : edge.source
    const outsideEntity = graph.entities.get(outsideId)
    const outsideTitle = outsideEntity ? getEntityText(outsideEntity) : outsideId
    boundaryConnections.push({
      id: edge.id,
      kind: edge.kind,
      insideId,
      outsideId,
      outsideTitle,
      direction: sourceIn ? 'outgoing' : 'incoming',
      semantics: edge.semantics,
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
    entities,
    relations,
    hierarchyConnections,
    boundaryConnections,
    omitted: {
      notes: !includeNotes,
      geometry: !includeGeometry,
    },
  }
}

export function deterministicTreeFallback(board: Board, request: LayoutRequest): LayoutPlan {
  const graph = hierarchy(board)
  const spacingX = request.direction === 'LEFT' || request.direction === 'RIGHT' ? request.levels : request.spacing
  const spacingY = request.direction === 'LEFT' || request.direction === 'RIGHT' ? request.spacing : request.levels
  const stepX = MINDMAP_CARD_SIZE.width + spacingX
  const stepY = MINDMAP_CARD_SIZE.height + spacingY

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
  return board.entities.map(entity => getEntityBounds(entity, MINDMAP_CARD_SIZE))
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

function estimatedCompactSize(entity: CompactEntity): Size {
  if (entity.kind === 'mindmap') return MINDMAP_CARD_SIZE
  if (entity.kind === 'line') return { width: 180, height: 24 }
  if (entity.kind === 'freehand') return entity.size
  if ('size' in entity && entity.size) return entity.size
  if (entity.kind === 'shape') {
    return entity.shape === 'diamond'
      ? { width: 152, height: 104 }
      : entity.shape === 'cylinder'
        ? { width: 140, height: 108 }
        : DEFAULT_ENTITY_SIZES.shape
  }
  return DEFAULT_ENTITY_SIZES[entity.kind]
}

function materializeCompactEntity(entity: CompactEntity, id: string, position: Point): VisualEntity {
  switch (entity.kind) {
    case 'mindmap':
      return {
        id,
        kind: 'mindmap',
        position,
        title: entity.title,
        tone: entity.tone ?? 'blue',
        ...(entity.notes !== undefined ? { notes: entity.notes } : {}),
        ...(entity.color !== undefined ? { color: entity.color } : {}),
      }
    case 'shape': {
      const defaults = createDefaultEntity('shape', id, position, { shape: entity.shape, title: entity.text }) as Extract<VisualEntity, { kind: 'shape' }>
      return {
        ...defaults,
        ...(entity.text !== undefined ? { text: entity.text } : {}),
        ...(entity.notes !== undefined ? { notes: entity.notes } : {}),
        size: entity.size ?? defaults.size,
        style: { ...defaults.style, ...entity.style },
      }
    }
    case 'text': {
      const defaults = createDefaultEntity('text', id, position, { title: entity.content }) as Extract<VisualEntity, { kind: 'text' }>
      return {
        ...defaults,
        content: entity.content,
        size: entity.size ?? defaults.size,
        style: { ...defaults.style, ...entity.style },
      }
    }
    case 'sticky': {
      const defaults = createDefaultEntity('sticky', id, position, { title: entity.content }) as Extract<VisualEntity, { kind: 'sticky' }>
      return {
        ...defaults,
        content: entity.content,
        ...(entity.notes !== undefined ? { notes: entity.notes } : {}),
        size: entity.size ?? defaults.size,
        style: { ...defaults.style, ...entity.style },
      }
    }
    case 'line': {
      const defaults = createDefaultEntity('line', id, position, { end: entity.end, title: entity.label }) as Extract<VisualEntity, { kind: 'line' }>
      return {
        ...defaults,
        end: entity.end ?? { x: position.x + 180, y: position.y },
        ...(entity.label !== undefined ? { label: entity.label } : {}),
        style: { ...defaults.style, ...entity.style },
      }
    }
    case 'icon': {
      const defaults = createDefaultEntity('icon', id, position, { icon: entity.icon, color: entity.color, title: entity.label }) as Extract<VisualEntity, { kind: 'icon' }>
      return {
        ...defaults,
        ...(entity.label !== undefined ? { label: entity.label } : {}),
        ...(entity.notes !== undefined ? { notes: entity.notes } : {}),
        size: entity.size ?? defaults.size,
      }
    }
    case 'container': {
      const defaults = createDefaultEntity('container', id, position, { title: entity.title }) as Extract<VisualEntity, { kind: 'container' }>
      return {
        ...defaults,
        title: entity.title,
        ...(entity.notes !== undefined ? { notes: entity.notes } : {}),
        size: entity.size ?? defaults.size,
        style: { ...defaults.style, ...entity.style },
      }
    }
    case 'freehand':
      return {
        id,
        kind: 'freehand',
        position,
        size: entity.size,
        points: entity.points,
      }
  }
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
  if (raw.version !== 1 && raw.version !== 2) {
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
  const normalizedEntities: CompactEntity[] = exchange.version === 1
    ? exchange.nodes.map(node => ({ kind: 'mindmap' as const, ...node }))
    : exchange.entities
  const entityArrayPath = exchange.version === 1 ? 'nodes' : 'entities'

  const issues: ValidationIssue[] = []
  const entityKinds = new Map<string, EntityKind>()
  const seenIds = new Set<string>()

  normalizedEntities.forEach((entity, index) => {
    if (seenIds.has(entity.id)) {
      issues.push({
        code: 'duplicate_id',
        path: `${entityArrayPath}[${index}].id`,
        entityId: entity.id,
        message: `Duplicate entity ID "${entity.id}"`,
      })
    } else {
      seenIds.add(entity.id)
      entityKinds.set(entity.id, entity.kind)
    }
  })

  normalizedEntities.forEach((entity, index) => {
    if (entity.kind === 'mindmap' && entity.parent) {
      const parentKind = entityKinds.get(entity.parent)
      if (!parentKind) {
        issues.push({
          code: 'unknown_parent',
          path: `${entityArrayPath}[${index}].parent`,
          entityId: entity.id,
          message: `Node "${entity.id}" references unknown parent "${entity.parent}"`,
        })
      } else if (parentKind !== 'mindmap') {
        issues.push({
          code: 'schema_error',
          path: `${entityArrayPath}[${index}].parent`,
          entityId: entity.id,
          message: `Parent "${entity.parent}" of kind "${parentKind}" cannot participate in hierarchy`,
        })
      }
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
    if (relation.preset && !getConnectionPreset(relation.preset)) {
      issues.push({
        code: 'schema_error',
        path: `relations[${index}].preset`,
        entityId: relation.id,
        message: `Unknown connection preset "${relation.preset}"`,
      })
    }
    const sourceKind = entityKinds.get(relation.source)
    if (!sourceKind) {
      issues.push({
        code: 'missing_endpoint',
        path: `relations[${index}].source`,
        entityId: relation.id,
        message: `Relation source "${relation.source}" does not exist`,
      })
    } else if (!isConnectableEntity(sourceKind)) {
      issues.push({
        code: 'schema_error',
        path: `relations[${index}].source`,
        entityId: relation.source,
        message: `Entity "${relation.source}" of kind "${sourceKind}" cannot be connected`,
      })
    }
    const targetKind = entityKinds.get(relation.target)
    if (!targetKind) {
      issues.push({
        code: 'missing_endpoint',
        path: `relations[${index}].target`,
        entityId: relation.id,
        message: `Relation target "${relation.target}" does not exist`,
      })
    } else if (!isConnectableEntity(targetKind)) {
      issues.push({
        code: 'schema_error',
        path: `relations[${index}].target`,
        entityId: relation.target,
        message: `Entity "${relation.target}" of kind "${targetKind}" cannot be connected`,
      })
    }
  })

  if (issues.length) return { ok: false, issues }

  // Verify hierarchy acyclicity on eligible mindmap participants before layout.
  const mindmapEntities = normalizedEntities.filter((e): e is Extract<CompactEntity, { kind: 'mindmap' }> => e.kind === 'mindmap')
  const preConnections: Link[] = mindmapEntities
    .filter(node => node.parent)
    .map(node => ({
      id: `${node.parent}->${node.id}`,
      source: node.parent!,
      target: node.id,
      kind: 'hierarchy',
      title: '',
      notes: '',
      category: '',
      semantics: { ...defaultHierarchySemantics },
      style: { ...defaultHierarchyStyle },
    }))
  const preBoard: Board = {
    version: 3,
    entities: mindmapEntities.map((node): MindmapEntity => ({
      id: node.id,
      kind: 'mindmap',
      position: node.position ?? { x: 0, y: 0 },
      title: node.title,
      ...(node.notes !== undefined ? { notes: node.notes } : {}),
      tone: node.tone ?? 'blue',
      ...(node.color !== undefined ? { color: node.color } : {}),
    })),
    connections: preConnections,
    collapsed: mindmapEntities.filter(node => node.collapsed).map(node => node.id),
    openNotes: [],
  }
  const preGraph = hierarchy(preBoard)
  if (preGraph.visited !== mindmapEntities.length) {
    return {
      ok: false,
      issues: [{
        code: 'hierarchy_cycle',
        path: entityArrayPath,
        message: 'Hierarchy cycle detected in compact exchange parent references',
      }],
    }
  }

  const unpositionedMindmaps = mindmapEntities.filter(node => !node.position)
  const warnings: ImportWarning[] = []
  let usedFallbackLayout = false
  let laidOutPositions = new Map<string, Point>()

  if (unpositionedMindmaps.length) {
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

    const invalidIds = unpositionedMindmaps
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

  // Deterministically lay out unpositioned general visual entities (non-mindmap) in a clean grid.
  const unpositionedGeneral = normalizedEntities.filter(entity => entity.kind !== 'mindmap' && !entity.position)
  if (unpositionedGeneral.length) {
    let col = 0
    let cursorX = 0
    let cursorY = 0
    let rowHeight = 0
    const cols = Math.max(1, Math.ceil(Math.sqrt(unpositionedGeneral.length)))
    for (const entity of unpositionedGeneral) {
      const size = estimatedCompactSize(entity)
      laidOutPositions.set(entity.id, { x: cursorX, y: cursorY })
      rowHeight = Math.max(rowHeight, size.height)
      col++
      if (col >= cols) {
        col = 0
        cursorX = 0
        cursorY += rowHeight + 48
        rowHeight = 0
      } else {
        cursorX += size.width + 48
      }
    }
  }

  const existing = options.mode === 'append' ? options.existingDocument : undefined
  const usedIds = new Set<string>(
    existing
      ? [
          ...existing.entities.map(entity => entity.id),
          ...existing.connections.map(edge => edge.id),
        ]
      : [],
  )
  const idMapping: Record<string, string> = {}
  const mapEntityId = new Map<string, string>()
  for (const entity of normalizedEntities) {
    mapEntityId.set(entity.id, allocateExplicitId(entity.id, usedIds, idMapping))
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

  for (const entity of normalizedEntities) {
    const nextId = mapEntityId.get(entity.id)!
    const pos = entity.position ?? laidOutPositions.get(entity.id) ?? { x: 0, y: 0 }
    const size = estimatedCompactSize(entity)
    initialPositions.set(nextId, pos)
    if (entity.position) {
      explicitItems.push({
        id: nextId,
        title: entity.kind === 'mindmap' ? entity.title : entity.kind,
        box: { ...entity.position, ...size },
      })
    } else {
      unpositionedBoxes.push({ id: nextId, box: { ...pos, ...size } })
    }
  }

  const existingBoxes = existing ? boardBoxes(existing) : []

  // Warn on overlaps involving explicitly positioned entities while preserving their coordinates.
  if (explicitItems.length) {
    const overlapIndex = new BoxIndex()
    for (const box of existingBoxes) overlapIndex.add(box)
    for (const item of explicitItems) {
      if (overlapIndex.intersects(item.box, 0)) {
        warnings.push({
          code: 'position_overlap',
          entityId: item.id,
          message: `Explicit position for "${item.title}" (${item.id}) overlaps another entity or existing content.`,
        })
      }
      overlapIndex.add(item.box)
    }
  }

  // Shift automatically positioned entities clear of existing content and explicitly positioned items.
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

  const compiledEntities: VisualEntity[] = normalizedEntities.map(entity => {
    const nextId = mapEntityId.get(entity.id)!
    return materializeCompactEntity(entity, nextId, initialPositions.get(nextId)!)
  })

  const compiledConnections: Link[] = []
  for (const node of mindmapEntities) {
    if (!node.parent) continue
    const source = mapEntityId.get(node.parent)!
    const target = mapEntityId.get(node.id)!
    const id = allocateGeneratedId(`${source}-${target}`, usedIds)
    compiledConnections.push({
      id,
      source,
      target,
      kind: 'hierarchy',
      title: '',
      notes: '',
      category: '',
      semantics: { ...defaultHierarchySemantics },
      style: { ...defaultHierarchyStyle },
    })
  }
  ;(exchange.relations ?? []).forEach((relation, index) => {
    const source = mapEntityId.get(relation.source)!
    const target = mapEntityId.get(relation.target)!
    const id = explicitRelationIds.get(index) ?? allocateGeneratedId(`rel-${index + 1}-${source}-${target}`, usedIds)
    const preset = relation.preset ? getConnectionPreset(relation.preset) : undefined
    const baseSemantics = preset?.semantics ?? defaultRelationSemantics
    const baseStyle = preset?.style ?? defaultStyle
    const { arrows, ...restStyle } = relation.style ?? {}
    const arrowMarkers = arrows === 'none'
      ? { startMarker: 'none' as const, endMarker: 'none' as const }
      : arrows === 'both'
        ? { startMarker: 'filled-arrow' as const, endMarker: 'filled-arrow' as const }
        : arrows === 'end'
          ? { startMarker: 'none' as const, endMarker: 'filled-arrow' as const }
          : {}
    const arrowDir = !relation.semantics?.direction && arrows
      ? (arrows === 'none' ? 'undirected' as const : arrows === 'both' ? 'bidirectional' as const : 'forward' as const)
      : undefined
    compiledConnections.push({
      id,
      source,
      target,
      kind: 'relation',
      title: relation.title ?? '',
      notes: relation.notes ?? '',
      category: relation.category ?? '',
      semantics: {
        ...baseSemantics,
        ...relation.semantics,
        direction: arrowDir ?? relation.semantics?.direction ?? baseSemantics.direction,
      },
      style: { ...baseStyle, ...arrowMarkers, ...restStyle },
      ...(relation.labels?.length ? { labels: relation.labels } : {}),
    })
  })

  const compiledCollapsed = mindmapEntities
    .filter(node => node.collapsed)
    .map(node => mapEntityId.get(node.id)!)

  const candidateBoard: Board = existing
    ? {
        version: 3,
        entities: [...existing.entities, ...compiledEntities],
        connections: [...existing.connections, ...compiledConnections],
        collapsed: [...existing.collapsed, ...compiledCollapsed],
        openNotes: existing.openNotes,
      }
    : {
        version: 3,
        entities: compiledEntities,
        connections: compiledConnections,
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
            entities: compiled.board.entities.slice(options.current.board.entities.length),
            connections: compiled.board.connections.slice(options.current.board.connections.length),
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

    const totalStrokes = compiled.board.entities.filter(e => e.kind === 'freehand').length
    const totalNonStroke = compiled.board.entities.length - totalStrokes
    const existingNonStroke = options.current.board.entities.filter(e => e.kind !== 'freehand').length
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
          addedNodes: options.mode === 'append' ? totalNonStroke - existingNonStroke : totalNonStroke,
          addedConnections: options.mode === 'append'
            ? compiled.board.connections.length - options.current.board.connections.length
            : compiled.board.connections.length,
          addedStrokes: options.mode === 'append'
            ? totalStrokes - options.current.board.entities.filter(e => e.kind === 'freehand').length
            : totalStrokes,
          totalNodes: totalNonStroke,
          totalConnections: compiled.board.connections.length,
          totalStrokes,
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
    const rawDocVersion = (raw.document as { version?: unknown } | undefined)?.version
    if (rawDocVersion === 2) {
      const legacyEnv = legacyFullDocumentExportSchema.safeParse(raw)
      if (!legacyEnv.success) return { ok: false, issues: mapZodIssues(legacyEnv.error.issues) }
      const legacyFp = await computeBoardFingerprint(legacyEnv.data.document as unknown as Board)
      options.signal?.throwIfAborted()
      if (legacyFp !== legacyEnv.data.fingerprint) {
        warnings.push({
          code: 'fingerprint_mismatch',
          message: 'Document content does not match its exported SHA-256 fingerprint.',
        })
      }
      const migrated = validateBoard(legacyEnv.data.document, { prefix: 'document' })
      if (!migrated.ok) return migrated
      sourceFormat = 'visual-workspace-document'
      importedBoard = migrated.board
      importedMetadata = legacyEnv.data.metadata
      importedViewport = legacyEnv.data.viewport
    } else {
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
    }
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
    const totalStrokes = importedBoard.entities.filter(e => e.kind === 'freehand').length
    const totalNonStroke = importedBoard.entities.length - totalStrokes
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
          addedNodes: totalNonStroke,
          addedConnections: importedBoard.connections.length,
          addedStrokes: totalStrokes,
          totalNodes: totalNonStroke,
          totalConnections: importedBoard.connections.length,
          totalStrokes,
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
    ...existing.entities.map(entity => entity.id),
    ...existing.connections.map(edge => edge.id),
  ])
  const remappedIds: Record<string, string> = {}
  const idMap = new Map<string, string>()

  for (const entity of importedBoard.entities) idMap.set(entity.id, allocateExplicitId(entity.id, usedIds, remappedIds))
  for (const edge of importedBoard.connections) idMap.set(edge.id, allocateExplicitId(edge.id, usedIds, remappedIds))

  for (const [oldId, newId] of Object.entries(remappedIds)) {
    warnings.push({
      code: 'id_remapped',
      entityId: newId,
      message: `Existing ID "${oldId}" collided and was remapped to "${newId}".`,
    })
  }

  const shift = findNonOverlappingOffset(boardBoxes(existing), boardBoxes(importedBoard))
  const addedEntities = importedBoard.entities.map((entity): VisualEntity => {
    const nextId = idMap.get(entity.id)!
    if (entity.kind === 'line') {
      return {
        ...entity,
        id: nextId,
        position: { x: entity.position.x + shift.x, y: entity.position.y + shift.y },
        end: { x: entity.end.x + shift.x, y: entity.end.y + shift.y },
      }
    }
    return {
      ...entity,
      id: nextId,
      position: { x: entity.position.x + shift.x, y: entity.position.y + shift.y },
    }
  })
  const addedConnections = importedBoard.connections.map(edge => ({
    ...edge,
    id: idMap.get(edge.id)!,
    source: idMap.get(edge.source)!,
    target: idMap.get(edge.target)!,
  }))
  const addedCollapsed = importedBoard.collapsed.map(id => idMap.get(id)!).filter(Boolean)
  const addedOpenNotes = importedBoard.openNotes.map(id => idMap.get(id)!).filter(Boolean)
  const nextState: DocumentState = {
    board: {
      version: 3,
      entities: [...existing.entities, ...addedEntities],
      connections: [...existing.connections, ...addedConnections],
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
          entities: addedEntities,
          connections: addedConnections,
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

  const addedStrokes = addedEntities.filter(e => e.kind === 'freehand').length
  const totalStrokes = nextState.board.entities.filter(e => e.kind === 'freehand').length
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
        addedNodes: addedEntities.length - addedStrokes,
        addedConnections: addedConnections.length,
        addedStrokes,
        totalNodes: nextState.board.entities.length - totalStrokes,
        totalConnections: nextState.board.connections.length,
        totalStrokes,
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
