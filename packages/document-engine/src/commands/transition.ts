import { compositionDescendants, indexComposition } from '../domain/composition.ts'
import type {
  Board,
  ConnectionSemantics,
  DocumentState,
  Geometry,
  LineEntity,
  Link,
  Point,
  VisualEntity,
} from '../domain/domain.ts'
import { isResizableEntity, supportsCustomPorts } from '../domain/entities.ts'
import { canonicalDeepEqual } from '../transactions/evaluation.ts'
import { connectorRoutingModes, type ConnectorRoutingMode, type DocumentCommand, type EntityPatch } from './command-types.ts'

const modernRoutings = new Set<string>(connectorRoutingModes)
const isModernRouting = (routing: Link['style']['routing']): routing is ConnectorRoutingMode => modernRoutings.has(routing)

function samePoint(a?: Point, b?: Point): boolean {
  return a === b || (!!a && !!b && a.x === b.x && a.y === b.y)
}

function nullable<T>(fromVal: T | undefined, toVal: T | undefined): T | null | undefined {
  return canonicalDeepEqual(fromVal, toVal) ? undefined : (toVal ?? null)
}

function topologicalCreateOrder(entities: VisualEntity[]): VisualEntity[] {
  const byId = new Map(entities.map(entity => [entity.id, entity]))
  const depth = new Map<string, number>()
  const visiting = new Set<string>()

  const getDepth = (id: string): number => {
    const cached = depth.get(id)
    if (cached !== undefined) return cached
    if (visiting.has(id)) return 0
    visiting.add(id)
    const entity = byId.get(id)
    const parentDepth = entity?.parentId && byId.has(entity.parentId) ? getDepth(entity.parentId) + 1 : 0
    visiting.delete(id)
    depth.set(id, parentDepth)
    return parentDepth
  }

  return [...entities].sort((a, b) => {
    const aLine = a.kind === 'line' ? 1 : 0
    const bLine = b.kind === 'line' ? 1 : 0
    if (aLine !== bLine) return aLine - bLine
    return getDepth(a.id) - getDepth(b.id)
  })
}

function buildSemanticsPatch(fromSem: ConnectionSemantics | undefined, toSem: ConnectionSemantics) {
  return {
    type: toSem.type ?? null,
    direction: toSem.direction,
    description: toSem.description ?? null,
    cardinality: toSem.cardinality ?? null,
    databaseKind: toSem.databaseKind ?? null,
  }
}

function buildGeometryPatch(fromGeo: Geometry | undefined, toGeo: Geometry | undefined, routing: Link['style']['routing']) {
  const manual = routing === 'manual-orthogonal' || routing === 'polyline'
  return {
    control: toGeo?.control ?? null,
    waypoints: toGeo?.waypoints ?? null,
    route: manual ? (toGeo?.route ?? null) : null,
    label: toGeo?.label ?? null,
    note: toGeo?.note ?? null,
  }
}

function diffEntityChanges(fromE: VisualEntity, toE: VisualEntity): EntityPatch | null {
  if (fromE.kind !== toE.kind) return null
  switch (toE.kind) {
    case 'mindmap': {
      const prev = fromE as Extract<VisualEntity, { kind: 'mindmap' }>
      const changes: Extract<EntityPatch, { kind: 'mindmap' }> = { kind: 'mindmap' }
      if (prev.title !== toE.title) changes.title = toE.title
      if (prev.tone !== toE.tone) changes.tone = toE.tone
      const body = nullable(prev.body, toE.body)
      if (body !== undefined) changes.body = body
      const category = nullable(prev.category, toE.category)
      if (category !== undefined) changes.category = category
      const notes = nullable(prev.notes, toE.notes)
      if (notes !== undefined) changes.notes = notes
      const color = nullable(prev.color, toE.color)
      if (color !== undefined) changes.color = color
      if (prev.size !== undefined && toE.size === undefined) changes.size = null
      const sizing = nullable(prev.sizing, toE.sizing)
      if (sizing !== undefined) changes.sizing = sizing
      const presentation = nullable(prev.presentation, toE.presentation)
      if (presentation !== undefined) changes.presentation = presentation
      const textStyle = nullable(prev.textStyle, toE.textStyle)
      if (textStyle !== undefined) changes.textStyle = textStyle
      return Object.keys(changes).length > 1 ? changes : null
    }
    case 'shape': {
      const prev = fromE as Extract<VisualEntity, { kind: 'shape' }>
      const changes: Extract<EntityPatch, { kind: 'shape' }> = { kind: 'shape' }
      if (prev.shape !== toE.shape) changes.shape = toE.shape
      const text = nullable(prev.text, toE.text)
      if (text !== undefined) changes.text = text
      const body = nullable(prev.body, toE.body)
      if (body !== undefined) changes.body = body
      const category = nullable(prev.category, toE.category)
      if (category !== undefined) changes.category = category
      const notes = nullable(prev.notes, toE.notes)
      if (notes !== undefined) changes.notes = notes
      const sizing = nullable(prev.sizing, toE.sizing)
      if (sizing !== undefined) changes.sizing = sizing
      const presentation = nullable(prev.presentation, toE.presentation)
      if (presentation !== undefined) changes.presentation = presentation
      if (!canonicalDeepEqual(prev.style, toE.style)) changes.style = toE.style
      return Object.keys(changes).length > 1 ? changes : null
    }
    case 'text': {
      const prev = fromE as Extract<VisualEntity, { kind: 'text' }>
      const changes: Extract<EntityPatch, { kind: 'text' }> = { kind: 'text' }
      if (prev.content !== toE.content) changes.content = toE.content
      const contentFormat = nullable(prev.contentFormat, toE.contentFormat)
      if (contentFormat !== undefined) changes.contentFormat = contentFormat
      const sizing = nullable(prev.sizing, toE.sizing)
      if (sizing !== undefined) changes.sizing = sizing
      const presentation = nullable(prev.presentation, toE.presentation)
      if (presentation !== undefined) changes.presentation = presentation
      if (!canonicalDeepEqual(prev.style, toE.style)) changes.style = toE.style
      return Object.keys(changes).length > 1 ? changes : null
    }
    case 'sticky': {
      const prev = fromE as Extract<VisualEntity, { kind: 'sticky' }>
      const changes: Extract<EntityPatch, { kind: 'sticky' }> = { kind: 'sticky' }
      if (prev.content !== toE.content) changes.content = toE.content
      const body = nullable(prev.body, toE.body)
      if (body !== undefined) changes.body = body
      const category = nullable(prev.category, toE.category)
      if (category !== undefined) changes.category = category
      const contentFormat = nullable(prev.contentFormat, toE.contentFormat)
      if (contentFormat !== undefined) changes.contentFormat = contentFormat
      const notes = nullable(prev.notes, toE.notes)
      if (notes !== undefined) changes.notes = notes
      const sizing = nullable(prev.sizing, toE.sizing)
      if (sizing !== undefined) changes.sizing = sizing
      const presentation = nullable(prev.presentation, toE.presentation)
      if (presentation !== undefined) changes.presentation = presentation
      if (!canonicalDeepEqual(prev.style, toE.style)) changes.style = toE.style
      return Object.keys(changes).length > 1 ? changes : null
    }
    case 'line': {
      const prev = fromE as LineEntity
      const changes: Extract<EntityPatch, { kind: 'line' }> = { kind: 'line' }
      const label = nullable(prev.label, toE.label)
      if (label !== undefined) changes.label = label
      const notes = nullable(prev.notes, toE.notes)
      if (notes !== undefined) changes.notes = notes
      const category = nullable(prev.category, toE.category)
      if (category !== undefined) changes.category = category
      if (!canonicalDeepEqual(prev.semantics, toE.semantics)) {
        changes.semantics = toE.semantics ? buildSemanticsPatch(prev.semantics, toE.semantics) : null
      }
      if (!canonicalDeepEqual(prev.style, toE.style)) changes.style = toE.style
      const labels = nullable(prev.labels, toE.labels)
      if (labels !== undefined) changes.labels = labels
      return Object.keys(changes).length > 1 ? changes : null
    }
    case 'icon': {
      const prev = fromE as Extract<VisualEntity, { kind: 'icon' }>
      const changes: Extract<EntityPatch, { kind: 'icon' }> = { kind: 'icon' }
      if (prev.icon !== toE.icon) changes.icon = toE.icon
      if (prev.color !== toE.color) changes.color = toE.color
      const label = nullable(prev.label, toE.label)
      if (label !== undefined) changes.label = label
      const notes = nullable(prev.notes, toE.notes)
      if (notes !== undefined) changes.notes = notes
      return Object.keys(changes).length > 1 ? changes : null
    }
    case 'container': {
      const prev = fromE as Extract<VisualEntity, { kind: 'container' }>
      const changes: Extract<EntityPatch, { kind: 'container' }> = { kind: 'container' }
      if (prev.title !== toE.title) changes.title = toE.title
      const body = nullable(prev.body, toE.body)
      if (body !== undefined) changes.body = body
      const category = nullable(prev.category, toE.category)
      if (category !== undefined) changes.category = category
      const presentation = nullable(prev.presentation, toE.presentation)
      if (presentation !== undefined) changes.presentation = presentation
      const notes = nullable(prev.notes, toE.notes)
      if (notes !== undefined) changes.notes = notes
      const padding = nullable(prev.padding, toE.padding)
      if (padding !== undefined) changes.padding = padding
      const layout = nullable(prev.layout, toE.layout)
      if (layout !== undefined) changes.layout = layout
      if (!canonicalDeepEqual(prev.style, toE.style)) changes.style = toE.style
      return Object.keys(changes).length > 1 ? changes : null
    }
    case 'group': {
      const prev = fromE as Extract<VisualEntity, { kind: 'group' }>
      const changes: Extract<EntityPatch, { kind: 'group' }> = { kind: 'group' }
      const name = nullable(prev.name, toE.name)
      if (name !== undefined) changes.name = name
      const notes = nullable(prev.notes, toE.notes)
      if (notes !== undefined) changes.notes = notes
      return Object.keys(changes).length > 1 ? changes : null
    }
    case 'semantic': {
      const prev = fromE as Extract<VisualEntity, { kind: 'semantic' }>
      const changes: Extract<EntityPatch, { kind: 'semantic' }> = { kind: 'semantic' }
      if (!canonicalDeepEqual(prev.data, toE.data)) {
        const data: Record<string, unknown> = {}
        const unset: string[] = []
        for (const key of Object.keys(prev.data)) {
          if (!(key in toE.data)) unset.push(key)
        }
        for (const [key, value] of Object.entries(toE.data)) {
          if (!canonicalDeepEqual(prev.data[key], value)) data[key] = value
        }
        if (Object.keys(data).length) changes.data = data
        if (unset.length) changes.unset = unset
      }
      if (toE.presentation !== undefined && prev.presentation !== toE.presentation) {
        changes.presentation = toE.presentation
      }
      if (toE.sizing !== undefined && !canonicalDeepEqual(prev.sizing, toE.sizing)) {
        changes.sizing = toE.sizing
      }
      const color = nullable(prev.color, toE.color)
      if (color !== undefined) changes.color = color
      return Object.keys(changes).length > 1 ? changes : null
    }
    case 'freehand':
      return null
  }
}

function hasUniformSubtreeDelta(
  rootId: string,
  delta: Point,
  fromBoard: Board,
  toEntityMap: Map<string, VisualEntity>,
  fromEntityMap: Map<string, VisualEntity>,
): boolean {
  const fromComp = indexComposition(fromBoard)
  for (const descId of compositionDescendants(fromComp, rootId)) {
    const fromDesc = fromEntityMap.get(descId)
    const toDesc = toEntityMap.get(descId)
    if (!fromDesc || !toDesc || fromDesc.kind !== toDesc.kind) return false
    if (fromDesc.kind === 'line' && toDesc.kind === 'line') {
      if (fromDesc.start.kind === 'free' && toDesc.start.kind === 'free') {
        if (toDesc.start.point.x !== fromDesc.start.point.x + delta.x ||
            toDesc.start.point.y !== fromDesc.start.point.y + delta.y) return false
      }
      if (fromDesc.end.kind === 'free' && toDesc.end.kind === 'free') {
        if (toDesc.end.point.x !== fromDesc.end.point.x + delta.x ||
            toDesc.end.point.y !== fromDesc.end.point.y + delta.y) return false
      }
    } else if (fromDesc.kind !== 'line' && toDesc.kind !== 'line') {
      if (toDesc.position.x !== fromDesc.position.x + delta.x ||
          toDesc.position.y !== fromDesc.position.y + delta.y) return false
    }
  }
  return true
}

function diffOrderingCommands(currentIds: string[], targetIds: string[]): DocumentCommand[] {
  if (currentIds.length !== targetIds.length || currentIds.length <= 1) return []
  const working = [...currentIds]
  const commands: DocumentCommand[] = []
  for (let i = 0; i < targetIds.length; i++) {
    if (working[i] === targetIds[i]) continue
    for (let j = i; j < targetIds.length; j++) {
      commands.push({ type: 'reorderEntities', ids: [targetIds[j]], action: 'bring-to-front' })
    }
    break
  }
  return commands
}

/** Compute an ordered batch of DocumentCommands that transforms `from` into `to`. */
export function buildTransitionCommands(from: DocumentState, to: DocumentState): DocumentCommand[] {
  const commands: DocumentCommand[] = []
  const fromBoard = from.board
  const toBoard = to.board
  const fromEntityMap = new Map(fromBoard.entities.map(entity => [entity.id, entity]))
  const toEntityMap = new Map(toBoard.entities.map(entity => [entity.id, entity]))
  const fromConnMap = new Map(fromBoard.connections.map(edge => [edge.id, edge]))
  const toConnMap = new Map(toBoard.connections.map(edge => [edge.id, edge]))

  if (from.metadata.title !== to.metadata.title) {
    commands.push({ type: 'renameDocument', title: to.metadata.title })
  }

  // 1. Unlock anything in `from` that is locked and will be deleted or modified.
  const unlockIds: string[] = []
  for (const conn of fromBoard.connections) {
    const next = toConnMap.get(conn.id)
    if (conn.locked && (!next || !canonicalDeepEqual(conn, next))) unlockIds.push(conn.id)
  }
  for (const entity of fromBoard.entities) {
    const next = toEntityMap.get(entity.id)
    if (entity.locked && (!next || !canonicalDeepEqual(entity, next))) unlockIds.push(entity.id)
  }
  if (unlockIds.length) {
    commands.push({ type: 'setCompositionFlags', ids: unlockIds, locked: false })
  }

  // 2. Delete connections removed in `to`.
  const deletedConnIds = fromBoard.connections.filter(conn => !toConnMap.has(conn.id)).map(conn => conn.id)
  if (deletedConnIds.length) {
    commands.push({ type: 'deleteConnections', ids: deletedConnIds })
  }

  // 3. Delete entities removed in `to`.
  const deletedEntityIds = fromBoard.entities.filter(entity => !toEntityMap.has(entity.id)).map(entity => entity.id)
  if (deletedEntityIds.length) {
    commands.push({ type: 'deleteEntities', ids: deletedEntityIds, mode: 'keep-children' })
  }

  // 4. Create entities added in `to` (non-lines + parents first).
  const lockAfterIds: string[] = []
  const addedEntities = topologicalCreateOrder(toBoard.entities.filter(entity => !fromEntityMap.has(entity.id)))
  for (const entity of addedEntities) {
    if (entity.locked) {
      const unlocked = { ...entity }
      delete unlocked.locked
      lockAfterIds.push(entity.id)
      commands.push({ type: 'createEntity', entity: unlocked })
    } else {
      commands.push({ type: 'createEntity', entity })
    }
  }

  // 5. Update modified entities present in both `from` and `to`.
  const commonEntities = toBoard.entities.filter(entity => fromEntityMap.has(entity.id))
  const deletePortCommands: DocumentCommand[] = []

  // Upsert custom ports before reattaching line/connection endpoints to them.
  for (const toE of commonEntities) {
    const fromE = fromEntityMap.get(toE.id)!
    if (fromE.kind !== toE.kind || !supportsCustomPorts(fromE) || !supportsCustomPorts(toE)) continue
    const fromPorts = fromE.ports ?? []
    const toPorts = toE.ports ?? []
    const toPortIds = new Set(toPorts.map(port => port.id))
    for (const port of fromPorts) {
      if (!toPortIds.has(port.id)) {
        deletePortCommands.push({ type: 'deletePort', entityId: toE.id, portId: port.id, replacement: { mode: 'auto' } })
      }
    }
    const fromPortMap = new Map(fromPorts.map(port => [port.id, port]))
    for (const port of toPorts) {
      if (!canonicalDeepEqual(fromPortMap.get(port.id), port)) {
        commands.push({ type: 'upsertPort', entityId: toE.id, port })
      }
    }
  }

  for (const toE of commonEntities) {
    const fromE = fromEntityMap.get(toE.id)!
    if ((fromE.parentId ?? null) !== (toE.parentId ?? null)) {
      commands.push({ type: 'setCompositionParent', ids: [toE.id], parentId: toE.parentId ?? null })
    }
  }

  const coveredByContainerMove = new Set<string>()
  const batchMoves: Array<{ id: string; position?: Point; end?: Point }> = []
  const resizeCommands: DocumentCommand[] = []

  for (const toE of commonEntities) {
    const fromE = fromEntityMap.get(toE.id)!
    if (fromE.kind !== toE.kind) continue
    if (toE.kind === 'line' && fromE.kind === 'line') {
      if (!canonicalDeepEqual(fromE.start, toE.start)) {
        commands.push({ type: 'setConnectorEndpoint', id: toE.id, handle: 'start', endpoint: toE.start })
      }
      if (!canonicalDeepEqual(fromE.end, toE.end)) {
        commands.push({ type: 'setConnectorEndpoint', id: toE.id, handle: 'end', endpoint: toE.end })
      }
      continue
    }
    if (toE.kind === 'group' || fromE.kind === 'group') continue
    if (toE.kind === 'freehand' && fromE.kind === 'freehand') {
      if (!samePoint(fromE.position, toE.position)) {
        batchMoves.push({ id: toE.id, position: toE.position })
      }
      continue
    }
    if (toE.kind === 'line' || fromE.kind === 'line') continue

    const sizeChanged = !canonicalDeepEqual(
      'size' in fromE ? fromE.size : undefined,
      'size' in toE ? toE.size : undefined,
    )
    const posChanged = !samePoint(fromE.position, toE.position)
    const sizingMode = 'sizing' in toE ? toE.sizing?.mode : undefined
    const prevSizingMode = 'sizing' in fromE ? fromE.sizing?.mode : undefined

    if (toE.kind === 'container' && fromE.kind === 'container') {
      if (posChanged && !sizeChanged) {
        const delta = { x: toE.position.x - fromE.position.x, y: toE.position.y - fromE.position.y }
        if (hasUniformSubtreeDelta(toE.id, delta, fromBoard, toEntityMap, fromEntityMap)) {
          batchMoves.push({ id: toE.id, position: toE.position })
          const fromComp = indexComposition(fromBoard)
          for (const descId of compositionDescendants(fromComp, toE.id)) {
            coveredByContainerMove.add(descId)
          }
          continue
        }
      }
      if (sizeChanged || posChanged) {
        resizeCommands.push({
          type: 'resizeEntity',
          id: toE.id,
          position: toE.position,
          size: toE.size,
        })
      }
      continue
    }

    if (sizeChanged || (posChanged && isResizableEntity(toE) && sizingMode !== prevSizingMode)) {
      if ('size' in toE && toE.size && isResizableEntity(toE)) {
        resizeCommands.push({
          type: 'resizeEntity',
          id: toE.id,
          position: toE.position,
          size: toE.size,
          ...(sizingMode ? { sizingMode } : {}),
        })
      } else if (posChanged) {
        batchMoves.push({ id: toE.id, position: toE.position })
      }
    } else if (posChanged && !coveredByContainerMove.has(toE.id)) {
      batchMoves.push({ id: toE.id, position: toE.position })
    }
  }

  for (const cmd of resizeCommands) commands.push(cmd)
  if (batchMoves.length) {
    commands.push({ type: 'moveEntities', moves: batchMoves })
  }

  for (const toE of commonEntities) {
    const fromE = fromEntityMap.get(toE.id)!
    if (fromE.kind !== toE.kind) continue

    if (toE.kind === 'line' && fromE.kind === 'line') {
      const routingChanged = fromE.style.routing !== toE.style.routing
      const routeChanged = !canonicalDeepEqual(fromE.geometry?.route, toE.geometry?.route)
      const manual = toE.style.routing === 'manual-orthogonal' || toE.style.routing === 'polyline'
      if ((routingChanged || routeChanged) && isModernRouting(toE.style.routing)) {
        commands.push({
          type: 'setConnectorRouting',
          id: toE.id,
          routing: toE.style.routing,
          ...(manual && toE.geometry?.route ? { route: toE.geometry.route } : {}),
        })
      }
      if (!canonicalDeepEqual(fromE.geometry, toE.geometry)) {
        commands.push({
          type: 'setConnectionGeometry',
          id: toE.id,
          geometry: toE.geometry ? buildGeometryPatch(fromE.geometry, toE.geometry, toE.style.routing) : null,
        })
      }
    }

    const patch = diffEntityChanges(fromE, toE)
    if (patch) {
      commands.push({ type: 'updateEntity', id: toE.id, changes: patch })
    }

    if (Boolean(fromE.hidden) !== Boolean(toE.hidden)) {
      commands.push({ type: 'setCompositionFlags', ids: [toE.id], hidden: Boolean(toE.hidden) })
    }
    if (toE.locked) {
      lockAfterIds.push(toE.id)
    }
  }

  // 6. Create connections added in `to`.
  for (const conn of toBoard.connections) {
    if (fromConnMap.has(conn.id)) continue
    commands.push({
      type: 'createConnection',
      id: conn.id,
      kind: conn.kind,
      source: conn.source,
      target: conn.target,
      ...(conn.sourceAnchor !== undefined ? { sourceAnchor: conn.sourceAnchor } : {}),
      ...(conn.targetAnchor !== undefined ? { targetAnchor: conn.targetAnchor } : {}),
      title: conn.title,
      notes: conn.notes,
      category: conn.category,
      semantics: conn.semantics,
      style: conn.style,
      ...(conn.labels?.length ? { labels: conn.labels } : {}),
      ...(conn.geometry !== undefined ? { geometry: conn.geometry } : {}),
      ...(conn.parentId !== undefined ? { parentId: conn.parentId } : {}),
      ...(conn.hidden !== undefined ? { hidden: conn.hidden } : {}),
    })
    if (conn.locked) lockAfterIds.push(conn.id)
  }

  // 7. Update modified connections present in both `from` and `to`.
  for (const toC of toBoard.connections) {
    const fromC = fromConnMap.get(toC.id)
    if (!fromC || canonicalDeepEqual(fromC, toC)) continue

    if (
      fromC.source !== toC.source ||
      fromC.target !== toC.target ||
      !canonicalDeepEqual(fromC.sourceAnchor, toC.sourceAnchor) ||
      !canonicalDeepEqual(fromC.targetAnchor, toC.targetAnchor)
    ) {
      commands.push({
        type: 'reconnectConnection',
        id: toC.id,
        source: toC.source,
        target: toC.target,
        sourceAnchor: toC.sourceAnchor ?? null,
        targetAnchor: toC.targetAnchor ?? null,
      })
    }

    const routingChanged = fromC.style.routing !== toC.style.routing
    const routeChanged = !canonicalDeepEqual(fromC.geometry?.route, toC.geometry?.route)
    const manual = toC.style.routing === 'manual-orthogonal' || toC.style.routing === 'polyline'
    if ((routingChanged || routeChanged) && isModernRouting(toC.style.routing)) {
      commands.push({
        type: 'setConnectorRouting',
        id: toC.id,
        routing: toC.style.routing,
        ...(manual && toC.geometry?.route ? { route: toC.geometry.route } : {}),
      })
    }

    if (!canonicalDeepEqual(fromC.geometry, toC.geometry)) {
      commands.push({
        type: 'setConnectionGeometry',
        id: toC.id,
        geometry: toC.geometry ? buildGeometryPatch(fromC.geometry, toC.geometry, toC.style.routing) : null,
      })
    }

    if (
      fromC.title !== toC.title ||
      fromC.notes !== toC.notes ||
      fromC.category !== toC.category ||
      !canonicalDeepEqual(fromC.semantics, toC.semantics) ||
      !canonicalDeepEqual(fromC.style, toC.style) ||
      !canonicalDeepEqual(fromC.labels, toC.labels)
    ) {
      commands.push({
        type: 'updateConnection',
        id: toC.id,
        changes: {
          ...(fromC.title !== toC.title ? { title: toC.title } : {}),
          ...(fromC.notes !== toC.notes ? { notes: toC.notes } : {}),
          ...(fromC.category !== toC.category ? { category: toC.category } : {}),
          ...(!canonicalDeepEqual(fromC.semantics, toC.semantics)
            ? { semantics: buildSemanticsPatch(fromC.semantics, toC.semantics) }
            : {}),
          ...(!canonicalDeepEqual(fromC.style, toC.style) ? { style: toC.style } : {}),
          ...(!canonicalDeepEqual(fromC.labels, toC.labels) ? { labels: toC.labels ?? null } : {}),
        },
      })
    }

    if ((fromC.parentId ?? null) !== (toC.parentId ?? null)) {
      commands.push({ type: 'setCompositionParent', ids: [toC.id], parentId: toC.parentId ?? null })
    }
    if (Boolean(fromC.hidden) !== Boolean(toC.hidden)) {
      commands.push({ type: 'setCompositionFlags', ids: [toC.id], hidden: Boolean(toC.hidden) })
    }
    if (toC.locked) lockAfterIds.push(toC.id)
  }

  // Delete removed ports after endpoints have been reattached away from them.
  for (const cmd of deletePortCommands) {
    commands.push(cmd)
  }

  // 8. Restore within-band z-order if entity permutation changed (excluding connectors in the SVG edge band).
  const survivingFrom = fromBoard.entities.filter(entity => toEntityMap.has(entity.id))
  const postCreateEntities = [...survivingFrom, ...addedEntities]
  const bandOf = (entity: VisualEntity) =>
    entity.kind === 'container' || entity.kind === 'group' ? 'back' : entity.kind === 'line' ? 'edge' : 'front'
  for (const band of ['back', 'front'] as const) {
    for (const cmd of diffOrderingCommands(
      postCreateEntities.filter(entity => bandOf(entity) === band).map(entity => entity.id),
      toBoard.entities.filter(entity => bandOf(entity) === band).map(entity => entity.id),
    )) {
      commands.push(cmd)
    }
  }

  // 9. Re-apply locked flags last.
  if (lockAfterIds.length) {
    commands.push({ type: 'setCompositionFlags', ids: [...new Set(lockAfterIds)], locked: true })
  }

  // 10. Collapsed & openNotes diffs.
  const fromCollapsed = new Set(fromBoard.collapsed)
  const toCollapsed = new Set(toBoard.collapsed)
  for (const id of fromBoard.collapsed) {
    if (!toCollapsed.has(id) && toEntityMap.has(id)) commands.push({ type: 'setCollapsed', id, collapsed: false })
  }
  for (const id of toBoard.collapsed) {
    if (!fromCollapsed.has(id) && toEntityMap.has(id)) commands.push({ type: 'setCollapsed', id, collapsed: true })
  }

  const fromOpenNotes = new Set(fromBoard.openNotes)
  const toOpenNotes = new Set(toBoard.openNotes)
  for (const id of fromBoard.openNotes) {
    if (!toOpenNotes.has(id) && (toEntityMap.has(id) || toConnMap.has(id))) {
      commands.push({ type: 'setNoteOpen', id, open: false })
    }
  }
  for (const id of toBoard.openNotes) {
    if (!fromOpenNotes.has(id) && (toEntityMap.has(id) || toConnMap.has(id))) {
      commands.push({ type: 'setNoteOpen', id, open: true })
    }
  }

  return commands
}
