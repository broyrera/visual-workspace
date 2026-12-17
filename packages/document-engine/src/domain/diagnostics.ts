import {
  getEntityText,
  type Board,
  type Size,
  type VisualEntity,
} from './domain.ts'
import { isEffectiveHidden } from '../geometry/connector.ts'
import { indexComposition, resolveEntityBoxFromMap } from './composition.ts'
import { getEntityBounds, type Box } from '../geometry/geometry.ts'
import { getContainerHeaderReserve, measureEntityContent } from '../geometry/text-layout.ts'

export type VisualDiagnosticCode =
  | 'overlapping_entities'
  | 'clipped_child'
  | 'content_overflow'
  | 'unlabeled_connector'
  | 'excessive_density'

export type VisualDiagnosticSeverity = 'info' | 'warning'

export interface VisualDiagnostic {
  code: VisualDiagnosticCode
  severity: VisualDiagnosticSeverity
  message: string
  entityIds: string[]
}

export interface VisualDiagnosticReport {
  findings: VisualDiagnostic[]
  totalDetected: number
  truncated: boolean
}

export const DEFAULT_MAX_DIAGNOSTICS = 50

function overlapArea(a: Box, b: Box): number {
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  return ix * iy
}

export function analyzeBoardVisualQuality(
  board: Board,
  options: { maxFindings?: number; sizes?: ReadonlyMap<string, Size> } = {},
): VisualDiagnosticReport {
  const limit = Math.max(1, options.maxFindings ?? DEFAULT_MAX_DIAGNOSTICS)
  const compIndex = indexComposition(board)
  const boxResolver = resolveEntityBoxFromMap(compIndex.entityMap, options.sizes)
  const visibleEntities = board.entities.filter(entity =>
    !isEffectiveHidden(entity.id, compIndex.entityMap, compIndex.connectionMap),
  )

  const findings: VisualDiagnostic[] = []
  let totalDetected = 0
  const push = (finding: VisualDiagnostic) => {
    totalDetected++
    if (findings.length < limit) findings.push(finding)
  }

  // 1. Overlapping sibling foreground entities sharing the same visual parent.
  const siblingsByParent = new Map<string, Array<{ entity: VisualEntity; box: Box }>>()
  for (const entity of visibleEntities) {
    if (entity.kind === 'line' || entity.kind === 'container' || entity.kind === 'group') continue
    const key = entity.parentId ?? '__root__'
    const box = getEntityBounds(entity, options.sizes?.get(entity.id), boxResolver)
    const list = siblingsByParent.get(key) ?? []
    list.push({ entity, box })
    siblingsByParent.set(key, list)
  }
  for (const group of siblingsByParent.values()) {
    // Bound pairwise scan on very large sibling pools so diagnostics stay bounded O(1)/linear-friendly.
    const cap = Math.min(group.length, 150)
    for (let i = 0; i < cap; i++) {
      for (let j = i + 1; j < cap; j++) {
        const a = group[i]
        const b = group[j]
        if (overlapArea(a.box, b.box) > 16) {
          push({
            code: 'overlapping_entities',
            severity: 'warning',
            message: `"${getEntityText(a.entity) || a.entity.id}" overlaps "${getEntityText(b.entity) || b.entity.id}".`,
            entityIds: [a.entity.id, b.entity.id],
          })
        }
      }
    }
  }

  // 2. Clipped children extending outside their immediate parent container frame or into its header strip.
  for (const entity of visibleEntities) {
    if (!entity.parentId) continue
    const parent = compIndex.entityMap.get(entity.parentId)
    if (!parent || parent.kind !== 'container') continue
    if (entity.kind === 'line' || entity.kind === 'group') continue
    const pBox = getEntityBounds(parent, options.sizes?.get(parent.id))
    const cBox = getEntityBounds(entity, options.sizes?.get(entity.id))
    const headerReserve = getContainerHeaderReserve(parent)
    if (
      cBox.x < pBox.x - 4 ||
      cBox.y < pBox.y + headerReserve - 12 ||
      cBox.x + cBox.width > pBox.x + pBox.width + 4 ||
      cBox.y + cBox.height > pBox.y + pBox.height + 4
    ) {
      push({
        code: 'clipped_child',
        severity: 'warning',
        message: `"${getEntityText(entity) || entity.id}" extends outside container "${parent.title}".`,
        entityIds: [entity.id, parent.id],
      })
    }
  }

  // 2b. Content overflow on manually sized nodes or restrictive shapes.
  for (const entity of visibleEntities) {
    if (entity.kind !== 'mindmap' && entity.kind !== 'shape' && entity.kind !== 'text' && entity.kind !== 'sticky') continue
    const measured = measureEntityContent(entity)
    if (measured.overflow) {
      push({
        code: 'content_overflow',
        severity: 'warning',
        message: `"${getEntityText(entity) || entity.id}" content overflows its current size.`,
        entityIds: [entity.id],
      })
    }
  }

  // 3. Dense diagrams with unlabeled semantic connectors (ignoring bare undirected visual lines).
  const semanticRelations = board.connections.filter(
    conn =>
      conn.kind === 'relation' &&
      !isEffectiveHidden(conn.id, compIndex.entityMap, compIndex.connectionMap),
  )
  if (semanticRelations.length >= 4) {
    for (const edge of semanticRelations) {
      if (
        edge.semantics.type !== 'visual-connector' &&
        edge.title.trim().length === 0 &&
        !(edge.labels && edge.labels.some(label => label.text.trim().length > 0))
      ) {
        push({
          code: 'unlabeled_connector',
          severity: 'info',
          message: `Semantic relationship "${edge.id}" has no label or annotation.`,
          entityIds: [edge.source, edge.target],
        })
      }
    }
  }

  // 4. High degree / flat container density warnings.
  const degree = new Map<string, number>()
  for (const edge of board.connections) {
    if (isEffectiveHidden(edge.id, compIndex.entityMap, compIndex.connectionMap)) continue
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1)
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1)
  }
  for (const [id, count] of degree) {
    if (count >= 8) {
      const entity = compIndex.entityMap.get(id)
      push({
        code: 'excessive_density',
        severity: 'info',
        message: `"${entity ? getEntityText(entity) || id : id}" connects to ${count} edges; consider splitting or grouping.`,
        entityIds: [id],
      })
    }
  }
  for (const entity of visibleEntities) {
    if (entity.kind !== 'container') continue
    const directChildren = compIndex.childrenByParent.get(entity.id)?.length ?? 0
    if (directChildren > 12) {
      push({
        code: 'excessive_density',
        severity: 'info',
        message: `Container "${entity.title}" holds ${directChildren} direct items; consider nested sections or groups.`,
        entityIds: [entity.id],
      })
    }
  }

  return {
    findings,
    totalDetected,
    truncated: totalDetected > limit,
  }
}
