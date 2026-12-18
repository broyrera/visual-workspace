import { z } from 'zod'
import {
  DEFAULT_LINE_STYLE,
  MAX_DOCUMENT_BYTES,
  anchorSpecSchema,
  compositionMemberFields,
  computeBoardFingerprint,
  connectionLabelSchema,
  connectionSchema,
  connectionSemanticsSchema,
  connectorEndpointSchema,
  geometrySchema,
  hexColorSchema,
  iconNameSchema,
  legacyV3DocumentSchema,
  legacyV3EntitySchema,
  legacyV3LineStyleSchema,
  mapZodIssues,
  pointSchema,
  sizeSchema,
  visualEntitySchema,
  type Board,
  type DocumentSnapshot,
  type DocumentState,
  type LegacyBoardV3,
} from '../domain/domain.ts'
import {
  MAX_PATCH_OPERATIONS,
  defaultCommandContext,
  connectorRoutingFields,
  upsertPortFields,
  deletePortFields,
  editConnectorRouteFields,
  entityPatchSchema,
  geometryPatchSchema,
  partialConnectionSemanticsSchema,
  partialLinkStyleSchema,
  toneSchema,
  type CommandExecutionContext,
  type CommandIssue,
  type DocumentCommand,
  type PrepareTransactionResult,
  type TransactionRequest,
} from '../commands/command-types.ts'
import { evaluateTransaction, prepareTransaction } from '../transactions/transactions.ts'

export const MAX_PATCH_BYTES = MAX_DOCUMENT_BYTES
export const MAX_PATCH_NESTING_DEPTH = 64
export { MAX_PATCH_OPERATIONS }

const patchLinkStyleSchema = partialLinkStyleSchema.extend({
  arrows: z.enum(['none', 'end', 'both']).optional(),
}).strict()

function normalizePatchStyle(style: z.infer<typeof patchLinkStyleSchema> | undefined) {
  if (!style) return undefined
  const { arrows, ...rest } = style
  const arrowMarkers = arrows === 'none'
    ? { startMarker: 'none' as const, endMarker: 'none' as const }
    : arrows === 'both'
      ? { startMarker: 'filled-arrow' as const, endMarker: 'filled-arrow' as const }
      : arrows === 'end'
        ? { startMarker: 'none' as const, endMarker: 'filled-arrow' as const }
        : {}
  return { ...arrowMarkers, ...rest }
}

const legacyV1EntityPatchSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('mindmap'),
    title: z.string().trim().min(1).optional(),
    notes: z.string().nullable().optional(),
    tone: toneSchema.optional(),
    color: hexColorSchema.nullable().optional(),
  }).strict(),
  z.object({
    kind: z.literal('shape'),
    shape: z.enum(['rectangle', 'rounded-rectangle', 'ellipse', 'diamond', 'cylinder']).optional(),
    text: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
    style: z.record(z.string(), z.unknown()).optional(),
  }).strict(),
  z.object({
    kind: z.literal('text'),
    content: z.string().optional(),
    style: z.record(z.string(), z.unknown()).optional(),
  }).strict(),
  z.object({
    kind: z.literal('sticky'),
    content: z.string().optional(),
    notes: z.string().nullable().optional(),
    style: z.record(z.string(), z.unknown()).optional(),
  }).strict(),
  z.object({
    kind: z.literal('line'),
    position: pointSchema.optional(),
    end: pointSchema.optional(),
    label: z.string().nullable().optional(),
    style: legacyV3LineStyleSchema.partial().strict().optional(),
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
    notes: z.string().nullable().optional(),
    style: z.record(z.string(), z.unknown()).optional(),
  }).strict(),
])

export const legacyV1PatchOperationSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('entity.create'),
    entity: legacyV3EntitySchema,
    parent: z.string().min(1).optional(),
    sibling: z.object({ id: z.string().min(1), before: z.boolean() }).strict().optional(),
  }).strict(),
  z.object({
    op: z.literal('entity.update'),
    id: z.string().min(1),
    changes: legacyV1EntityPatchSchema,
  }).strict(),
  z.object({
    op: z.literal('entity.move'),
    id: z.string().min(1),
    position: pointSchema,
    end: pointSchema.optional(),
  }).strict(),
  z.object({
    op: z.literal('entities.move'),
    moves: z.array(z.object({
      id: z.string().min(1),
      position: pointSchema,
      end: pointSchema.optional(),
    }).strict()).min(1).max(MAX_PATCH_OPERATIONS),
  }).strict(),
  z.object({
    op: z.literal('entity.resize'),
    id: z.string().min(1),
    size: sizeSchema,
    position: pointSchema.optional(),
  }).strict(),
  z.object({
    op: z.literal('entity.delete'),
    id: z.string().min(1),
    mode: z.enum(['keep-children', 'subtree']).default('keep-children'),
  }).strict(),
  z.object({
    op: z.literal('entities.delete'),
    ids: z.array(z.string().min(1)).min(1).max(MAX_PATCH_OPERATIONS),
    mode: z.enum(['keep-children', 'subtree']).default('keep-children'),
  }).strict(),
  z.object({
    op: z.literal('entity.duplicate'),
    ids: z.array(z.string().min(1)).min(1).max(MAX_PATCH_OPERATIONS),
    subtree: z.boolean().default(true),
    offset: pointSchema.optional(),
  }).strict(),
  z.object({
    op: z.literal('node.create'),
    id: z.string().min(1).optional(),
    title: z.string().trim().min(1),
    position: pointSchema.optional(),
    parent: z.string().min(1).optional(),
    notes: z.string().optional(),
    tone: toneSchema.optional(),
    color: hexColorSchema.optional(),
  }).strict(),
  z.object({
    op: z.literal('node.update'),
    id: z.string().min(1),
    changes: z.object({
      title: z.string().trim().min(1).optional(),
      notes: z.string().nullable().optional(),
      tone: toneSchema.optional(),
      color: hexColorSchema.nullable().optional(),
    }).strict(),
  }).strict(),
  z.object({
    op: z.literal('node.move'),
    id: z.string().min(1),
    position: pointSchema,
  }).strict(),
  z.object({
    op: z.literal('nodes.move'),
    moves: z.array(z.object({ id: z.string().min(1), position: pointSchema }).strict()).min(1).max(MAX_PATCH_OPERATIONS),
  }).strict(),
  z.object({
    op: z.literal('node.delete'),
    id: z.string().min(1),
    mode: z.enum(['keep-children', 'subtree']),
  }).strict(),
  z.object({
    op: z.literal('nodes.delete'),
    ids: z.array(z.string().min(1)).min(1).max(MAX_PATCH_OPERATIONS),
    mode: z.enum(['keep-children', 'subtree']),
  }).strict(),
  z.object({
    op: z.literal('node.reparent'),
    id: z.string().min(1),
    parent: z.string().min(1).nullable(),
  }).strict(),
  z.object({
    op: z.literal('node.reorder'),
    id: z.string().min(1),
    direction: z.union([z.literal(-1), z.literal(1)]),
  }).strict(),
  z.object({
    op: z.literal('connection.create'),
    id: z.string().min(1).optional(),
    kind: connectionSchema.shape.kind.default('relation'),
    source: z.string().min(1),
    target: z.string().min(1),
    title: z.string().optional(),
    notes: z.string().optional(),
    category: z.string().optional(),
    preset: z.string().min(1).optional(),
    semantics: connectionSemanticsSchema.partial().strict().optional(),
    style: patchLinkStyleSchema.optional(),
    labels: z.array(connectionLabelSchema).optional(),
    geometry: geometrySchema.optional(),
  }).strict(),
  z.object({
    op: z.literal('connection.update'),
    id: z.string().min(1),
    changes: z.object({
      title: z.string().optional(),
      notes: z.string().nullable().optional(),
      category: z.string().optional(),
      semantics: partialConnectionSemanticsSchema.optional(),
      style: patchLinkStyleSchema.optional(),
      labels: z.array(connectionLabelSchema).nullable().optional(),
    }).strict(),
  }).strict(),
  z.object({
    op: z.literal('connection.reconnect'),
    id: z.string().min(1),
    source: z.string().min(1).optional(),
    target: z.string().min(1).optional(),
  }).strict(),
  z.object({
    op: z.literal('connection.reverse'),
    id: z.string().min(1),
    representationOnly: z.boolean().optional(),
  }).strict(),
  z.object({
    op: z.literal('connection.geometry'),
    id: z.string().min(1),
    geometry: geometryPatchSchema.nullable(),
  }).strict(),
  z.object({
    op: z.literal('connection.delete'),
    id: z.string().min(1),
  }).strict(),
  z.object({
    op: z.literal('hierarchy.setCollapsed'),
    id: z.string().min(1),
    collapsed: z.boolean(),
  }).strict(),
  z.object({
    op: z.literal('note.setOpen'),
    id: z.string().min(1),
    open: z.boolean(),
  }).strict(),
  z.object({
    op: z.literal('document.rename'),
    title: z.string().trim().min(1),
  }).strict(),
  z.object({
    op: z.literal('composition.group'),
    ids: z.array(z.string().min(1)).min(1),
    id: z.string().min(1).optional(),
    name: z.string().optional(),
    parentId: z.string().min(1).optional(),
  }).strict(),
  z.object({
    op: z.literal('composition.ungroup'),
    id: z.string().min(1),
  }).strict(),
  z.object({
    op: z.literal('composition.setParent'),
    ids: z.array(z.string().min(1)).min(1),
    parentId: z.string().min(1).nullable(),
  }).strict(),
  z.object({
    op: z.literal('composition.setFlags'),
    ids: z.array(z.string().min(1)).min(1),
    locked: z.boolean().optional(),
    hidden: z.boolean().optional(),
  }).strict(),
  z.object({
    op: z.literal('composition.reorder'),
    ids: z.array(z.string().min(1)).min(1),
    action: z.enum(['bring-forward', 'send-backward', 'bring-to-front', 'send-to-back']),
  }).strict(),
  z.object({
    op: z.literal('composition.align'),
    ids: z.array(z.string().min(1)).min(2),
    alignment: z.enum(['left', 'center', 'right', 'top', 'middle', 'bottom']),
  }).strict(),
  z.object({
    op: z.literal('composition.distribute'),
    ids: z.array(z.string().min(1)).min(3),
    axis: z.enum(['horizontal', 'vertical']),
  }).strict(),
  z.object({
    op: z.literal('composition.matchSize'),
    ids: z.array(z.string().min(1)).min(2),
    dimension: z.enum(['width', 'height', 'both']),
  }).strict(),
  z.object({
    op: z.literal('composition.fitContainer'),
    id: z.string().min(1),
    padding: z.number().finite().min(0).max(160).optional(),
  }).strict(),
])

export const patchOperationSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('entity.create'),
    entity: visualEntitySchema,
    parent: z.string().min(1).optional(),
    sibling: z.object({ id: z.string().min(1), before: z.boolean() }).strict().optional(),
  }).strict(),
  z.object({
    op: z.literal('entity.update'),
    id: z.string().min(1),
    changes: entityPatchSchema,
  }).strict(),
  z.object({
    op: z.literal('entity.move'),
    id: z.string().min(1),
    position: pointSchema.optional(),
    end: pointSchema.optional(),
    delta: pointSchema.optional(),
  }).strict(),
  z.object({
    op: z.literal('entities.move'),
    moves: z.array(z.object({
      id: z.string().min(1),
      position: pointSchema.optional(),
      end: pointSchema.optional(),
      delta: pointSchema.optional(),
    }).strict()).min(1).max(MAX_PATCH_OPERATIONS),
  }).strict(),
  z.object({
    op: z.literal('entity.resize'),
    id: z.string().min(1),
    size: sizeSchema,
    position: pointSchema.optional(),
  }).strict(),
  z.object({
    op: z.literal('entity.delete'),
    id: z.string().min(1),
    mode: z.enum(['keep-children', 'subtree']).default('keep-children'),
  }).strict(),
  z.object({
    op: z.literal('entities.delete'),
    ids: z.array(z.string().min(1)).min(1).max(MAX_PATCH_OPERATIONS),
    mode: z.enum(['keep-children', 'subtree']).default('keep-children'),
  }).strict(),
  z.object({
    op: z.literal('entity.duplicate'),
    ids: z.array(z.string().min(1)).min(1).max(MAX_PATCH_OPERATIONS),
    subtree: z.boolean().default(true),
    offset: pointSchema.optional(),
  }).strict(),
  z.object({
    op: z.literal('node.create'),
    id: z.string().min(1).optional(),
    title: z.string().trim().min(1),
    position: pointSchema.optional(),
    parent: z.string().min(1).optional(),
    notes: z.string().optional(),
    tone: toneSchema.optional(),
    color: hexColorSchema.optional(),
  }).strict(),
  z.object({
    op: z.literal('node.update'),
    id: z.string().min(1),
    changes: z.object({
      title: z.string().trim().min(1).optional(),
      notes: z.string().nullable().optional(),
      tone: toneSchema.optional(),
      color: hexColorSchema.nullable().optional(),
    }).strict(),
  }).strict(),
  z.object({
    op: z.literal('node.move'),
    id: z.string().min(1),
    position: pointSchema,
  }).strict(),
  z.object({
    op: z.literal('nodes.move'),
    moves: z.array(z.object({ id: z.string().min(1), position: pointSchema }).strict()).min(1).max(MAX_PATCH_OPERATIONS),
  }).strict(),
  z.object({
    op: z.literal('node.delete'),
    id: z.string().min(1),
    mode: z.enum(['keep-children', 'subtree']),
  }).strict(),
  z.object({
    op: z.literal('nodes.delete'),
    ids: z.array(z.string().min(1)).min(1).max(MAX_PATCH_OPERATIONS),
    mode: z.enum(['keep-children', 'subtree']),
  }).strict(),
  z.object({
    op: z.literal('node.reparent'),
    id: z.string().min(1),
    parent: z.string().min(1).nullable(),
  }).strict(),
  z.object({
    op: z.literal('node.reorder'),
    id: z.string().min(1),
    direction: z.union([z.literal(-1), z.literal(1)]),
  }).strict(),
  z.object({
    op: z.literal('connection.create'),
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
    style: patchLinkStyleSchema.optional(),
    labels: z.array(connectionLabelSchema).optional(),
    geometry: geometrySchema.optional(),
    ...compositionMemberFields,
  }).strict(),
  z.object({
    op: z.literal('connection.update'),
    id: z.string().min(1),
    changes: z.object({
      title: z.string().optional(),
      notes: z.string().nullable().optional(),
      category: z.string().optional(),
      semantics: partialConnectionSemanticsSchema.optional(),
      style: patchLinkStyleSchema.optional(),
      labels: z.array(connectionLabelSchema).nullable().optional(),
    }).strict(),
  }).strict(),
  z.object({
    op: z.literal('connection.reconnect'),
    id: z.string().min(1),
    source: z.string().min(1).optional(),
    target: z.string().min(1).optional(),
    sourceAnchor: anchorSpecSchema.nullable().optional(),
    targetAnchor: anchorSpecSchema.nullable().optional(),
  }).strict(),
  z.object({
    op: z.literal('connector.create'),
    id: z.string().min(1).optional(),
    start: connectorEndpointSchema,
    end: connectorEndpointSchema,
    title: z.string().optional(),
    notes: z.string().optional(),
    category: z.string().optional(),
    preset: z.string().min(1).optional(),
    semantics: connectionSemanticsSchema.partial().strict().optional(),
    style: patchLinkStyleSchema.optional(),
    labels: z.array(connectionLabelSchema).optional(),
    geometry: geometrySchema.optional(),
    ...compositionMemberFields,
  }).strict(),
  z.strictObject({ op: z.literal('port.upsert'), ...upsertPortFields }),
  z.strictObject({ op: z.literal('port.delete'), ...deletePortFields }),
  z.strictObject({ op: z.literal('connector.editRoute'), ...editConnectorRouteFields }),
  z.object({
    op: z.literal('connector.routing'),
    ...connectorRoutingFields,
  }).strict(),
  z.object({
    op: z.literal('connector.setEndpoint'),
    id: z.string().min(1),
    handle: z.enum(['start', 'end']),
    endpoint: connectorEndpointSchema,
  }).strict(),
  z.object({
    op: z.literal('connection.reverse'),
    id: z.string().min(1),
    representationOnly: z.boolean().optional(),
  }).strict(),
  z.object({
    op: z.literal('connection.geometry'),
    id: z.string().min(1),
    geometry: geometryPatchSchema.nullable(),
  }).strict(),
  z.object({
    op: z.literal('connection.delete'),
    id: z.string().min(1),
  }).strict(),
  z.object({
    op: z.literal('hierarchy.setCollapsed'),
    id: z.string().min(1),
    collapsed: z.boolean(),
  }).strict(),
  z.object({
    op: z.literal('note.setOpen'),
    id: z.string().min(1),
    open: z.boolean(),
  }).strict(),
  z.object({
    op: z.literal('document.rename'),
    title: z.string().trim().min(1),
  }).strict(),
  z.object({
    op: z.literal('composition.group'),
    ids: z.array(z.string().min(1)).min(1),
    id: z.string().min(1).optional(),
    name: z.string().optional(),
    parentId: z.string().min(1).optional(),
  }).strict(),
  z.object({
    op: z.literal('composition.ungroup'),
    id: z.string().min(1),
  }).strict(),
  z.object({
    op: z.literal('composition.setParent'),
    ids: z.array(z.string().min(1)).min(1),
    parentId: z.string().min(1).nullable(),
  }).strict(),
  z.object({
    op: z.literal('composition.setFlags'),
    ids: z.array(z.string().min(1)).min(1),
    locked: z.boolean().optional(),
    hidden: z.boolean().optional(),
  }).strict(),
  z.object({
    op: z.literal('composition.reorder'),
    ids: z.array(z.string().min(1)).min(1),
    action: z.enum(['bring-forward', 'send-backward', 'bring-to-front', 'send-to-back']),
  }).strict(),
  z.object({
    op: z.literal('composition.align'),
    ids: z.array(z.string().min(1)).min(2),
    alignment: z.enum(['left', 'center', 'right', 'top', 'middle', 'bottom']),
  }).strict(),
  z.object({
    op: z.literal('composition.distribute'),
    ids: z.array(z.string().min(1)).min(3),
    axis: z.enum(['horizontal', 'vertical']),
  }).strict(),
  z.object({
    op: z.literal('composition.matchSize'),
    ids: z.array(z.string().min(1)).min(2),
    dimension: z.enum(['width', 'height', 'both']),
  }).strict(),
  z.object({
    op: z.literal('composition.fitContainer'),
    id: z.string().min(1),
    padding: z.number().finite().min(0).max(160).optional(),
  }).strict(),
])

export const patchV1Schema = z.object({
  format: z.literal('visual-workspace-patch'),
  version: z.literal(1),
  documentId: z.string().min(1),
  baseFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  baseMetadata: z.object({
    title: z.string().min(1).optional(),
  }).strict().optional(),
  operations: z.array(legacyV1PatchOperationSchema).min(1).max(MAX_PATCH_OPERATIONS),
}).strict()

export const patchV2Schema = z.object({
  format: z.literal('visual-workspace-patch'),
  version: z.literal(2),
  documentId: z.string().min(1),
  baseFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  baseMetadata: z.object({
    title: z.string().min(1).optional(),
  }).strict().optional(),
  operations: z.array(patchOperationSchema).min(1).max(MAX_PATCH_OPERATIONS),
}).strict()

export const patchSchema = z.discriminatedUnion('version', [patchV1Schema, patchV2Schema])

export type LegacyV1PatchOperation = z.infer<typeof legacyV1PatchOperationSchema>
export type PatchOperation = z.infer<typeof patchOperationSchema>
export type DocumentPatch = z.infer<typeof patchSchema>

function normalizeLegacyV1Operation(operation: LegacyV1PatchOperation): PatchOperation {
  if (operation.op === 'entity.create') {
    const entity = operation.entity
    if (entity.kind === 'line') {
      return {
        op: 'entity.create',
        entity: {
          id: entity.id,
          kind: 'line',
          start: { kind: 'free', point: entity.position },
          end: { kind: 'free', point: entity.end },
          ...(entity.label !== undefined ? { label: entity.label } : {}),
          style: { ...DEFAULT_LINE_STYLE, ...entity.style, routing: 'straight' },
        },
        ...(operation.parent !== undefined ? { parent: operation.parent } : {}),
        ...(operation.sibling !== undefined ? { sibling: operation.sibling } : {}),
      }
    }
    return { ...operation, entity }
  }
  if (operation.op === 'entity.update' && operation.changes.kind === 'line') {
    const { position, end, label, style } = operation.changes
    return {
      op: 'entity.update',
      id: operation.id,
      changes: {
        kind: 'line',
        ...(position !== undefined ? { start: { kind: 'free' as const, point: position } } : {}),
        ...(end !== undefined ? { end: { kind: 'free' as const, point: end } } : {}),
        ...(label !== undefined ? { label } : {}),
        ...(style !== undefined ? { style } : {}),
      },
    }
  }
  return operation as PatchOperation
}

function toCommand(operation: PatchOperation): DocumentCommand {
  switch (operation.op) {
    case 'entity.create':
      return {
        type: 'createEntity',
        entity: operation.entity,
        ...(operation.parent !== undefined ? { parent: operation.parent } : {}),
        ...(operation.sibling !== undefined ? { sibling: operation.sibling } : {}),
      }
    case 'entity.update':
      return { type: 'updateEntity', id: operation.id, changes: operation.changes }
    case 'entity.move':
      return {
        type: 'moveEntities',
        moves: [{
          id: operation.id,
          ...(operation.position !== undefined ? { position: operation.position } : {}),
          ...(operation.end !== undefined ? { end: operation.end } : {}),
          ...(operation.delta !== undefined ? { delta: operation.delta } : {}),
        }],
      }
    case 'entities.move':
      return { type: 'moveEntities', moves: operation.moves }
    case 'entity.resize':
      return {
        type: 'resizeEntity',
        id: operation.id,
        size: operation.size,
        ...(operation.position !== undefined ? { position: operation.position } : {}),
      }
    case 'entity.delete':
      return { type: 'deleteEntities', ids: [operation.id], mode: operation.mode }
    case 'entities.delete':
      return { type: 'deleteEntities', ids: operation.ids, mode: operation.mode }
    case 'entity.duplicate':
      return {
        type: 'duplicateEntities',
        ids: operation.ids,
        subtree: operation.subtree,
        ...(operation.offset !== undefined ? { offset: operation.offset } : {}),
      }
    case 'node.create':
      return {
        type: 'createNode',
        ...(operation.id !== undefined ? { id: operation.id } : {}),
        title: operation.title,
        ...(operation.position !== undefined ? { position: operation.position } : {}),
        ...(operation.parent !== undefined ? { parent: operation.parent } : {}),
        ...(operation.notes !== undefined ? { notes: operation.notes } : {}),
        ...(operation.tone !== undefined ? { tone: operation.tone } : {}),
        ...(operation.color !== undefined ? { color: operation.color } : {}),
      }
    case 'node.update':
      return { type: 'updateNode', id: operation.id, changes: operation.changes }
    case 'node.move':
      return { type: 'moveNodes', moves: [{ id: operation.id, position: operation.position }] }
    case 'nodes.move':
      return { type: 'moveNodes', moves: operation.moves }
    case 'node.delete':
      return { type: 'deleteNodes', ids: [operation.id], mode: operation.mode }
    case 'nodes.delete':
      return { type: 'deleteNodes', ids: operation.ids, mode: operation.mode }
    case 'node.reparent':
      return { type: 'reparentNode', id: operation.id, parent: operation.parent }
    case 'node.reorder':
      return { type: 'reorderChild', id: operation.id, direction: operation.direction }
    case 'connection.create':
      return {
        type: 'createConnection',
        ...(operation.id !== undefined ? { id: operation.id } : {}),
        kind: operation.kind,
        source: operation.source,
        target: operation.target,
        ...(operation.sourceAnchor !== undefined ? { sourceAnchor: operation.sourceAnchor } : {}),
        ...(operation.targetAnchor !== undefined ? { targetAnchor: operation.targetAnchor } : {}),
        ...(operation.title !== undefined ? { title: operation.title } : {}),
        ...(operation.notes !== undefined ? { notes: operation.notes } : {}),
        ...(operation.category !== undefined ? { category: operation.category } : {}),
        ...(operation.preset !== undefined ? { preset: operation.preset } : {}),
        ...(operation.semantics !== undefined ? { semantics: operation.semantics } : {}),
        ...(operation.style !== undefined ? { style: normalizePatchStyle(operation.style) } : {}),
        ...(operation.labels !== undefined ? { labels: operation.labels } : {}),
        ...(operation.geometry !== undefined ? { geometry: operation.geometry } : {}),
        ...(operation.parentId !== undefined ? { parentId: operation.parentId } : {}),
        ...(operation.locked !== undefined ? { locked: operation.locked } : {}),
        ...(operation.hidden !== undefined ? { hidden: operation.hidden } : {}),
      }
    case 'connection.update':
      return {
        type: 'updateConnection',
        id: operation.id,
        changes: {
          ...operation.changes,
          ...(operation.changes.style !== undefined ? { style: normalizePatchStyle(operation.changes.style) } : {}),
        },
      }
    case 'connection.reconnect':
      return {
        type: 'reconnectConnection',
        id: operation.id,
        ...(operation.source !== undefined ? { source: operation.source } : {}),
        ...(operation.target !== undefined ? { target: operation.target } : {}),
        ...(operation.sourceAnchor !== undefined ? { sourceAnchor: operation.sourceAnchor } : {}),
        ...(operation.targetAnchor !== undefined ? { targetAnchor: operation.targetAnchor } : {}),
      }
    case 'connector.create':
      return {
        type: 'createConnector',
        ...(operation.id !== undefined ? { id: operation.id } : {}),
        start: operation.start,
        end: operation.end,
        ...(operation.title !== undefined ? { title: operation.title } : {}),
        ...(operation.notes !== undefined ? { notes: operation.notes } : {}),
        ...(operation.category !== undefined ? { category: operation.category } : {}),
        ...(operation.preset !== undefined ? { preset: operation.preset } : {}),
        ...(operation.semantics !== undefined ? { semantics: operation.semantics } : {}),
        ...(operation.style !== undefined ? { style: normalizePatchStyle(operation.style) } : {}),
        ...(operation.labels !== undefined ? { labels: operation.labels } : {}),
        ...(operation.geometry !== undefined ? { geometry: operation.geometry } : {}),
        ...(operation.parentId !== undefined ? { parentId: operation.parentId } : {}),
        ...(operation.locked !== undefined ? { locked: operation.locked } : {}),
        ...(operation.hidden !== undefined ? { hidden: operation.hidden } : {}),
      }
    case 'port.upsert':
      return { type: 'upsertPort', entityId: operation.entityId, port: operation.port }
    case 'port.delete':
      return { type: 'deletePort', entityId: operation.entityId, portId: operation.portId, replacement: operation.replacement }
    case 'connector.editRoute':
      return { type: 'editConnectorRoute', id: operation.id, edit: operation.edit }
    case 'connector.routing': {
      const { op, ...fields } = operation
      void op
      return { type: 'setConnectorRouting', ...fields }
    }
    case 'connector.setEndpoint':
      return {
        type: 'setConnectorEndpoint',
        id: operation.id,
        handle: operation.handle,
        endpoint: operation.endpoint,
      }
    case 'connection.reverse':
      return {
        type: 'reverseConnection',
        id: operation.id,
        ...(operation.representationOnly !== undefined ? { representationOnly: operation.representationOnly } : {}),
      }
    case 'connection.geometry':
      return { type: 'setConnectionGeometry', id: operation.id, geometry: operation.geometry }
    case 'connection.delete':
      return { type: 'deleteConnections', ids: [operation.id] }
    case 'hierarchy.setCollapsed':
      return { type: 'setCollapsed', id: operation.id, collapsed: operation.collapsed }
    case 'note.setOpen':
      return { type: 'setNoteOpen', id: operation.id, open: operation.open }
    case 'document.rename':
      return { type: 'renameDocument', title: operation.title }
    case 'composition.group':
      return {
        type: 'groupEntities',
        ids: operation.ids,
        ...(operation.id !== undefined ? { id: operation.id } : {}),
        ...(operation.name !== undefined ? { name: operation.name } : {}),
        ...(operation.parentId !== undefined ? { parentId: operation.parentId } : {}),
      }
    case 'composition.ungroup':
      return { type: 'ungroupEntity', id: operation.id }
    case 'composition.setParent':
      return { type: 'setCompositionParent', ids: operation.ids, parentId: operation.parentId }
    case 'composition.setFlags':
      return {
        type: 'setCompositionFlags',
        ids: operation.ids,
        ...(operation.locked !== undefined ? { locked: operation.locked } : {}),
        ...(operation.hidden !== undefined ? { hidden: operation.hidden } : {}),
      }
    case 'composition.reorder':
      return { type: 'reorderEntities', ids: operation.ids, action: operation.action }
    case 'composition.align':
      return { type: 'alignEntities', ids: operation.ids, alignment: operation.alignment }
    case 'composition.distribute':
      return { type: 'distributeEntities', ids: operation.ids, axis: operation.axis }
    case 'composition.matchSize':
      return { type: 'matchEntitySize', ids: operation.ids, dimension: operation.dimension }
    case 'composition.fitContainer':
      return {
        type: 'fitContainer',
        id: operation.id,
        ...(operation.padding !== undefined ? { padding: operation.padding } : {}),
      }
  }
}

const utf8Encoder = new TextEncoder()

function exceedsObjectResourceLimit(
  input: unknown,
  byteLimit: number,
  depthLimit: number,
): { exceeded: boolean; reason?: string } {
  const stack: Array<{ value: unknown; depth: number; exiting?: object }> = [{ value: input, depth: 0 }]
  const activeAncestors = new Set<object>()
  let bytes = 0

  while (stack.length) {
    const item = stack.pop()!
    if (item.exiting) {
      activeAncestors.delete(item.exiting)
      continue
    }
    if (item.depth > depthLimit) {
      return { exceeded: true, reason: `Patch nesting depth exceeds maximum (${depthLimit})` }
    }
    const v = item.value
    if (v === null || v === undefined || typeof v === 'boolean') {
      bytes += 5
    } else if (typeof v === 'number') {
      bytes += 16
    } else if (typeof v === 'string') {
      bytes += 2 + utf8Encoder.encode(v).byteLength
    } else if (typeof v === 'object') {
      if (activeAncestors.has(v)) {
        return { exceeded: true, reason: 'Patch payload contains cyclic object references' }
      }
      activeAncestors.add(v)
      stack.push({ value: undefined, depth: item.depth, exiting: v })
      if (Array.isArray(v)) {
        bytes += 2 + v.length
        for (let i = v.length - 1; i >= 0; i--) {
          stack.push({ value: v[i], depth: item.depth + 1 })
        }
      } else {
        const obj = v as Record<string, unknown>
        const keys = Object.keys(obj)
        bytes += 2 + keys.length * 2
        for (let i = keys.length - 1; i >= 0; i--) {
          const key = keys[i]
          bytes += 2 + utf8Encoder.encode(key).byteLength
          stack.push({ value: obj[key], depth: item.depth + 1 })
        }
      }
    } else {
      return { exceeded: true, reason: 'Patch payload contains non-JSON values' }
    }
    if (bytes > byteLimit) {
      return { exceeded: true, reason: `Patch object (${bytes} estimated JSON bytes) exceeds maximum allowed size (${byteLimit} bytes)` }
    }
  }
  return { exceeded: false }
}

export function compilePatch(
  rawInput: string | unknown,
  activeDocumentId: string,
): { ok: true; patch: DocumentPatch; commands: DocumentCommand[] } | { ok: false; issues: CommandIssue[] } {
  let parsedJson: unknown = rawInput
  if (typeof rawInput === 'string') {
    const byteLength = utf8Encoder.encode(rawInput).byteLength
    if (byteLength > MAX_PATCH_BYTES) {
      return {
        ok: false,
        issues: [{
          code: 'too_large',
          path: 'root',
          message: `Patch payload (${byteLength} bytes) exceeds maximum allowed size (${MAX_PATCH_BYTES} bytes)`,
        }],
      }
    }
    try {
      parsedJson = JSON.parse(rawInput)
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
  } else {
    const limitCheck = exceedsObjectResourceLimit(rawInput, MAX_PATCH_BYTES, MAX_PATCH_NESTING_DEPTH)
    if (limitCheck.exceeded) {
      return {
        ok: false,
        issues: [{
          code: 'too_large',
          path: 'root',
          message: limitCheck.reason ?? `Patch object exceeds maximum allowed size (${MAX_PATCH_BYTES} bytes)`,
        }],
      }
    }
  }

  if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
    return {
      ok: false,
      issues: [{ code: 'schema_error', path: 'root', message: 'Patch payload must be an object' }],
    }
  }
  const raw = parsedJson as Record<string, unknown>
  if (raw.format !== 'visual-workspace-patch') {
    return {
      ok: false,
      issues: [{ code: 'schema_error', path: 'format', message: 'Expected format "visual-workspace-patch"' }],
    }
  }
  if (raw.version !== 1 && raw.version !== 2) {
    return {
      ok: false,
      issues: [{ code: 'unsupported_version', path: 'version', message: `Unsupported patch version: ${String(raw.version)}` }],
    }
  }
  if (Array.isArray(raw.operations)) {
    if (raw.operations.length > MAX_PATCH_OPERATIONS) {
      return {
        ok: false,
        issues: [{
          code: 'too_large',
          path: 'operations',
          message: `Patch operation count (${raw.operations.length}) exceeds maximum allowed (${MAX_PATCH_OPERATIONS})`,
        }],
      }
    }
    for (let i = 0; i < raw.operations.length; i++) {
      const op = raw.operations[i] as Record<string, unknown> | null
      if (op && typeof op === 'object') {
        if (Array.isArray(op.moves) && op.moves.length > MAX_PATCH_OPERATIONS) {
          return {
            ok: false,
            issues: [{
              code: 'too_large',
              path: `operations[${i}].moves`,
              operationIndex: i,
              message: `Batch move count (${op.moves.length}) exceeds maximum allowed (${MAX_PATCH_OPERATIONS})`,
            }],
          }
        }
        if (Array.isArray(op.ids) && op.ids.length > MAX_PATCH_OPERATIONS) {
          return {
            ok: false,
            issues: [{
              code: 'too_large',
              path: `operations[${i}].ids`,
              operationIndex: i,
              message: `Batch ID count (${op.ids.length}) exceeds maximum allowed (${MAX_PATCH_OPERATIONS})`,
            }],
          }
        }
      }
    }
  }

  const parsed = patchSchema.safeParse(parsedJson)
  if (!parsed.success) {
    return { ok: false, issues: mapZodIssues(parsed.error.issues) }
  }
  const patch = parsed.data

  if (patch.documentId !== activeDocumentId) {
    return {
      ok: false,
      issues: [{
        code: 'revision_conflict',
        path: 'documentId',
        entityId: patch.documentId,
        message: `Patch targets document "${patch.documentId}", but active document is "${activeDocumentId}"`,
      }],
    }
  }

  if (patch.operations.some(op => op.op === 'document.rename') && patch.baseMetadata?.title === undefined) {
    return {
      ok: false,
      issues: [{
        code: 'invalid_precondition',
        path: 'baseMetadata.title',
        message: 'document.rename operations require baseMetadata.title to detect concurrent title changes',
      }],
    }
  }

  const normalizedOps: PatchOperation[] = patch.version === 1
    ? patch.operations.map(normalizeLegacyV1Operation)
    : patch.operations
  return {
    ok: true,
    patch,
    commands: normalizedOps.map(toCommand),
  }
}

function boardToLegacyV3IfLossless(board: Board): LegacyBoardV3 | null {
  for (const entity of board.entities) {
    if (entity.parentId !== undefined || entity.locked !== undefined || entity.hidden !== undefined) return null
    if (entity.kind === 'group' || entity.kind === 'semantic') return null
    if (entity.kind === 'container' && (entity.padding !== undefined || entity.layout !== undefined)) return null
    if (entity.kind === 'line') {
      if (
        entity.start.kind !== 'free' ||
        entity.end.kind !== 'free' ||
        entity.style.routing !== 'straight' ||
        entity.notes !== undefined ||
        entity.category !== undefined ||
        entity.semantics !== undefined ||
        entity.labels !== undefined ||
        entity.geometry !== undefined
      ) {
        return null
      }
    }
  }
  for (const edge of board.connections) {
    if (
      edge.parentId !== undefined ||
      edge.locked !== undefined ||
      edge.hidden !== undefined ||
      edge.sourceAnchor !== undefined ||
      edge.targetAnchor !== undefined ||
      edge.style.width > 5
    ) {
      return null
    }
  }
  const candidate = {
    version: 3,
    entities: board.entities.flatMap((entity): LegacyBoardV3['entities'] => {
      if (entity.kind === 'group' || entity.kind === 'semantic') return []
      if (entity.kind !== 'line') return [entity]
      const { routing: _r, ...styleRest } = entity.style
      void _r
      return [{
        id: entity.id,
        kind: 'line' as const,
        position: (entity.start as { kind: 'free'; point: { x: number; y: number } }).point,
        end: (entity.end as { kind: 'free'; point: { x: number; y: number } }).point,
        ...(entity.label !== undefined ? { label: entity.label } : {}),
        style: styleRest,
      }]
    }),
    connections: board.connections.map(({ sourceAnchor: _sa, targetAnchor: _ta, parentId: _p, locked: _l, hidden: _h, ...edge }) => {
      void _sa; void _ta; void _p; void _l; void _h
      return edge
    }),
    collapsed: board.collapsed,
    openNotes: board.openNotes,
  }
  const parsed = legacyV3DocumentSchema.safeParse(candidate)
  return parsed.success ? parsed.data : null
}

async function patchTransactionRequest(
  rawInput: unknown,
  snapshot: DocumentState,
): Promise<{ ok: true; request: TransactionRequest } | { ok: false; issues: CommandIssue[] }> {
  const compiled = compilePatch(rawInput, snapshot.metadata.id)
  if (!compiled.ok) return compiled

  let verifiedBaseFingerprint = compiled.patch.baseFingerprint
  const warnings: string[] = []
  if (compiled.patch.version === 1) {
    const v4Fingerprint = await computeBoardFingerprint(snapshot.board)
    if (verifiedBaseFingerprint !== v4Fingerprint) {
      const losslessV3 = boardToLegacyV3IfLossless(snapshot.board)
      if (losslessV3) {
        const v3Fingerprint = await computeBoardFingerprint(losslessV3 as unknown as Board)
        if (verifiedBaseFingerprint === v3Fingerprint) {
          verifiedBaseFingerprint = v4Fingerprint
          warnings.push('Legacy v1 patch base fingerprint matched migrated Board v3 representation.')
        }
      }
    }
  }

  return {
    ok: true,
    request: {
      actor: 'patch',
      commands: compiled.commands,
      baseFingerprint: verifiedBaseFingerprint,
      baseMetadataTitle: compiled.patch.baseMetadata?.title,
      ...(warnings.length ? { warnings } : {}),
    },
  }
}

export async function preparePatchTransaction(
  rawInput: unknown,
  snapshot: DocumentSnapshot & { editorRevision: string },
  context: CommandExecutionContext = { ...defaultCommandContext, actor: 'patch' },
): Promise<PrepareTransactionResult> {
  const compiled = await patchTransactionRequest(rawInput, snapshot)
  return compiled.ok ? prepareTransaction(snapshot, compiled.request, context) : compiled
}

export async function evaluatePatchTransaction(
  rawInput: unknown,
  snapshot: DocumentState,
  context: CommandExecutionContext,
) {
  const compiled = await patchTransactionRequest(rawInput, snapshot)
  return compiled.ok ? evaluateTransaction(snapshot, compiled.request, context) : compiled
}
