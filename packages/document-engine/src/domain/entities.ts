import { z } from 'zod'
import { CANVAS_THEME_PALETTES, type ResolvedTheme } from '../render/theme.ts'
import { semanticDataSchema, semanticDefinition, semanticTitle, semanticTypeSchema, validateSemanticPayload, type SemanticData, type SemanticType } from '../semantic/registry.ts'

export const pointSchema = z.object({ x: z.number(), y: z.number() }).strict()
export const sizeSchema = z.object({
  width: z.number().positive(),
  height: z.number().positive(),
}).strict()
export const hexColorSchema = z.string().regex(/^#[0-9a-f]{6}$/i)

export const toneSchema = z.enum(['blue', 'purple', 'green', 'amber'])
export const shapeKindSchema = z.enum([
  'rectangle',
  'rounded-rectangle',
  'ellipse',
  'circle',
  'diamond',
  'cylinder',
])
export const fontFamilySchema = z.enum(['sans', 'serif', 'mono'])
export const fontWeightSchema = z.enum(['normal', 'medium', 'semibold', 'bold'])
export const textAlignSchema = z.enum(['left', 'center', 'right'])
export const sizingModeSchema = z.enum(['auto', 'fixed-width', 'manual'])
export const presentationModeSchema = z.enum(['compact', 'standard', 'expanded'])
export const contentFormatSchema = z.enum(['plain', 'markdown'])

export const sizingSpecSchema = z.object({
  mode: sizingModeSchema,
  minWidth: z.number().finite().min(48).max(2000).optional(),
  maxWidth: z.number().finite().min(80).max(2400).optional(),
}).strict()

export const nodeTypographySchema = z.object({
  fontSize: z.number().min(10).max(48).optional(),
  fontFamily: fontFamilySchema.optional(),
  fontWeight: fontWeightSchema.optional(),
  textAlign: textAlignSchema.optional(),
  lineHeight: z.number().finite().min(1).max(2.4).optional(),
  padding: z.number().finite().min(0).max(48).optional(),
}).strict()

export const strokePatternSchema = z.enum(['solid', 'dashed', 'dotted', 'dash-dot'])
export const endpointMarkerSchema = z.enum([
  'none',
  'arrow',
  'filled-arrow',
  'triangle',
  'diamond',
  'filled-diamond',
  'circle',
  'filled-circle',
  'bar',
  'crow-foot',
  'erd-one',
  'erd-zero-one',
  'erd-one-many',
  'erd-zero-many',
])
export const routingKindSchema = z.enum(['straight', 'curve', 'elbow', 'manual', 'orthogonal', 'manual-orthogonal', 'polyline'])
export const directionalitySchema = z.enum(['undirected', 'forward', 'reverse', 'bidirectional'])
export const connectionLabelRoleSchema = z.enum([
  'primary',
  'secondary',
  'source',
  'target',
  'sequence',
  'condition',
  'cardinality',
])

export const ICON_NAMES = [
  'box',
  'circle-dot',
  'database',
  'server',
  'cloud',
  'cpu',
  'globe',
  'shield',
  'lock',
  'key',
  'user',
  'users',
  'file-text',
  'folder',
  'layers',
  'git-branch',
  'workflow',
  'zap',
  'clock',
  'calendar',
  'check-circle',
  'alert-triangle',
  'x-circle',
  'info',
  'help-circle',
  'lightbulb',
  'target',
  'flag',
  'star',
  'bookmark',
  'search',
  'settings',
  'mail',
  'message-square',
  'terminal',
  'code',
] as const

export const iconNameSchema = z.enum(ICON_NAMES)
export type IconName = z.infer<typeof iconNameSchema>

export const shapeStyleSchema = z.object({
  fill: hexColorSchema,
  borderColor: hexColorSchema,
  borderWidth: z.number().min(0).max(8),
  borderPattern: strokePatternSchema,
  cornerRadius: z.number().min(0).max(64).optional(),
  textColor: hexColorSchema,
  fontSize: z.number().min(10).max(48),
  fontFamily: fontFamilySchema,
  fontWeight: fontWeightSchema,
  textAlign: textAlignSchema,
  lineHeight: z.number().finite().min(1).max(2.4).optional(),
  padding: z.number().finite().min(0).max(48).optional(),
}).strict()

export const textStyleSchema = z.object({
  textColor: hexColorSchema,
  fontSize: z.number().min(10).max(64),
  fontFamily: fontFamilySchema,
  fontWeight: fontWeightSchema,
  textAlign: textAlignSchema,
  lineHeight: z.number().finite().min(1).max(2.4).optional(),
  padding: z.number().finite().min(0).max(48).optional(),
}).strict()

export const stickyStyleSchema = z.object({
  backgroundColor: hexColorSchema,
  textColor: hexColorSchema,
  fontSize: z.number().min(10).max(36),
  fontFamily: fontFamilySchema,
  fontWeight: fontWeightSchema,
  textAlign: textAlignSchema,
  lineHeight: z.number().finite().min(1).max(2.4).optional(),
  padding: z.number().finite().min(0).max(48).optional(),
}).strict()

const normalizedCoordinate = z.number().min(0).max(1)
export const customPortPositionSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('perimeter'), edge: z.enum(['top', 'right', 'bottom', 'left']), offset: normalizedCoordinate }),
  z.strictObject({ mode: z.literal('normalized'), x: normalizedCoordinate, y: normalizedCoordinate }),
])
export const customPortSchema = z.strictObject({
  id: z.string().trim().min(1).max(200),
  name: z.string().trim().min(1).max(120).optional(),
  position: customPortPositionSchema,
  direction: z.enum(['input', 'output', 'bidirectional']).optional(),
  description: z.string().max(1000).optional(),
})
export const customPortsSchema = z.array(customPortSchema).max(48)
export type CustomConnectionPort = z.infer<typeof customPortSchema>
export type CustomPortPosition = z.infer<typeof customPortPositionSchema>

export const anchorSpecSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('auto') }).strict(),
  z.strictObject({ mode: z.literal('port'), portId: z.string().min(1).max(200) }),
  z.object({
    mode: z.literal('perimeter'),
    nx: z.number().min(0).max(1),
    ny: z.number().min(0).max(1),
  }).strict(),
])

export const connectorEndpointSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('free'),
    point: pointSchema,
  }).strict(),
  z.object({
    kind: z.literal('entity'),
    entityId: z.string().min(1),
    anchor: anchorSpecSchema.optional(),
  }).strict(),
])

export type AnchorSpec = z.infer<typeof anchorSpecSchema>
export type ConnectorEndpoint = z.infer<typeof connectorEndpointSchema>

export const compositionMemberFields = {
  parentId: z.string().min(1).optional(),
  locked: z.boolean().optional(),
  hidden: z.boolean().optional(),
}

export const linkStyleSchema = z.object({
  pattern: strokePatternSchema,
  routing: routingKindSchema,
  cornerRadius: z.number().min(0).max(64).optional(),
  color: hexColorSchema,
  width: z.number().min(1).max(8),
  opacity: z.number().min(0.1).max(1),
  startMarker: endpointMarkerSchema,
  endMarker: endpointMarkerSchema,
}).strict()

export const lineStyleSchema = linkStyleSchema

export const cardinalities = ['one', 'zero-or-one', 'one-or-many', 'zero-or-many'] as const
export const databaseRelationshipSchema = z.enum(['conceptual', 'foreign-key'])
export const cardinalitySchema = z.strictObject({
  source: z.enum(cardinalities),
  target: z.enum(cardinalities),
})
export type Cardinality = z.infer<typeof cardinalitySchema>
export const cardinalityMarkers: Record<Cardinality['source'], z.infer<typeof endpointMarkerSchema>> = {
  one: 'erd-one',
  'zero-or-one': 'erd-zero-one',
  'one-or-many': 'erd-one-many',
  'zero-or-many': 'erd-zero-many',
}

export const connectionSemanticsSchema = z.object({
  cardinality: cardinalitySchema.optional(),
  databaseKind: databaseRelationshipSchema.optional(),
  type: z.string().optional(),
  direction: directionalitySchema,
  description: z.string().optional(),
}).strict()

export const connectionLabelSchema = z.object({
  id: z.string().min(1),
  text: z.string(),
  role: connectionLabelRoleSchema,
  placement: z.object({
    t: z.number().min(0).max(1),
    offset: z.number().min(-240).max(240),
  }).strict(),
}).strict()

const routePointSchema = z.strictObject({
  x: z.number().min(-1e12).max(1e12),
  y: z.number().min(-1e12).max(1e12),
})

export const editableRouteSchema = z.strictObject({
  sourceCenter: routePointSchema,
  targetCenter: routePointSchema,
  vertices: z.array(routePointSchema).min(2).max(256),
})

export type EditableRoute = z.infer<typeof editableRouteSchema>

export const geometrySchema = z.object({
  route: editableRouteSchema.optional(),
  control: pointSchema.optional(),
  waypoints: z.array(pointSchema).optional(),
  label: pointSchema.optional(),
  note: pointSchema.optional(),
}).strict()

export const containerStyleSchema = z.object({
  fill: hexColorSchema,
  borderColor: hexColorSchema,
  borderWidth: z.number().min(1).max(6),
  borderPattern: strokePatternSchema,
  cornerRadius: z.number().min(0).max(48),
  titleColor: hexColorSchema,
}).strict()

export const compositionLayoutModeSchema = z.enum([
  'free',
  'hierarchy',
  'layered',
  'grid',
  'linear-horizontal',
  'linear-vertical',
])

export const compositionLayoutPreferencesSchema = z.object({
  mode: compositionLayoutModeSchema,
  direction: z.enum(['RIGHT', 'LEFT', 'DOWN', 'UP']).optional(),
  spacing: z.number().finite().min(12).max(400).optional(),
  levels: z.number().finite().min(40).max(600).optional(),
  columns: z.number().int().min(1).max(24).optional(),
  padding: z.number().finite().min(0).max(160).optional(),
}).strict()

export const mindmapEntitySchema = z.object({
  id: z.string().min(1),
  kind: z.literal('mindmap'),
  position: pointSchema,
  size: sizeSchema.optional(),
  title: z.string(),
  body: z.string().optional(),
  category: z.string().optional(),
  notes: z.string().optional(),
  tone: toneSchema,
  color: hexColorSchema.optional(),
  sizing: sizingSpecSchema.optional(),
  presentation: presentationModeSchema.optional(),
  textStyle: nodeTypographySchema.optional(),
  ports: customPortsSchema.optional(),
  ...compositionMemberFields,
}).strict()

export const shapeEntitySchema = z.object({
  id: z.string().min(1),
  kind: z.literal('shape'),
  shape: shapeKindSchema,
  position: pointSchema,
  size: sizeSchema,
  text: z.string().optional(),
  body: z.string().optional(),
  category: z.string().optional(),
  notes: z.string().optional(),
  sizing: sizingSpecSchema.optional(),
  presentation: presentationModeSchema.optional(),
  style: shapeStyleSchema,
  ports: customPortsSchema.optional(),
  ...compositionMemberFields,
}).strict()

export const textEntitySchema = z.object({
  id: z.string().min(1),
  kind: z.literal('text'),
  position: pointSchema,
  size: sizeSchema,
  content: z.string(),
  contentFormat: contentFormatSchema.optional(),
  sizing: sizingSpecSchema.optional(),
  presentation: presentationModeSchema.optional(),
  style: textStyleSchema,
  ports: customPortsSchema.optional(),
  ...compositionMemberFields,
}).strict()

export const stickyEntitySchema = z.object({
  id: z.string().min(1),
  kind: z.literal('sticky'),
  position: pointSchema,
  size: sizeSchema,
  content: z.string(),
  body: z.string().optional(),
  category: z.string().optional(),
  contentFormat: contentFormatSchema.optional(),
  notes: z.string().optional(),
  sizing: sizingSpecSchema.optional(),
  presentation: presentationModeSchema.optional(),
  style: stickyStyleSchema,
  ports: customPortsSchema.optional(),
  ...compositionMemberFields,
}).strict()

export const lineEntitySchema = z.object({
  id: z.string().min(1),
  kind: z.literal('line'),
  start: connectorEndpointSchema,
  end: connectorEndpointSchema,
  label: z.string().optional(),
  notes: z.string().optional(),
  category: z.string().optional(),
  semantics: connectionSemanticsSchema.optional(),
  labels: z.array(connectionLabelSchema).optional(),
  style: lineStyleSchema,
  geometry: geometrySchema.optional(),
  ...compositionMemberFields,
}).strict()

export const freehandEntitySchema = z.object({
  id: z.string().min(1),
  kind: z.literal('freehand'),
  position: pointSchema,
  size: sizeSchema,
  points: z.array(pointSchema).min(1),
  ...compositionMemberFields,
}).strict()

export const iconEntitySchema = z.object({
  id: z.string().min(1),
  kind: z.literal('icon'),
  position: pointSchema,
  size: sizeSchema,
  icon: iconNameSchema,
  color: hexColorSchema,
  label: z.string().optional(),
  notes: z.string().optional(),
  ports: customPortsSchema.optional(),
  ...compositionMemberFields,
}).strict()

export const containerEntitySchema = z.object({
  id: z.string().min(1),
  kind: z.literal('container'),
  position: pointSchema,
  size: sizeSchema,
  title: z.string(),
  body: z.string().optional(),
  category: z.string().optional(),
  presentation: presentationModeSchema.optional(),
  notes: z.string().optional(),
  padding: z.number().finite().min(0).max(160).optional(),
  layout: compositionLayoutPreferencesSchema.optional(),
  style: containerStyleSchema,
  ports: customPortsSchema.optional(),
  ...compositionMemberFields,
}).strict()

export const groupEntitySchema = z.object({
  id: z.string().min(1),
  kind: z.literal('group'),
  position: pointSchema,
  size: sizeSchema,
  name: z.string().optional(),
  notes: z.string().optional(),
  ...compositionMemberFields,
}).strict()

export const semanticEntityShape = {
  id: z.string().min(1),
  kind: z.literal('semantic'),
  semanticType: semanticTypeSchema,
  schemaVersion: z.number().int().positive(),
  data: semanticDataSchema,
  position: pointSchema,
  size: sizeSchema,
  sizing: sizingSpecSchema.optional(),
  presentation: presentationModeSchema.optional(),
  color: hexColorSchema.optional(),
  ports: customPortsSchema.optional(),
  ...compositionMemberFields,
}

export const semanticEntitySchema = z.strictObject(semanticEntityShape).superRefine(validateSemanticPayload)
export type SemanticEntity = z.infer<typeof semanticEntitySchema>

export function createSemanticEntity(type: SemanticType, id: string, position: Point, data?: SemanticData): SemanticEntity {
  const definition = semanticDefinition(type)
  return semanticEntitySchema.parse({
    kind: 'semantic', semanticType: type, schemaVersion: definition.version, data: data ?? definition.defaults(),
    id, position, size: { width: definition.minWidth, height: 104 }, sizing: { mode: 'auto' },
  })
}

export const visualEntitySchema = z.discriminatedUnion('kind', [
  mindmapEntitySchema,
  shapeEntitySchema,
  textEntitySchema,
  stickyEntitySchema,
  lineEntitySchema,
  freehandEntitySchema,
  iconEntitySchema,
  containerEntitySchema,
  groupEntitySchema,
  semanticEntitySchema,
])

export type Point = z.infer<typeof pointSchema>
export type Size = z.infer<typeof sizeSchema>
export type Tone = z.infer<typeof toneSchema>
export type ShapeKind = z.infer<typeof shapeKindSchema>
export type FontFamily = z.infer<typeof fontFamilySchema>
export type FontWeight = z.infer<typeof fontWeightSchema>
export type TextAlign = z.infer<typeof textAlignSchema>
export type SizingMode = z.infer<typeof sizingModeSchema>
export type SizingSpec = z.infer<typeof sizingSpecSchema>
export type PresentationMode = z.infer<typeof presentationModeSchema>
export type ContentFormat = z.infer<typeof contentFormatSchema>
export type NodeTypography = z.infer<typeof nodeTypographySchema>
export type StrokePattern = z.infer<typeof strokePatternSchema>
export type EndpointMarker = z.infer<typeof endpointMarkerSchema>
export type RoutingKind = z.infer<typeof routingKindSchema>
export type Directionality = z.infer<typeof directionalitySchema>
export type ConnectionLabelRole = z.infer<typeof connectionLabelRoleSchema>

export type ShapeStyle = z.infer<typeof shapeStyleSchema>
export type TextStyle = z.infer<typeof textStyleSchema>
export type StickyStyle = z.infer<typeof stickyStyleSchema>
export type LineStyle = z.infer<typeof lineStyleSchema>
export type Geometry = z.infer<typeof geometrySchema>
export type ContainerStyle = z.infer<typeof containerStyleSchema>

export type MindmapEntity = z.infer<typeof mindmapEntitySchema>
export type ShapeEntity = z.infer<typeof shapeEntitySchema>
export type TextEntity = z.infer<typeof textEntitySchema>
export type StickyEntity = z.infer<typeof stickyEntitySchema>
export type LineEntity = z.infer<typeof lineEntitySchema>
export type FreehandEntity = z.infer<typeof freehandEntitySchema>
export type IconEntity = z.infer<typeof iconEntitySchema>
export type ContainerEntity = z.infer<typeof containerEntitySchema>
export type GroupEntity = z.infer<typeof groupEntitySchema>
export type CompositionLayoutMode = z.infer<typeof compositionLayoutModeSchema>
export type CompositionLayoutPreferences = z.infer<typeof compositionLayoutPreferencesSchema>
export type VisualEntity = z.infer<typeof visualEntitySchema>
export type PortEntity = Extract<VisualEntity, { kind: 'mindmap' | 'shape' | 'text' | 'sticky' | 'icon' | 'container' | 'semantic' }>

export function supportsCustomPorts(entity: VisualEntity): entity is PortEntity {
  return entity.kind !== 'line' && entity.kind !== 'group' && entity.kind !== 'freehand'
}

export type EntityKind = VisualEntity['kind']

export type LinkStyle = z.infer<typeof linkStyleSchema>
export type ConnectionSemantics = z.infer<typeof connectionSemanticsSchema>
export type ConnectionLabel = z.infer<typeof connectionLabelSchema>

export interface EntityCapabilities {
  movable: boolean
  resizable: boolean
  connectable: boolean
  textEditable: boolean
  styleEditable: boolean
  hierarchyParticipant: boolean
  collapsible: boolean
  aspectLocked: boolean
}

const CAPABILITIES: Record<EntityKind, EntityCapabilities> = {
  semantic: {
    movable: true,
    resizable: true,
    connectable: true,
    textEditable: false,
    styleEditable: true,
    hierarchyParticipant: false,
    collapsible: false,
    aspectLocked: false,
  },
  mindmap: {
    movable: true,
    resizable: true,
    connectable: true,
    textEditable: true,
    styleEditable: true,
    hierarchyParticipant: true,
    collapsible: true,
    aspectLocked: false,
  },
  shape: {
    movable: true,
    resizable: true,
    connectable: true,
    textEditable: true,
    styleEditable: true,
    hierarchyParticipant: false,
    collapsible: false,
    aspectLocked: false,
  },
  text: {
    movable: true,
    resizable: true,
    connectable: true,
    textEditable: true,
    styleEditable: true,
    hierarchyParticipant: false,
    collapsible: false,
    aspectLocked: false,
  },
  sticky: {
    movable: true,
    resizable: true,
    connectable: true,
    textEditable: true,
    styleEditable: true,
    hierarchyParticipant: false,
    collapsible: false,
    aspectLocked: false,
  },
  line: {
    movable: true,
    resizable: false,
    connectable: false,
    textEditable: true,
    styleEditable: true,
    hierarchyParticipant: false,
    collapsible: false,
    aspectLocked: false,
  },
  freehand: {
    movable: true,
    resizable: false,
    connectable: false,
    textEditable: false,
    styleEditable: false,
    hierarchyParticipant: false,
    collapsible: false,
    aspectLocked: false,
  },
  icon: {
    movable: true,
    resizable: true,
    connectable: true,
    textEditable: true,
    styleEditable: true,
    hierarchyParticipant: false,
    collapsible: false,
    aspectLocked: true,
  },
  container: {
    movable: true,
    resizable: true,
    connectable: true,
    textEditable: true,
    styleEditable: true,
    hierarchyParticipant: false,
    collapsible: false,
    aspectLocked: false,
  },
  group: {
    movable: true,
    resizable: false,
    connectable: false,
    textEditable: true,
    styleEditable: false,
    hierarchyParticipant: false,
    collapsible: false,
    aspectLocked: false,
  },
}

export function isCompositionParent(entityOrKind: VisualEntity | EntityKind): boolean {
  const kind = typeof entityOrKind === 'string' ? entityOrKind : entityOrKind.kind
  return kind === 'container' || kind === 'group'
}

export const DEFAULT_CONTAINER_PADDING = 24

export function getEntityCapabilities(entityOrKind: VisualEntity | EntityKind): EntityCapabilities {
  if (typeof entityOrKind !== 'string' && entityOrKind.kind === 'shape' && entityOrKind.shape === 'circle') {
    return { ...CAPABILITIES.shape, aspectLocked: true }
  }
  return CAPABILITIES[typeof entityOrKind === 'string' ? entityOrKind : entityOrKind.kind]
}

export function isHierarchyParticipant(entityOrKind: VisualEntity | EntityKind): boolean {
  return getEntityCapabilities(entityOrKind).hierarchyParticipant
}

export function isConnectableEntity(entityOrKind: VisualEntity | EntityKind): boolean {
  return getEntityCapabilities(entityOrKind).connectable
}

export function isResizableEntity(entityOrKind: VisualEntity | EntityKind): boolean {
  return getEntityCapabilities(entityOrKind).resizable
}

export const MINDMAP_CARD_SIZE: Size = { width: 178, height: 48 }

export const DEFAULT_ENTITY_SIZES: Record<'shape' | 'text' | 'sticky' | 'icon' | 'container', Size> = {
  shape: { width: 168, height: 84 },
  text: { width: 220, height: 44 },
  sticky: { width: 184, height: 132 },
  icon: { width: 56, height: 56 },
  container: { width: 380, height: 240 },
}

export const MIN_ENTITY_SIZES: Record<'semantic' | 'mindmap' | 'shape' | 'text' | 'sticky' | 'icon' | 'container', Size> = {
  semantic: { width: 160, height: 80 },
  mindmap: { width: 120, height: 36 },
  shape: { width: 48, height: 36 },
  text: { width: 72, height: 28 },
  sticky: { width: 104, height: 76 },
  icon: { width: 28, height: 28 },
  container: { width: 160, height: 100 },
}

export const DEFAULT_SHAPE_STYLE: ShapeStyle = {
  fill: '#252a32',
  borderColor: '#7da5d4',
  borderWidth: 1.5,
  borderPattern: 'solid',
  cornerRadius: 8,
  textColor: '#e4e4e7',
  fontSize: 13,
  fontFamily: 'sans',
  fontWeight: 'medium',
  textAlign: 'center',
}

export const DEFAULT_TEXT_STYLE: TextStyle = {
  textColor: '#e4e4e7',
  fontSize: 15,
  fontFamily: 'sans',
  fontWeight: 'medium',
  textAlign: 'left',
}

export const DEFAULT_STICKY_STYLE: StickyStyle = {
  backgroundColor: '#2d281f',
  textColor: '#ede4d2',
  fontSize: 13,
  fontFamily: 'sans',
  fontWeight: 'normal',
  textAlign: 'left',
}

export const DEFAULT_LINE_STYLE: LineStyle = {
  color: '#8ab8be',
  width: 2,
  pattern: 'solid',
  routing: 'straight',
  opacity: 1,
  startMarker: 'none',
  endMarker: 'filled-arrow',
}

export const defaultVisualConnectorSemantics: ConnectionSemantics = {
  type: 'visual-connector',
  direction: 'undirected',
}

export const DEFAULT_CONTAINER_STYLE: ContainerStyle = {
  fill: '#161a20',
  borderColor: '#414650',
  borderWidth: 1.5,
  borderPattern: 'dashed',
  cornerRadius: 12,
  titleColor: '#a1a1aa',
}

export const defaultRelationStyle: LinkStyle = {
  pattern: 'dashed',
  routing: 'curve',
  color: '#b4a0ce',
  width: 2,
  opacity: 1,
  startMarker: 'none',
  endMarker: 'filled-arrow',
}

export const defaultHierarchyStyle: LinkStyle = {
  pattern: 'solid',
  routing: 'curve',
  color: '#535b68',
  width: 1.5,
  opacity: 1,
  startMarker: 'none',
  endMarker: 'none',
}

export const defaultRelationSemantics: ConnectionSemantics = {
  direction: 'forward',
}

export const defaultHierarchySemantics: ConnectionSemantics = {
  type: 'hierarchy',
  direction: 'forward',
}

export interface ConnectionPreset {
  id: string
  name: string
  category: 'general' | 'architecture' | 'uml' | 'reasoning' | 'process'
  /** Documents whether notation follows standard UML/ERD convention or Visual Workspace conventions. */
  notation: 'general-convention' | 'application-convention' | 'uml-inspired' | 'erd-inspired'
  description: string
  semantics: ConnectionSemantics
  style: LinkStyle
}

export const CONNECTION_PRESETS: readonly ConnectionPreset[] = [
  {
    id: 'association',
    name: 'Association',
    category: 'general',
    notation: 'general-convention',
    description: 'Undirected conceptual link without directional dominance.',
    semantics: { type: 'association', direction: 'undirected' },
    style: { pattern: 'solid', routing: 'curve', color: '#8b95a7', width: 2, opacity: 1, startMarker: 'none', endMarker: 'none' },
  },
  {
    id: 'directed-flow',
    name: 'Directed flow',
    category: 'general',
    notation: 'general-convention',
    description: 'One-way progression, flow, or influence from source to target.',
    semantics: { type: 'flow', direction: 'forward' },
    style: { pattern: 'solid', routing: 'curve', color: '#7da5d4', width: 2, opacity: 1, startMarker: 'none', endMarker: 'filled-arrow' },
  },
  {
    id: 'bidirectional',
    name: 'Bidirectional',
    category: 'general',
    notation: 'general-convention',
    description: 'Symmetric mutual exchange or two-way dependency.',
    semantics: { type: 'bidirectional', direction: 'bidirectional' },
    style: { pattern: 'solid', routing: 'curve', color: '#8ab8be', width: 2, opacity: 1, startMarker: 'filled-arrow', endMarker: 'filled-arrow' },
  },
  {
    id: 'sync-call',
    name: 'Synchronous call',
    category: 'architecture',
    notation: 'application-convention',
    description: 'Blocking request or direct synchronous invocation (Visual Workspace convention).',
    semantics: { type: 'request', direction: 'forward' },
    style: { pattern: 'solid', routing: 'elbow', color: '#7da5d4', width: 2, opacity: 1, startMarker: 'none', endMarker: 'filled-arrow' },
  },
  {
    id: 'async-event',
    name: 'Async event',
    category: 'architecture',
    notation: 'application-convention',
    description: 'Asynchronous message, queue publication, or event stream (Visual Workspace convention).',
    semantics: { type: 'event', direction: 'forward' },
    style: { pattern: 'dashed', routing: 'curve', color: '#b4a0ce', width: 2, opacity: 1, startMarker: 'none', endMarker: 'arrow' },
  },
  {
    id: 'response',
    name: 'Response',
    category: 'architecture',
    notation: 'application-convention',
    description: 'Return payload or acknowledgment accompanying a separate request edge (Visual Workspace convention).',
    semantics: { type: 'response', direction: 'forward' },
    style: { pattern: 'dotted', routing: 'curve', color: '#86b5a0', width: 2, opacity: 1, startMarker: 'none', endMarker: 'arrow' },
  },
  {
    id: 'dependency',
    name: 'Dependency',
    category: 'uml',
    notation: 'uml-inspired',
    description: 'UML-inspired dependency: source requires or relies on target.',
    semantics: { type: 'dependency', direction: 'forward' },
    style: { pattern: 'dashed', routing: 'straight', color: '#8b95a7', width: 2, opacity: 1, startMarker: 'none', endMarker: 'arrow' },
  },
  {
    id: 'inheritance',
    name: 'Inheritance',
    category: 'uml',
    notation: 'uml-inspired',
    description: 'UML-inspired generalization with hollow triangle at parent target.',
    semantics: { type: 'inheritance', direction: 'forward' },
    style: { pattern: 'solid', routing: 'elbow', color: '#7da5d4', width: 2, opacity: 1, startMarker: 'none', endMarker: 'triangle' },
  },
  {
    id: 'realization',
    name: 'Realization',
    category: 'uml',
    notation: 'uml-inspired',
    description: 'UML-inspired interface implementation with dashed line and hollow triangle.',
    semantics: { type: 'realization', direction: 'forward' },
    style: { pattern: 'dashed', routing: 'elbow', color: '#8ab8be', width: 2, opacity: 1, startMarker: 'none', endMarker: 'triangle' },
  },
  {
    id: 'aggregation',
    name: 'Aggregation',
    category: 'uml',
    notation: 'uml-inspired',
    description: 'UML-inspired whole-part relation with hollow diamond at container side.',
    semantics: { type: 'aggregation', direction: 'forward' },
    style: { pattern: 'solid', routing: 'elbow', color: '#d0b078', width: 2, opacity: 1, startMarker: 'diamond', endMarker: 'none' },
  },
  {
    id: 'composition',
    name: 'Composition',
    category: 'uml',
    notation: 'uml-inspired',
    description: 'UML-inspired strong ownership with filled diamond at owner side.',
    semantics: { type: 'composition', direction: 'forward' },
    style: { pattern: 'solid', routing: 'elbow', color: '#d0b078', width: 2, opacity: 1, startMarker: 'filled-diamond', endMarker: 'none' },
  },
  {
    id: 'causes',
    name: 'Causes',
    category: 'reasoning',
    notation: 'application-convention',
    description: 'Direct causal or enabling influence between concepts.',
    semantics: { type: 'causation', direction: 'forward' },
    style: { pattern: 'solid', routing: 'curve', color: '#d0b078', width: 2, opacity: 1, startMarker: 'none', endMarker: 'filled-arrow' },
  },
  {
    id: 'supports',
    name: 'Supports',
    category: 'reasoning',
    notation: 'application-convention',
    description: 'Evidence or argument supporting a target claim.',
    semantics: { type: 'support', direction: 'forward' },
    style: { pattern: 'solid', routing: 'curve', color: '#86b5a0', width: 2, opacity: 1, startMarker: 'none', endMarker: 'circle' },
  },
  {
    id: 'contradicts',
    name: 'Contradicts',
    category: 'reasoning',
    notation: 'application-convention',
    description: 'Tension, trade-off, or mutual contradiction between claims.',
    semantics: { type: 'contradiction', direction: 'undirected' },
    style: { pattern: 'dash-dot', routing: 'curve', color: '#cd8c8c', width: 2, opacity: 1, startMarker: 'bar', endMarker: 'bar' },
  },
  {
    id: 'inhibits',
    name: 'Inhibits / blocks',
    category: 'reasoning',
    notation: 'application-convention',
    description: 'Blocking, mitigating, or inhibiting effect ending in a bar.',
    semantics: { type: 'inhibition', direction: 'forward' },
    style: { pattern: 'solid', routing: 'curve', color: '#cd8c8c', width: 2, opacity: 1, startMarker: 'none', endMarker: 'bar' },
  },
  {
    id: 'branch-condition',
    name: 'Branch condition',
    category: 'process',
    notation: 'application-convention',
    description: 'Conditional branch leaving a decision diamond.',
    semantics: { type: 'condition', direction: 'forward' },
    style: { pattern: 'dashed', routing: 'elbow', color: '#d0b078', width: 2, opacity: 1, startMarker: 'none', endMarker: 'filled-arrow' },
  },
  {
    id: 'one-to-many',
    name: 'One-to-many',
    category: 'process',
    notation: 'erd-inspired',
    description: 'ERD-inspired cardinality link between one source and many targets.',
    semantics: { type: 'one-to-many', direction: 'undirected' },
    style: { pattern: 'solid', routing: 'elbow', color: '#8ab8be', width: 2, opacity: 1, startMarker: 'bar', endMarker: 'crow-foot' },
  },
] as const

export function getConnectionPreset(id: string): ConnectionPreset | undefined {
  return CONNECTION_PRESETS.find(preset => preset.id === id)
}

export function getEntityText(entity: VisualEntity): string {
  switch (entity.kind) {
    case 'mindmap': return entity.title
    case 'container': return entity.title
    case 'group': return entity.name ?? 'Group'
    case 'shape': return entity.text ?? ''
    case 'text': return entity.content
    case 'sticky': return entity.content
    case 'line': return entity.label ?? ''
    case 'icon': return entity.label ?? entity.icon
    case 'freehand': return ''
    case 'semantic': return semanticTitle(entity.semanticType, entity.data)
  }
}

export function createDefaultEntity(
  kind: Exclude<EntityKind, 'freehand'>,
  id: string,
  position: Point,
  options?: {
    shape?: ShapeKind
    icon?: IconName
    end?: Point
    title?: string
    tone?: Tone
    color?: string
    theme?: ResolvedTheme
  },
): VisualEntity {
  const palette = CANVAS_THEME_PALETTES[options?.theme ?? 'dark']
  switch (kind) {
    case 'semantic': return createSemanticEntity('task', id, position)
    case 'mindmap':
      return {
        id,
        kind: 'mindmap',
        position,
        title: options?.title ?? 'New node',
        tone: options?.tone ?? 'blue',
        ...(options?.color ? { color: options.color } : {}),
      }
    case 'shape': {
      const shape = options?.shape ?? 'rectangle'
      const defaultSize = shape === 'diamond'
        ? { width: 152, height: 104 }
        : shape === 'cylinder'
          ? { width: 140, height: 108 }
          : shape === 'circle'
            ? { width: 120, height: 120 }
            : DEFAULT_ENTITY_SIZES.shape
      return {
        id,
        kind: 'shape',
        shape,
        position,
        size: defaultSize,
        text: options?.title ?? (shape === 'diamond' ? 'Decision?' : shape === 'cylinder' ? 'Store' : 'Shape'),
        style: {
          ...DEFAULT_SHAPE_STYLE,
          fill: palette.shapeFill,
          borderColor: palette.shapeStroke,
          textColor: palette.shapeText,
          ...(shape === 'rounded-rectangle' ? { cornerRadius: 18 } : shape === 'rectangle' ? { cornerRadius: 4 } : {}),
        },
      }
    }
    case 'text':
      return {
        id,
        kind: 'text',
        position,
        size: DEFAULT_ENTITY_SIZES.text,
        content: options?.title ?? 'Text note',
        style: { ...DEFAULT_TEXT_STYLE, textColor: palette.text },
      }
    case 'sticky':
      return {
        id,
        kind: 'sticky',
        position,
        size: DEFAULT_ENTITY_SIZES.sticky,
        content: options?.title ?? 'Sticky note',
        style: { ...DEFAULT_STICKY_STYLE, backgroundColor: palette.stickyFill, textColor: palette.stickyText },
      }
    case 'line':
      return {
        id,
        kind: 'line',
        start: { kind: 'free', point: position },
        end: { kind: 'free', point: options?.end ?? { x: position.x + 180, y: position.y } },
        ...(options?.title ? { label: options.title } : {}),
        style: { ...DEFAULT_LINE_STYLE, color: palette.lineStroke },
      }
    case 'icon':
      return {
        id,
        kind: 'icon',
        position,
        size: DEFAULT_ENTITY_SIZES.icon,
        icon: options?.icon ?? 'box',
        color: options?.color ?? palette.iconColor,
        label: options?.title ?? 'Component',
      }
    case 'container':
      return {
        id,
        kind: 'container',
        position,
        size: DEFAULT_ENTITY_SIZES.container,
        title: options?.title ?? 'Section',
        padding: DEFAULT_CONTAINER_PADDING,
        style: {
          ...DEFAULT_CONTAINER_STYLE,
          fill: palette.containerFill,
          borderColor: palette.containerStroke,
          titleColor: palette.containerTitle,
        },
      }
    case 'group':
      return {
        id,
        kind: 'group',
        position,
        size: { width: 120, height: 80 },
        name: options?.title ?? 'Group',
      }
  }
}
