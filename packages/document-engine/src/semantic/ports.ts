import { supportsCustomPorts, type AnchorSpec, type VisualEntity } from '../domain/entities.ts'
import type { Board, ValidationIssue } from '../domain/domain.ts'

export const TABLE_HEADER_HEIGHT = 56
export const TABLE_ROW_HEIGHT = 28

export function columnPortIds(data: Record<string, unknown>) {
  return (data.columns as readonly { id: string }[]).map(column => column.id)
}

export function semanticPortIds(entity?: VisualEntity): string[] {
  return entity?.kind === 'semantic' && entity.semanticType === 'erd-table' ? columnPortIds(entity.data) : []
}

export function validateSemanticConnections(board: Board): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const columnsById = new Map<string, Set<string>>()
  const portsById = new Map<string, Set<string>>()
  board.entities.forEach((entity, index) => {
    const columns = new Set(semanticPortIds(entity))
    if (entity.kind === 'semantic' && entity.semanticType === 'erd-table') columnsById.set(entity.id, columns)
    const ports = new Set(columns)
    if (supportsCustomPorts(entity)) entity.ports?.forEach((port, portIndex) => {
      if (ports.has(port.id)) {
        issues.push({ code: 'duplicate_id', path: `entities[${index}].ports[${portIndex}].id`, entityId: entity.id,
          message: `Duplicate port ID "${port.id}" on "${entity.id}"` })
      }
      ports.add(port.id)
    })
    if (ports.size) portsById.set(entity.id, ports)
  })
  function check(anchor: AnchorSpec | undefined, entityId: string, path: string) {
    if (anchor?.mode === 'port' && !portsById.get(entityId)?.has(anchor.portId)) {
      issues.push({ code: 'missing_endpoint', path, entityId, message: `Entity "${entityId}" has no port "${anchor.portId}"` })
    }
  }
  const isColumn = (id: string, anchor?: AnchorSpec) => anchor?.mode === 'port' && columnsById.get(id)?.has(anchor.portId)
  board.entities.forEach((entity, index) => {
    if (entity.kind !== 'line') return
    for (const side of ['start', 'end'] as const) {
      const endpoint = entity[side]
      if (endpoint.kind === 'entity') check(endpoint.anchor, endpoint.entityId, `entities[${index}].${side}.anchor`)
    }
    if (entity.semantics?.databaseKind || entity.semantics?.cardinality) {
      issues.push({ code: 'schema_error', path: `entities[${index}].semantics`, entityId: entity.id,
        message: 'Database relationships require two attached table endpoints' })
    }
  })
  board.connections.forEach((edge, index) => {
    const path = `connections[${index}]`
    check(edge.sourceAnchor, edge.source, `${path}.sourceAnchor`)
    check(edge.targetAnchor, edge.target, `${path}.targetAnchor`)
    if (edge.semantics.databaseKind === 'foreign-key' && (!isColumn(edge.source, edge.sourceAnchor) || !isColumn(edge.target, edge.targetAnchor))) {
      issues.push({ code: 'schema_error', path: `${path}.semantics.type`, entityId: edge.id,
        message: 'A foreign-key relationship requires two column ports' })
    }
    if ((edge.semantics.cardinality || edge.semantics.databaseKind) && (!columnsById.has(edge.source) || !columnsById.has(edge.target))) {
      issues.push({ code: 'schema_error', path: `${path}.semantics.cardinality`, entityId: edge.id,
        message: 'Cardinality requires two ERD tables' })
    }
  })
  return issues
}
