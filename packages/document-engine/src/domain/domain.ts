import { z } from 'zod'
import { migrateSemanticEntity } from '../semantic/registry.ts'
import { validateSemanticConnections } from '../semantic/ports.ts'
import { randomUuidV4, sha256Hex } from './crypto-compat.ts'
import {
  anchorSpecSchema,
  compositionMemberFields,
  connectionLabelSchema,
  connectionSemanticsSchema,
  containerStyleSchema,
  defaultHierarchySemantics,
  defaultRelationStyle,
  endpointMarkerSchema,
  geometrySchema,
  getEntityCapabilities,
  hexColorSchema,
  iconNameSchema,
  isCompositionParent,
  isConnectableEntity,
  isHierarchyParticipant,
  linkStyleSchema,
  pointSchema,
  shapeKindSchema,
  shapeStyleSchema,
  sizeSchema,
  stickyStyleSchema,
  strokePatternSchema,
  textStyleSchema,
  toneSchema,
  visualEntitySchema,
  type AnchorSpec,
  type CompositionLayoutMode,
  type CompositionLayoutPreferences,
  type ConnectionLabel,
  type ConnectionLabelRole,
  type ConnectionPreset,
  type ConnectionSemantics,
  type ConnectorEndpoint,
  type ContainerEntity,
  type ContainerStyle,
  type ContentFormat,
  type Directionality,
  type EndpointMarker,
  type EntityCapabilities,
  type EntityKind,
  type FontFamily,
  type FontWeight,
  type FreehandEntity,
  type Geometry,
  type GroupEntity,
  type IconEntity,
  type IconName,
  type LineEntity,
  type LineStyle,
  type LinkStyle,
  type MindmapEntity,
  type NodeTypography,
  type Point,
  type PresentationMode,
  type RoutingKind,
  type ShapeEntity,
  type ShapeKind,
  type ShapeStyle,
  type Size,
  type SizingMode,
  type SizingSpec,
  type StickyEntity,
  type StickyStyle,
  type StrokePattern,
  type TextAlign,
  type TextEntity,
  type TextStyle,
  type Tone,
  type VisualEntity,
} from './entities.ts'

export {
  CONNECTION_PRESETS,
  DEFAULT_CONTAINER_PADDING,
  DEFAULT_CONTAINER_STYLE,
  DEFAULT_ENTITY_SIZES,
  DEFAULT_LINE_STYLE,
  DEFAULT_SHAPE_STYLE,
  DEFAULT_STICKY_STYLE,
  DEFAULT_TEXT_STYLE,
  ICON_NAMES,
  MINDMAP_CARD_SIZE,
  MIN_ENTITY_SIZES,
  anchorSpecSchema,
  compositionLayoutModeSchema,
  compositionLayoutPreferencesSchema,
  compositionMemberFields,
  connectionLabelRoleSchema,
  connectionLabelSchema,
  connectionSemanticsSchema,
  connectorEndpointSchema,
  containerEntitySchema,
  containerStyleSchema,
  contentFormatSchema,
  defaultVisualConnectorSemantics,
  geometrySchema,
  customPortSchema,
  customPortsSchema,
  supportsCustomPorts,
  type CustomConnectionPort,
  type CustomPortPosition,
  editableRouteSchema,
  type EditableRoute,
  groupEntitySchema,
  createDefaultEntity,
  defaultHierarchySemantics,
  defaultHierarchyStyle,
  defaultRelationSemantics,
  defaultRelationStyle,
  directionalitySchema,
  endpointMarkerSchema,
  fontFamilySchema,
  fontWeightSchema,
  freehandEntitySchema,
  getConnectionPreset,
  getEntityCapabilities,
  getEntityText,
  hexColorSchema,
  iconEntitySchema,
  iconNameSchema,
  isCompositionParent,
  isConnectableEntity,
  isHierarchyParticipant,
  isResizableEntity,
  lineEntitySchema,
  lineStyleSchema,
  linkStyleSchema,
  mindmapEntitySchema,
  nodeTypographySchema,
  pointSchema,
  presentationModeSchema,
  routingKindSchema,
  shapeEntitySchema,
  shapeKindSchema,
  shapeStyleSchema,
  sizeSchema,
  sizingModeSchema,
  sizingSpecSchema,
  stickyEntitySchema,
  stickyStyleSchema,
  strokePatternSchema,
  textAlignSchema,
  textEntitySchema,
  textStyleSchema,
  toneSchema,
  visualEntitySchema,
} from './entities.ts'

export type {
  AnchorSpec,
  CompositionLayoutMode,
  CompositionLayoutPreferences,
  ConnectionLabel,
  ConnectionLabelRole,
  ConnectionPreset,
  ContentFormat,
  NodeTypography,
  PresentationMode,
  SizingMode,
  SizingSpec,
  ConnectionSemantics,
  ConnectorEndpoint,
  ContainerEntity,
  ContainerStyle,
  Directionality,
  EndpointMarker,
  EntityCapabilities,
  EntityKind,
  FontFamily,
  FontWeight,
  FreehandEntity,
  Geometry,
  GroupEntity,
  IconEntity,
  IconName,
  LineEntity,
  LineStyle,
  LinkStyle,
  MindmapEntity,
  Point,
  RoutingKind,
  ShapeEntity,
  ShapeKind,
  ShapeStyle,
  Size,
  StickyEntity,
  StickyStyle,
  StrokePattern,
  TextAlign,
  TextEntity,
  TextStyle,
  Tone,
  VisualEntity,
}

export const DEFAULT_BOARD_TITLE = 'Product foundations'
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024

export const connectionSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  sourceAnchor: anchorSpecSchema.optional(),
  targetAnchor: anchorSpecSchema.optional(),
  kind: z.enum(['hierarchy', 'relation']),
  title: z.string(),
  notes: z.string(),
  category: z.string(),
  semantics: connectionSemanticsSchema,
  style: linkStyleSchema,
  labels: z.array(connectionLabelSchema).optional(),
  geometry: geometrySchema.optional(),
  ...compositionMemberFields,
}).strict()

export const documentSchema = z.object({
  version: z.literal(4),
  entities: z.array(visualEntitySchema),
  connections: z.array(connectionSchema),
  collapsed: z.array(z.string().min(1)),
  openNotes: z.array(z.string().min(1)),
}).strict()

// Legacy v1 / v2 schemas retained solely for validated backward-compatible migration.
export const legacyNodeSchema = z.object({
  id: z.string().min(1),
  position: pointSchema,
  title: z.string(),
  notes: z.string().optional(),
  tone: toneSchema,
  color: hexColorSchema.optional(),
}).strict()

export const legacyLinkStyleSchema = z.object({
  pattern: z.enum(['solid', 'dashed', 'dotted']),
  routing: z.enum(['straight', 'curve', 'elbow']),
  color: hexColorSchema,
  width: z.number().min(1).max(5),
  arrows: z.enum(['none', 'end', 'both']),
}).strict()

export const legacyConnectionSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  kind: z.enum(['hierarchy', 'relation']),
  title: z.string(),
  notes: z.string(),
  category: z.string(),
  style: legacyLinkStyleSchema,
  geometry: geometrySchema.optional(),
}).strict()

export const legacyStrokeSchema = z.object({
  id: z.string().min(1),
  position: pointSchema,
  points: z.array(pointSchema).min(1),
  width: z.number().positive(),
  height: z.number().positive(),
}).strict()

export const legacyV3LineStyleSchema = z.object({
  color: hexColorSchema,
  width: z.number().min(1).max(8),
  pattern: strokePatternSchema,
  opacity: z.number().min(0.1).max(1),
  startMarker: endpointMarkerSchema,
  endMarker: endpointMarkerSchema,
}).strict()

export const legacyV3LinkStyleSchema = z.object({
  pattern: strokePatternSchema,
  routing: z.enum(['straight', 'curve', 'elbow', 'manual']),
  color: hexColorSchema,
  width: z.number().min(1).max(5),
  opacity: z.number().min(0.1).max(1),
  startMarker: endpointMarkerSchema,
  endMarker: endpointMarkerSchema,
}).strict()

export const legacyV3LineEntitySchema = z.object({
  id: z.string().min(1),
  kind: z.literal('line'),
  position: pointSchema,
  end: pointSchema,
  label: z.string().optional(),
  style: legacyV3LineStyleSchema,
}).strict()

export const legacyV3EntitySchema = z.discriminatedUnion('kind', [
  z.object({
    id: z.string().min(1),
    kind: z.literal('mindmap'),
    position: pointSchema,
    title: z.string(),
    notes: z.string().optional(),
    tone: toneSchema,
    color: hexColorSchema.optional(),
  }).strict(),
  z.object({
    id: z.string().min(1),
    kind: z.literal('shape'),
    shape: shapeKindSchema,
    position: pointSchema,
    size: sizeSchema,
    text: z.string().optional(),
    notes: z.string().optional(),
    style: shapeStyleSchema,
  }).strict(),
  z.object({
    id: z.string().min(1),
    kind: z.literal('text'),
    position: pointSchema,
    size: sizeSchema,
    content: z.string(),
    style: textStyleSchema,
  }).strict(),
  z.object({
    id: z.string().min(1),
    kind: z.literal('sticky'),
    position: pointSchema,
    size: sizeSchema,
    content: z.string(),
    notes: z.string().optional(),
    style: stickyStyleSchema,
  }).strict(),
  legacyV3LineEntitySchema,
  z.object({
    id: z.string().min(1),
    kind: z.literal('freehand'),
    position: pointSchema,
    size: sizeSchema,
    points: z.array(pointSchema).min(1),
  }).strict(),
  z.object({
    id: z.string().min(1),
    kind: z.literal('icon'),
    position: pointSchema,
    size: sizeSchema,
    icon: iconNameSchema,
    color: hexColorSchema,
    label: z.string().optional(),
    notes: z.string().optional(),
  }).strict(),
  z.object({
    id: z.string().min(1),
    kind: z.literal('container'),
    position: pointSchema,
    size: sizeSchema,
    title: z.string(),
    notes: z.string().optional(),
    style: containerStyleSchema,
  }).strict(),
])

export const legacyV3ConnectionSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  kind: z.enum(['hierarchy', 'relation']),
  title: z.string(),
  notes: z.string(),
  category: z.string(),
  semantics: connectionSemanticsSchema,
  style: legacyV3LinkStyleSchema,
  labels: z.array(connectionLabelSchema).optional(),
  geometry: geometrySchema.optional(),
}).strict()

export const legacyV3DocumentSchema = z.object({
  version: z.literal(3),
  entities: z.array(legacyV3EntitySchema),
  connections: z.array(legacyV3ConnectionSchema),
  collapsed: z.array(z.string().min(1)),
  openNotes: z.array(z.string().min(1)),
}).strict()

export const legacyDocumentSchema = z.object({
  version: z.literal(2),
  nodes: z.array(legacyNodeSchema),
  connections: z.array(legacyConnectionSchema),
  strokes: z.array(legacyStrokeSchema),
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

export type Board = z.infer<typeof documentSchema>
export type LegacyBoardV2 = z.infer<typeof legacyDocumentSchema>
export type LegacyBoardV3 = z.infer<typeof legacyV3DocumentSchema>
export type Link = z.infer<typeof connectionSchema>
export type Stroke = FreehandEntity
export type Viewport = z.infer<typeof viewportSchema>
export type DocumentMetadata = z.infer<typeof metadataSchema>
export type DocumentState = { board: Board; metadata: DocumentMetadata }
export type DocumentSnapshot = DocumentState & { viewport: Viewport }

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

export function boardMindmapNodes(board: Board): MindmapEntity[] {
  return board.entities.filter((entity): entity is MindmapEntity => entity.kind === 'mindmap')
}

export function boardFreehands(board: Board): FreehandEntity[] {
  return board.entities.filter((entity): entity is FreehandEntity => entity.kind === 'freehand')
}

export function createMetadata(
  title = DEFAULT_BOARD_TITLE,
  id: string = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : randomUuidV4(),
  now = new Date().toISOString(),
): DocumentMetadata {
  return { id, title, createdAt: now, updatedAt: now }
}

/**
 * Deterministic canonical JSON serialization for SHA-256 content fingerprinting:
 * - Object keys are sorted lexicographically and `undefined` properties are omitted.
 * - Array order is preserved (including entity order and structural sibling connection order).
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
  return sha256Hex(bytes)
}

export function hierarchy(board: Board) {
  const entities = new Map(board.entities.map(entity => [entity.id, entity]))
  const nodes = new Map<string, MindmapEntity>()
  for (const entity of board.entities) {
    if (entity.kind === 'mindmap' && isHierarchyParticipant(entity)) nodes.set(entity.id, entity)
  }
  const parents = new Map<string, string>()
  const children = new Map<string, string[]>()
  for (const edge of board.connections) {
    if (edge.kind !== 'hierarchy') continue
    parents.set(edge.target, edge.source)
    const siblings = children.get(edge.source) ?? []
    siblings.push(edge.target)
    children.set(edge.source, siblings)
  }
  const roots = [...nodes.keys()].filter(id => !parents.has(id))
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
  return { entities, nodes, children, parents, roots, descendants, totals, representative, visited: visit.length }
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

export const defaultStyle: Link['style'] = defaultRelationStyle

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

function migrateLegacyV2Connection(edge: z.infer<typeof legacyConnectionSchema>): Link {
  const isHierarchy = edge.kind === 'hierarchy'
  const direction: ConnectionSemantics['direction'] = isHierarchy
    ? 'forward'
    : edge.style.arrows === 'none'
      ? 'undirected'
      : edge.style.arrows === 'both'
        ? 'bidirectional'
        : 'forward'
  const startMarker: EndpointMarker = !isHierarchy && edge.style.arrows === 'both' ? 'filled-arrow' : 'none'
  const endMarker: EndpointMarker = !isHierarchy && edge.style.arrows !== 'none' ? 'filled-arrow' : 'none'
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    kind: edge.kind,
    title: edge.title,
    notes: edge.notes,
    category: edge.category,
    semantics: isHierarchy
      ? { ...defaultHierarchySemantics }
      : { ...(edge.category ? { type: edge.category } : {}), direction },
    style: {
      pattern: edge.style.pattern,
      routing: edge.style.routing,
      color: edge.style.color,
      width: edge.style.width,
      opacity: 1,
      startMarker,
      endMarker,
    },
    ...(edge.geometry !== undefined ? { geometry: edge.geometry } : {}),
  }
}

export function migrateBoard(
  input: unknown,
  options: { allowV1?: boolean; prefix?: string } = {},
): { ok: true; board: Board; sourceVersion: 1 | 2 | 3 | 4 } | { ok: false; issues: ValidationIssue[] } {
  const prefix = options.prefix ?? ''
  const pathOf = (sub: string) => (prefix ? `${prefix}.${sub}` : sub)
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      ok: false,
      issues: [{ code: 'schema_error', path: prefix || 'document', message: 'Document must be an object' }],
    }
  }
  const raw = input as Record<string, unknown>
  if (raw.version === 4) {
    const parsed = documentSchema.safeParse(Array.isArray(raw.entities)
      ? { ...raw, entities: raw.entities.map(migrateSemanticEntity) }
      : raw)
    if (!parsed.success) {
      return { ok: false, issues: mapZodIssues(parsed.error.issues, prefix) }
    }
    return { ok: true, board: parsed.data, sourceVersion: 4 }
  }

  if (raw.version === 3) {
    const parsed = legacyV3DocumentSchema.safeParse(raw)
    if (!parsed.success) {
      return { ok: false, issues: mapZodIssues(parsed.error.issues, prefix) }
    }
    const v3 = parsed.data
    const migrated: Board = {
      version: 4,
      entities: v3.entities.map((entity): VisualEntity => {
        if (entity.kind !== 'line') return entity
        return {
          id: entity.id,
          kind: 'line',
          start: { kind: 'free', point: entity.position },
          end: { kind: 'free', point: entity.end },
          ...(entity.label !== undefined ? { label: entity.label } : {}),
          style: { ...entity.style, routing: 'straight' },
        }
      }),
      connections: v3.connections,
      collapsed: [...v3.collapsed],
      openNotes: [...v3.openNotes],
    }
    return { ok: true, board: migrated, sourceVersion: 3 }
  }

  if (raw.version === 1 && !options.allowV1) {
    return {
      ok: false,
      issues: [{
        code: 'unsupported_version',
        path: pathOf('version'),
        message: 'Unsupported document version: 1',
      }],
    }
  }

  if (raw.version === 1 || raw.version === 2) {
    let candidate: unknown = raw
    if (raw.version === 1) {
      const v1Connections = z.array(legacyConnectionSchema.omit({ geometry: true })).safeParse(raw.connections)
      if (!v1Connections.success) {
        return { ok: false, issues: mapZodIssues(v1Connections.error.issues, pathOf('connections')) }
      }
      candidate = { ...raw, version: 2, connections: v1Connections.data }
    }
    const parsed = legacyDocumentSchema.safeParse(candidate)
    if (!parsed.success) {
      return { ok: false, issues: mapZodIssues(parsed.error.issues, prefix) }
    }
    const legacy = parsed.data
    const migrated: Board = {
      version: 4,
      entities: [
        ...legacy.nodes.map((node): MindmapEntity => ({
          id: node.id,
          kind: 'mindmap',
          position: node.position,
          title: node.title,
          ...(node.notes !== undefined ? { notes: node.notes } : {}),
          tone: node.tone,
          ...(node.color !== undefined ? { color: node.color } : {}),
        })),
        ...legacy.strokes.map((stroke): FreehandEntity => ({
          id: stroke.id,
          kind: 'freehand',
          position: stroke.position,
          size: { width: stroke.width, height: stroke.height },
          points: stroke.points,
        })),
      ],
      connections: legacy.connections.map(migrateLegacyV2Connection),
      collapsed: [...legacy.collapsed],
      openNotes: [...legacy.openNotes],
    }
    return { ok: true, board: migrated, sourceVersion: raw.version }
  }

  return {
    ok: false,
    issues: [{
      code: 'unsupported_version',
      path: pathOf('version'),
      message: `Unsupported document version: ${String(raw.version)}`,
    }],
  }
}

export function validateBoard(
  input: unknown,
  options: { allowV1?: boolean; allowLegacy?: boolean; prefix?: string } = {},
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
  if ((raw.version === 2 || raw.version === 3) && options.allowLegacy === false) {
    return {
      ok: false,
      issues: [{
        code: 'unsupported_version',
        path: pathOf('version'),
        message: `Unsupported document version: ${String(raw.version)}`,
      }],
    }
  }

  const migrated = migrateBoard(input, { allowV1: options.allowV1, prefix })
  if (!migrated.ok) return migrated
  const board = migrated.board
  const issues: ValidationIssue[] = []

  const seenIds = new Set<string>()
  const recordId = (id: string, path: string) => {
    if (seenIds.has(id)) {
      issues.push({ code: 'duplicate_id', path, entityId: id, message: `Duplicate ID "${id}"` })
    } else seenIds.add(id)
  }
  board.entities.forEach((entity, index) => recordId(entity.id, pathOf(`entities[${index}].id`)))
  board.connections.forEach((edge, index) => recordId(edge.id, pathOf(`connections[${index}].id`)))

  const entityMap = new Map(board.entities.map(entity => [entity.id, entity]))
  const parents = new Map<string, string>()
  const relationIds = new Set<string>()
  const lineIds = new Set<string>()

  board.entities.forEach((entity, index) => {
    if (entity.kind === 'line') {
      lineIds.add(entity.id)
      const checkEndpoint = (endpoint: ConnectorEndpoint, side: 'start' | 'end') => {
        if (endpoint.kind !== 'entity') return
        const target = entityMap.get(endpoint.entityId)
        if (!target) {
          issues.push({
            code: 'missing_endpoint',
            path: pathOf(`entities[${index}].${side}.entityId`),
            entityId: entity.id,
            message: `Line "${entity.id}" ${side} references missing entity "${endpoint.entityId}"`,
          })
        } else if (!isConnectableEntity(target)) {
          issues.push({
            code: 'schema_error',
            path: pathOf(`entities[${index}].${side}.entityId`),
            entityId: endpoint.entityId,
            message: `Entity "${endpoint.entityId}" of kind "${target.kind}" cannot be a connector endpoint`,
          })
        }
      }
      checkEndpoint(entity.start, 'start')
      checkEndpoint(entity.end, 'end')
      if (entity.start.kind === 'entity' && entity.end.kind === 'entity') {
        issues.push({
          code: 'schema_error',
          path: pathOf(`entities[${index}]`),
          entityId: entity.id,
          message: `Connector "${entity.id}" has both endpoints attached and must be stored in connections[]`,
        })
      }
    }
    if (entity.parentId !== undefined) {
      if (entity.parentId === entity.id) {
        issues.push({
          code: 'unknown_parent',
          path: pathOf(`entities[${index}].parentId`),
          entityId: entity.id,
          message: `Entity "${entity.id}" cannot reference itself as visual parentId`,
        })
      } else {
        const parent = entityMap.get(entity.parentId)
        if (!parent || !isCompositionParent(parent)) {
          issues.push({
            code: 'unknown_parent',
            path: pathOf(`entities[${index}].parentId`),
            entityId: entity.id,
            message: `Entity "${entity.id}" references invalid visual parent "${entity.parentId}"`,
          })
        } else {
          const seen = new Set<string>([entity.id])
          let cur: string | undefined = parent.id
          while (cur !== undefined) {
            if (seen.has(cur)) {
              issues.push({
                code: 'hierarchy_cycle',
                path: pathOf(`entities[${index}].parentId`),
                entityId: entity.id,
                message: `Visual parentId cycle detected at "${entity.id}"`,
              })
              break
            }
            seen.add(cur)
            cur = entityMap.get(cur)?.parentId
          }
        }
      }
    }
  })

  issues.push(...validateSemanticConnections(board).map(issue => ({ ...issue, path: pathOf(issue.path) })))
  board.connections.forEach((edge, index) => {
    if (edge.parentId !== undefined) {
      if (edge.kind === 'hierarchy') {
        issues.push({
          code: 'schema_error',
          path: pathOf(`connections[${index}].parentId`),
          entityId: edge.id,
          message: `Hierarchy connection "${edge.id}" cannot belong to a visual composition parentId`,
        })
      } else {
        const parent = entityMap.get(edge.parentId)
        if (!parent || !isCompositionParent(parent)) {
          issues.push({
            code: 'unknown_parent',
            path: pathOf(`connections[${index}].parentId`),
            entityId: edge.id,
            message: `Connection "${edge.id}" references invalid visual parent "${edge.parentId}"`,
          })
        }
      }
    }
    if (edge.labels?.length) {
      const labelIds = new Set<string>()
      edge.labels.forEach((label, labelIndex) => {
        if (labelIds.has(label.id)) {
          issues.push({
            code: 'duplicate_id',
            path: pathOf(`connections[${index}].labels[${labelIndex}].id`),
            entityId: label.id,
            message: `Duplicate label ID "${label.id}" on connection "${edge.id}"`,
          })
        } else {
          labelIds.add(label.id)
        }
      })
    }
    const sourceEntity = entityMap.get(edge.source)
    const targetEntity = entityMap.get(edge.target)
    if (!sourceEntity) {
      issues.push({
        code: 'missing_endpoint',
        path: pathOf(`connections[${index}].source`),
        entityId: edge.id,
        message: `Connection "${edge.id}" references missing source "${edge.source}"`,
      })
    } else if (!isConnectableEntity(sourceEntity)) {
      issues.push({
        code: 'schema_error',
        path: pathOf(`connections[${index}].source`),
        entityId: edge.source,
        message: `Entity "${edge.source}" of kind "${sourceEntity.kind}" cannot be a connection endpoint`,
      })
    }
    if (!targetEntity) {
      issues.push({
        code: 'missing_endpoint',
        path: pathOf(`connections[${index}].target`),
        entityId: edge.id,
        message: `Connection "${edge.id}" references missing target "${edge.target}"`,
      })
    } else if (!isConnectableEntity(targetEntity)) {
      issues.push({
        code: 'schema_error',
        path: pathOf(`connections[${index}].target`),
        entityId: edge.target,
        message: `Entity "${edge.target}" of kind "${targetEntity.kind}" cannot be a connection endpoint`,
      })
    }

    if (edge.kind === 'hierarchy') {
      if (sourceEntity && !isHierarchyParticipant(sourceEntity)) {
        issues.push({
          code: 'schema_error',
          path: pathOf(`connections[${index}].source`),
          entityId: edge.source,
          message: `Entity "${edge.source}" of kind "${sourceEntity.kind}" cannot participate in structural hierarchy`,
        })
      }
      if (targetEntity && !isHierarchyParticipant(targetEntity)) {
        issues.push({
          code: 'schema_error',
          path: pathOf(`connections[${index}].target`),
          entityId: edge.target,
          message: `Entity "${edge.target}" of kind "${targetEntity.kind}" cannot participate in structural hierarchy`,
        })
      }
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

  const hierarchyCount = board.entities.filter(isHierarchyParticipant).length
  if (!issues.some(issue => issue.code === 'missing_endpoint' || issue.code === 'multiple_parents')) {
    const graph = hierarchy(board)
    if (graph.visited !== hierarchyCount) {
      const cycleNode = board.entities.find(entity =>
        isHierarchyParticipant(entity) && !graph.totals.has(entity.id) && graph.parents.has(entity.id))?.id
      issues.push({
        code: 'hierarchy_cycle',
        path: pathOf('connections'),
        entityId: cycleNode,
        message: 'Hierarchy cycle detected in structural connections',
      })
    }
  }

  board.collapsed.forEach((id, index) => {
    const target = entityMap.get(id)
    if (!target || !getEntityCapabilities(target).collapsible) {
      issues.push({
        code: 'invalid_view_ref',
        path: pathOf(`collapsed[${index}]`),
        entityId: id,
        message: `Unknown or non-collapsible node ID "${id}" in collapsed list`,
      })
    }
  })
  board.openNotes.forEach((id, index) => {
    if (!relationIds.has(id) && !lineIds.has(id)) {
      issues.push({
        code: 'invalid_view_ref',
        path: pathOf(`openNotes[${index}]`),
        entityId: id,
        message: `Unknown connector ID "${id}" in openNotes list`,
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
