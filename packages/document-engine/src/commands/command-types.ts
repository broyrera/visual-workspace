import { z } from 'zod'
import { cardinalitySchema, databaseRelationshipSchema } from '../domain/entities.ts'
import { semanticDataSchema } from '../semantic/registry.ts'
import {
  anchorSpecSchema,
  compositionLayoutPreferencesSchema,
  connectionLabelSchema,
  connectionSchema,
  connectionSemanticsSchema,
  connectorEndpointSchema,
  containerStyleSchema,
  contentFormatSchema,
  directionalitySchema,
  documentSchema,
  editableRouteSchema,
  customPortSchema,
  geometrySchema,
  hexColorSchema,
  iconNameSchema,
  lineStyleSchema,
  linkStyleSchema,
  metadataSchema,
  mindmapEntitySchema,
  nodeTypographySchema,
  pointSchema,
  presentationModeSchema,
  shapeKindSchema,
  shapeStyleSchema,
  sizeSchema,
  sizingModeSchema,
  sizingSpecSchema,
  stickyStyleSchema,
  textStyleSchema,
  toneSchema,
  viewportSchema,
  visualEntitySchema,
  type Board,
  type DocumentMetadata,
  type ValidationCode,
  type Viewport,
} from '../domain/domain.ts'

export { toneSchema, type Tone } from '../domain/domain.ts'

export const partialLinkStyleSchema = linkStyleSchema.partial().strict()

export const partialConnectionSemanticsSchema = z.object({
  cardinality: cardinalitySchema.nullable().optional(),
  databaseKind: databaseRelationshipSchema.nullable().optional(),
  type: z.string().nullable().optional(),
  direction: directionalitySchema.optional(),
  description: z.string().nullable().optional(),
}).strict()

export const geometryPatchSchema = z.object({
  control: pointSchema.nullable().optional(),
  waypoints: z.array(pointSchema).nullable().optional(),
  route: editableRouteSchema.nullable().optional(),
  label: pointSchema.nullable().optional(),
  note: pointSchema.nullable().optional(),
}).strict()

export const entityPatchSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('semantic'),
    data: semanticDataSchema.optional(),
    unset: z.array(z.string().min(1)).max(100).optional(),
    presentation: presentationModeSchema.optional(),
    sizing: sizingSpecSchema.optional(),
    color: hexColorSchema.nullable().optional(),
  }),
  z.object({
    kind: z.literal('mindmap'),
    title: z.string().trim().min(1).optional(),
    body: z.string().nullable().optional(),
    category: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
    tone: toneSchema.optional(),
    color: hexColorSchema.nullable().optional(),
    size: sizeSchema.nullable().optional(),
    sizing: sizingSpecSchema.nullable().optional(),
    presentation: presentationModeSchema.nullable().optional(),
    textStyle: nodeTypographySchema.nullable().optional(),
  }).strict(),
  z.object({
    kind: z.literal('shape'),
    shape: shapeKindSchema.optional(),
    text: z.string().nullable().optional(),
    body: z.string().nullable().optional(),
    category: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
    sizing: sizingSpecSchema.nullable().optional(),
    presentation: presentationModeSchema.nullable().optional(),
    style: shapeStyleSchema.partial().strict().optional(),
  }).strict(),
  z.object({
    kind: z.literal('text'),
    content: z.string().optional(),
    contentFormat: contentFormatSchema.nullable().optional(),
    sizing: sizingSpecSchema.nullable().optional(),
    presentation: presentationModeSchema.nullable().optional(),
    style: textStyleSchema.partial().strict().optional(),
  }).strict(),
  z.object({
    kind: z.literal('sticky'),
    content: z.string().optional(),
    body: z.string().nullable().optional(),
    category: z.string().nullable().optional(),
    contentFormat: contentFormatSchema.nullable().optional(),
    notes: z.string().nullable().optional(),
    sizing: sizingSpecSchema.nullable().optional(),
    presentation: presentationModeSchema.nullable().optional(),
    style: stickyStyleSchema.partial().strict().optional(),
  }).strict(),
  z.object({
    kind: z.literal('line'),
    start: connectorEndpointSchema.optional(),
    end: connectorEndpointSchema.optional(),
    label: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
    category: z.string().nullable().optional(),
    semantics: partialConnectionSemanticsSchema.nullable().optional(),
    style: lineStyleSchema.partial().strict().optional(),
    labels: z.array(connectionLabelSchema).nullable().optional(),
    geometry: geometryPatchSchema.nullable().optional(),
  }).strict(),
  z.object({
    kind: z.literal('icon'),
    icon: iconNameSchema.optional(),
    color: hexColorSchema.optional(),
    label: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
  }).strict(),
  z.object({
    kind: z.literal('container'),
    title: z.string().optional(),
    body: z.string().nullable().optional(),
    category: z.string().nullable().optional(),
    presentation: presentationModeSchema.nullable().optional(),
    notes: z.string().nullable().optional(),
    padding: z.number().finite().min(0).max(160).nullable().optional(),
    layout: compositionLayoutPreferencesSchema.nullable().optional(),
    style: containerStyleSchema.partial().strict().optional(),
  }).strict(),
  z.object({
    kind: z.literal('group'),
    name: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
  }).strict(),
])

export const createEntityCommandSchema = z.object({
  type: z.literal('createEntity'),
  entity: visualEntitySchema,
  parent: z.string().min(1).optional(),
  sibling: z.object({ id: z.string().min(1), before: z.boolean() }).strict().optional(),
}).strict()

export const updateEntityCommandSchema = z.object({
  type: z.literal('updateEntity'),
  id: z.string().min(1),
  changes: entityPatchSchema,
}).strict()

export const moveEntitiesCommandSchema = z.object({
  type: z.literal('moveEntities'),
  moves: z.array(z.object({
    id: z.string().min(1),
    position: pointSchema.optional(),
    end: pointSchema.optional(),
    delta: pointSchema.optional(),
  }).strict()).min(1),
}).strict()

export const resizeEntityCommandSchema = z.object({
  type: z.literal('resizeEntity'),
  id: z.string().min(1),
  size: sizeSchema,
  position: pointSchema.optional(),
  sizingMode: sizingModeSchema.optional(),
}).strict()

export const deleteEntitiesCommandSchema = z.object({
  type: z.literal('deleteEntities'),
  ids: z.array(z.string().min(1)).min(1),
  mode: z.enum(['keep-children', 'subtree']).default('keep-children'),
}).strict()

export const duplicateEntitiesCommandSchema = z.object({
  type: z.literal('duplicateEntities'),
  ids: z.array(z.string().min(1)).min(1),
  subtree: z.boolean().default(true),
  offset: pointSchema.optional(),
}).strict()

// Backward-compatible mindmap & freehand command schemas
export const createNodeCommandSchema = z.object({
  type: z.literal('createNode'),
  id: z.string().min(1).optional(),
  title: z.string().trim().min(1),
  position: pointSchema.optional(),
  parent: z.string().min(1).optional(),
  sibling: z.object({ id: z.string().min(1), before: z.boolean() }).strict().optional(),
  notes: z.string().optional(),
  tone: toneSchema.optional(),
  color: hexColorSchema.optional(),
}).strict()

export const updateNodeCommandSchema = z.object({
  type: z.literal('updateNode'),
  id: z.string().min(1),
  changes: z.object({
    title: z.string().trim().min(1).optional(),
    notes: z.string().nullable().optional(),
    tone: toneSchema.optional(),
    color: hexColorSchema.nullable().optional(),
  }).strict(),
}).strict()

export const moveNodesCommandSchema = z.object({
  type: z.literal('moveNodes'),
  moves: z.array(z.object({ id: z.string().min(1), position: pointSchema }).strict()).min(1),
}).strict()

export const deleteNodesCommandSchema = z.object({
  type: z.literal('deleteNodes'),
  ids: z.array(z.string().min(1)).min(1),
  mode: z.enum(['keep-children', 'subtree']),
}).strict()

export const reparentNodeCommandSchema = z.object({
  type: z.literal('reparentNode'),
  id: z.string().min(1),
  parent: z.string().min(1).nullable(),
  linkId: z.string().min(1).optional(),
}).strict()

export const reorderChildCommandSchema = z.object({
  type: z.literal('reorderChild'),
  id: z.string().min(1),
  direction: z.union([z.literal(-1), z.literal(1)]),
}).strict()

export const createConnectionCommandSchema = z.object({
  type: z.literal('createConnection'),
  id: z.string().min(1).optional(),
  kind: connectionSchema.shape.kind.default('relation'),
  source: z.string().min(1),
  target: z.string().min(1),
  sourceAnchor: anchorSpecSchema.optional(),
  targetAnchor: anchorSpecSchema.optional(),
  title: z.string().optional(),
  notes: z.string().optional(),
  category: z.string().optional(),
  preset: z.string().min(1).optional(),
  semantics: connectionSemanticsSchema.partial().strict().optional(),
  style: partialLinkStyleSchema.optional(),
  labels: z.array(connectionLabelSchema).optional(),
  geometry: geometrySchema.optional(),
  parentId: z.string().min(1).optional(),
  locked: z.boolean().optional(),
  hidden: z.boolean().optional(),
}).strict()

export const updateConnectionCommandSchema = z.object({
  type: z.literal('updateConnection'),
  id: z.string().min(1),
  changes: z.object({
    title: z.string().optional(),
    notes: z.string().nullable().optional(),
    category: z.string().optional(),
    semantics: partialConnectionSemanticsSchema.optional(),
    style: partialLinkStyleSchema.optional(),
    labels: z.array(connectionLabelSchema).nullable().optional(),
  }).strict(),
}).strict()

export const reconnectConnectionCommandSchema = z.object({
  type: z.literal('reconnectConnection'),
  id: z.string().min(1),
  source: z.string().min(1).optional(),
  target: z.string().min(1).optional(),
  sourceAnchor: anchorSpecSchema.nullable().optional(),
  targetAnchor: anchorSpecSchema.nullable().optional(),
}).strict()

export const createConnectorCommandSchema = z.object({
  type: z.literal('createConnector'),
  id: z.string().min(1).optional(),
  start: connectorEndpointSchema,
  end: connectorEndpointSchema,
  title: z.string().optional(),
  notes: z.string().optional(),
  category: z.string().optional(),
  preset: z.string().min(1).optional(),
  semantics: connectionSemanticsSchema.partial().strict().optional(),
  style: partialLinkStyleSchema.optional(),
  labels: z.array(connectionLabelSchema).optional(),
  geometry: geometrySchema.optional(),
  parentId: z.string().min(1).optional(),
  locked: z.boolean().optional(),
  hidden: z.boolean().optional(),
}).strict()

export const setConnectorEndpointCommandSchema = z.object({
  type: z.literal('setConnectorEndpoint'),
  id: z.string().min(1),
  handle: z.enum(['start', 'end']),
  endpoint: connectorEndpointSchema,
}).strict()

export const reverseConnectionCommandSchema = z.object({
  type: z.literal('reverseConnection'),
  id: z.string().min(1),
  representationOnly: z.boolean().optional(),
}).strict()

export const upsertPortFields = { entityId: z.string().min(1), port: customPortSchema }
export const deletePortFields = {
  entityId: z.string().min(1),
  portId: z.string().min(1).max(200),
  replacement: z.union([
    z.strictObject({ mode: z.literal('auto') }),
    z.strictObject({ mode: z.literal('port'), portId: z.string().min(1).max(200) }),
  ]).optional(),
}
export const editConnectorRouteFields = {
  id: z.string().min(1),
  edit: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('remove-bend'), index: z.number().int().min(1).max(254) }),
    z.strictObject({ kind: z.literal('simplify') }),
    z.strictObject({ kind: z.literal('clear') }),
  ]),
}

const upsertPortCommandSchema = z.strictObject({ type: z.literal('upsertPort'), ...upsertPortFields })
const deletePortCommandSchema = z.strictObject({ type: z.literal('deletePort'), ...deletePortFields })
const editConnectorRouteCommandSchema = z.strictObject({ type: z.literal('editConnectorRoute'), ...editConnectorRouteFields })

export const customPortCapabilities = {
  field: 'ports',
  anchorMode: 'port',
  positionModes: ['perimeter', 'normalized'],
  patchOperations: ['port.upsert', 'port.delete', 'connector.setEndpoint'],
  directions: ['input', 'output', 'bidirectional'],
}

export const connectorRoutingModes = ['straight', 'curve', 'orthogonal', 'manual-orthogonal', 'polyline'] as const
export type ConnectorRoutingMode = typeof connectorRoutingModes[number]

export const connectorRoutingCapabilities = {
  modes: connectorRoutingModes,
  patchOperation: 'connector.routing',
  editOperation: 'connector.editRoute',
  explicitGeometry: { field: 'geometry.route', maxVertices: 256, coordinateSpace: 'world' },
  cornerRadius: { min: 0, max: 64 },
}

export const connectorRoutingFields = {
  id: z.string().min(1),
  routing: z.enum(connectorRoutingModes),
  route: editableRouteSchema.optional(),
}

export const setConnectorRoutingCommandSchema = z.strictObject({
  type: z.literal('setConnectorRouting'),
  ...connectorRoutingFields,
})

export const setConnectionGeometryCommandSchema = z.object({
  type: z.literal('setConnectionGeometry'),
  id: z.string().min(1),
  geometry: geometryPatchSchema.nullable(),
}).strict()

export const deleteConnectionsCommandSchema = z.object({
  type: z.literal('deleteConnections'),
  ids: z.array(z.string().min(1)).min(1),
}).strict()

export const createStrokeCommandSchema = z.object({
  type: z.literal('createStroke'),
  stroke: z.object({
    id: z.string().min(1),
    position: pointSchema,
    points: z.array(pointSchema).min(1),
    width: z.number().positive(),
    height: z.number().positive(),
  }).strict(),
}).strict()

export const moveStrokesCommandSchema = z.object({
  type: z.literal('moveStrokes'),
  moves: z.array(z.object({ id: z.string().min(1), position: pointSchema }).strict()).min(1),
}).strict()

export const deleteStrokesCommandSchema = z.object({
  type: z.literal('deleteStrokes'),
  ids: z.array(z.string().min(1)).min(1),
}).strict()

export const setCollapsedCommandSchema = z.object({
  type: z.literal('setCollapsed'),
  id: z.string().min(1),
  collapsed: z.boolean(),
}).strict()

export const setNoteOpenCommandSchema = z.object({
  type: z.literal('setNoteOpen'),
  id: z.string().min(1),
  open: z.boolean(),
}).strict()

export const fitContainerCommandSchema = z.object({
  type: z.literal('fitContainer'),
  id: z.string().min(1),
  padding: z.number().finite().min(0).max(160).optional(),
}).strict()

export const groupEntitiesCommandSchema = z.object({
  type: z.literal('groupEntities'),
  ids: z.array(z.string().min(1)).min(1),
  id: z.string().min(1).optional(),
  name: z.string().optional(),
  parentId: z.string().min(1).optional(),
}).strict()

export const ungroupEntityCommandSchema = z.object({
  type: z.literal('ungroupEntity'),
  id: z.string().min(1),
}).strict()

export const setCompositionParentCommandSchema = z.object({
  type: z.literal('setCompositionParent'),
  ids: z.array(z.string().min(1)).min(1),
  parentId: z.string().min(1).nullable(),
}).strict()

export const setCompositionFlagsCommandSchema = z.object({
  type: z.literal('setCompositionFlags'),
  ids: z.array(z.string().min(1)).min(1),
  locked: z.boolean().optional(),
  hidden: z.boolean().optional(),
}).strict()

export const reorderEntitiesCommandSchema = z.object({
  type: z.literal('reorderEntities'),
  ids: z.array(z.string().min(1)).min(1),
  action: z.enum(['bring-forward', 'send-backward', 'bring-to-front', 'send-to-back']),
}).strict()

export const alignEntitiesCommandSchema = z.object({
  type: z.literal('alignEntities'),
  ids: z.array(z.string().min(1)).min(2),
  alignment: z.enum(['left', 'center', 'right', 'top', 'middle', 'bottom']),
}).strict()

export const distributeEntitiesCommandSchema = z.object({
  type: z.literal('distributeEntities'),
  ids: z.array(z.string().min(1)).min(3),
  axis: z.enum(['horizontal', 'vertical']),
}).strict()

export const matchEntitySizeCommandSchema = z.object({
  type: z.literal('matchEntitySize'),
  ids: z.array(z.string().min(1)).min(2),
  dimension: z.enum(['width', 'height', 'both']),
}).strict()

export const applyLayoutPositionsCommandSchema = z.object({
  type: z.literal('applyLayoutPositions'),
  positions: z.array(z.object({ id: z.string().min(1), position: pointSchema }).strict()),
}).strict()

export const pasteFragmentCommandSchema = z.object({
  type: z.literal('pasteFragment'),
  fragment: documentSchema,
  at: pointSchema.optional(),
}).strict()

export const renameDocumentCommandSchema = z.object({
  type: z.literal('renameDocument'),
  title: z.string().trim().min(1),
}).strict()

export const replaceDocumentCommandSchema = z.object({
  type: z.literal('replaceDocument'),
  state: z.object({
    board: documentSchema,
    metadata: metadataSchema,
  }).strict(),
}).strict()

export const appendDocumentCommandSchema = z.object({
  type: z.literal('appendDocument'),
  additions: z.object({
    entities: z.array(visualEntitySchema),
    connections: z.array(connectionSchema),
    collapsed: z.array(z.string().min(1)),
    openNotes: z.array(z.string().min(1)),
  }).strict(),
}).strict()

export const documentCommandSchema = z.discriminatedUnion('type', [
  createEntityCommandSchema,
  updateEntityCommandSchema,
  moveEntitiesCommandSchema,
  resizeEntityCommandSchema,
  deleteEntitiesCommandSchema,
  duplicateEntitiesCommandSchema,
  createNodeCommandSchema,
  updateNodeCommandSchema,
  moveNodesCommandSchema,
  deleteNodesCommandSchema,
  reparentNodeCommandSchema,
  reorderChildCommandSchema,
  createConnectionCommandSchema,
  updateConnectionCommandSchema,
  reconnectConnectionCommandSchema,
  createConnectorCommandSchema,
  setConnectorEndpointCommandSchema,
  reverseConnectionCommandSchema,
  setConnectionGeometryCommandSchema,
  setConnectorRoutingCommandSchema,
  upsertPortCommandSchema,
  deletePortCommandSchema,
  editConnectorRouteCommandSchema,
  deleteConnectionsCommandSchema,
  createStrokeCommandSchema,
  moveStrokesCommandSchema,
  deleteStrokesCommandSchema,
  setCollapsedCommandSchema,
  setNoteOpenCommandSchema,
  groupEntitiesCommandSchema,
  ungroupEntityCommandSchema,
  setCompositionParentCommandSchema,
  setCompositionFlagsCommandSchema,
  reorderEntitiesCommandSchema,
  alignEntitiesCommandSchema,
  distributeEntitiesCommandSchema,
  matchEntitySizeCommandSchema,
  fitContainerCommandSchema,
  applyLayoutPositionsCommandSchema,
  pasteFragmentCommandSchema,
  renameDocumentCommandSchema,
  replaceDocumentCommandSchema,
  appendDocumentCommandSchema,
])

export type DocumentCommand = z.infer<typeof documentCommandSchema>
export type EntityPatch = z.infer<typeof entityPatchSchema>

export type CommandIssueCode =
  | ValidationCode
  | 'missing_entity'
  | 'invalid_command'
  | 'invalid_precondition'
  | 'locked'
  | 'interaction_active'
  | 'fingerprint_conflict'
  | 'metadata_conflict'
  | 'backup_failed'

export interface CommandIssue {
  code: CommandIssueCode
  path: string
  entityId?: string
  operationIndex?: number
  message: string
}

export interface CommandExecutionContext {
  actor: 'human' | 'patch' | 'import' | 'system'
  now: () => string
  nextId: () => string
}

export type CommandResult =
  | {
      ok: true
      nextState: { board: Board; metadata: DocumentMetadata }
      affectedIds: string[]
      createdIds: string[]
    }
  | {
      ok: false
      issues: CommandIssue[]
    }

export type InteractionKind = 'drag' | 'text' | 'route' | 'resize' | 'create'

export interface TransactionRequest {
  actor: CommandExecutionContext['actor']
  commands: DocumentCommand[]
  nextViewport?: Viewport
  requiresBackup?: boolean
  baseFingerprint?: string
  baseMetadataTitle?: string
  warnings?: string[]
  description?: string
}

export interface TransactionDiff {
  isNoOp: boolean
  addedEntities: Array<{
    id: string
    kind: z.infer<typeof visualEntitySchema>['kind']
    title: string
    parent?: string
    position: { x: number; y: number }
    size?: { width: number; height: number }
  }>
  modifiedEntities: Array<{
    id: string
    kind: z.infer<typeof visualEntitySchema>['kind']
    title: string
    changedFields: string[]
    before: Record<string, unknown>
    after: Record<string, unknown>
  }>
  deletedEntities: Array<{
    id: string
    kind: z.infer<typeof visualEntitySchema>['kind']
    title: string
    parent?: string
  }>
  reparentedNodes: Array<{ id: string; title: string; fromParent?: string; toParent?: string }>
  addedConnections: Array<{ id: string; kind: 'hierarchy' | 'relation'; source: string; target: string; title: string }>
  modifiedConnections: Array<{
    id: string
    kind: 'hierarchy' | 'relation'
    title: string
    changedFields: string[]
    before: Record<string, unknown>
    after: Record<string, unknown>
  }>
  deletedConnections: Array<{ id: string; kind: 'hierarchy' | 'relation'; source: string; target: string; title: string }>
  metadataChanges?: { titleBefore: string; titleAfter: string }
  affectedSubtrees: string[]
  destructiveOperations: Array<{
    kind: 'delete_entities' | 'delete_connections' | 'replace_document'
    summary: string
    count: number
  }>
}

export interface PreparedTransaction {
  readonly handleId: string
  readonly actor: CommandExecutionContext['actor']
  readonly baseDocumentId: string
  readonly baseEditorRevision: string
  readonly baseFingerprint?: string
  readonly requiresBackup: boolean
  readonly commandCount: number
  readonly affectedIds: string[]
  readonly createdIds: string[]
  readonly diff: TransactionDiff
  readonly warnings: string[]
}

export type PrepareTransactionResult =
  | { ok: true; prepared: PreparedTransaction }
  | { ok: false; issues: CommandIssue[] }

export type TransactionCommitResult =
  | {
      ok: true
      transactionId: string
      documentId: string
      previousEditorRevision: string
      editorRevision: string
      affectedIds: string[]
      createdIds: string[]
      diff: TransactionDiff
    }
  | { ok: false; issues: CommandIssue[] }

export const MAX_PATCH_OPERATIONS = 10_000

export const defaultCommandContext: CommandExecutionContext = {
  actor: 'human',
  now: () => new Date().toISOString(),
  nextId: () => crypto.randomUUID(),
}

export { mindmapEntitySchema, viewportSchema }
