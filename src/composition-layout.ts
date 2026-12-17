import ELK from 'elkjs/lib/elk-api.js'
import workerUrl from 'elkjs/lib/elk-worker.min.js?url'
import {
  DEFAULT_CONTAINER_PADDING,
  hierarchy,
  type Board,
  type CompositionLayoutMode,
  type Point,
  type Size,
  type VisualEntity,
} from './domain.ts'
import { isEffectiveLocked } from './connector.ts'
import type { Direction } from './layout.ts'
import {
  compositionDescendants,
  deduplicateTransformIds,
  indexComposition,
  resolveEntityBoxFromMap,
  type CompositionIndex,
} from './composition.ts'
import type { DocumentCommand } from './command-types.ts'
import { getEntityBounds, type Box } from './geometry.ts'
import { BoxIndex } from './spatial.ts'
import { estimateEdgeLabelSize } from './viewport.ts'

export type CompositionLayoutScope = 'all' | 'selection' | 'container'

export interface ElkGraphRunner {
  layout(graph: {
    id: string
    layoutOptions: Record<string, string>
    children: Array<{ id: string; width: number; height: number }>
    edges: Array<{ id: string; sources: string[]; targets: string[] }>
  }): Promise<{ children?: Array<{ id: string; x?: number; y?: number }> }>
}

export interface CompositionLayoutRequest {
  scope: CompositionLayoutScope
  mode: CompositionLayoutMode
  containerId?: string
  entityIds?: string[]
  direction?: Direction
  spacing?: number
  levels?: number
  columns?: number
  padding?: number
  fitContainer?: boolean
  sizes?: ReadonlyMap<string, Size>
  runner?: ElkGraphRunner
  signal?: AbortSignal
}

export interface CompositionLayoutResult {
  moves: Array<{ id: string; position: Point }>
  commands: DocumentCommand[]
  containerId?: string
  warnings: string[]
  fallbackUsed: boolean
  skippedLockedIds: string[]
}

function defaultWorkerRunner(): { runner: ElkGraphRunner; cleanup: () => void } {
  const elk = new ELK({ workerFactory: () => new Worker(workerUrl) })
  return {
    runner: elk,
    cleanup: () => elk.terminateWorker(),
  }
}

function directedSemanticEdges(
  board: Board,
  unitOf: (entityId: string) => string | undefined,
): Array<{ id: string; source: string; target: string }> {
  const edges: Array<{ id: string; source: string; target: string }> = []
  for (const link of board.connections) {
    if (link.hidden) continue
    const uSource = unitOf(link.source)
    const uTarget = unitOf(link.target)
    if (!uSource || !uTarget || uSource === uTarget) continue
    if (link.kind === 'hierarchy') {
      edges.push({ id: link.id, source: uSource, target: uTarget })
      continue
    }
    const dir = link.semantics.direction
    if (dir === 'forward') {
      edges.push({ id: link.id, source: uSource, target: uTarget })
    } else if (dir === 'reverse') {
      edges.push({ id: link.id, source: uTarget, target: uSource })
    }
    // Undirected & bidirectional edges do not force a directional rank preference in general flow layout.
  }
  return edges
}

function collectScopeUnits(
  board: Board,
  compIndex: CompositionIndex,
  request: CompositionLayoutRequest,
): { units: Array<Exclude<VisualEntity, { kind: 'line' }>>; lockedIds: string[]; origin: Point } {
  const graph = hierarchy(board)
  let rawCandidateIds: string[] = []
  if (request.scope === 'container' && request.containerId) {
    rawCandidateIds = compIndex.childrenByParent.get(request.containerId) ?? []
  } else if (request.scope === 'selection' && request.entityIds?.length) {
    rawCandidateIds = request.entityIds
  } else {
    rawCandidateIds = compIndex.roots
  }

  const deduped = deduplicateTransformIds(compIndex, rawCandidateIds)
  const units: Array<Exclude<VisualEntity, { kind: 'line' }>> = []
  const lockedIds: string[] = []

  for (const id of deduped) {
    const entity = compIndex.entityMap.get(id)
    if (!entity || entity.kind === 'line' || entity.hidden) continue
    if (entity.kind === 'mindmap' && graph.representative(entity.id) !== entity.id) continue
    if (isEffectiveLocked(entity.id, compIndex.entityMap)) {
      lockedIds.push(entity.id)
      continue
    }
    units.push(entity)
  }

  let origin: Point = { x: 80, y: 80 }
  if (request.scope === 'container' && request.containerId) {
    const container = compIndex.entityMap.get(request.containerId)
    const pad = request.padding ?? (container?.kind === 'container' ? container.padding : undefined) ?? DEFAULT_CONTAINER_PADDING
    if (container && container.kind !== 'line') {
      origin = { x: container.position.x + pad, y: container.position.y + Math.max(pad, 36) }
    }
  } else if (units.length) {
    origin = {
      x: Math.min(...units.map(u => u.position.x)),
      y: Math.min(...units.map(u => u.position.y)),
    }
  }

  return { units, lockedIds, origin }
}

function deterministicGridPositions(
  units: Array<{ id: string; box: Box }>,
  origin: Point,
  spacing: number,
  columns?: number,
): Map<string, Point> {
  const cols = Math.max(1, columns ?? Math.ceil(Math.sqrt(units.length)))
  const positions = new Map<string, Point>()
  let col = 0
  let cursorX = origin.x
  let cursorY = origin.y
  let rowHeight = 0
  for (const item of units) {
    positions.set(item.id, { x: cursorX, y: cursorY })
    rowHeight = Math.max(rowHeight, item.box.height)
    col++
    if (col >= cols) {
      col = 0
      cursorX = origin.x
      cursorY += rowHeight + spacing
      rowHeight = 0
    } else {
      cursorX += item.box.width + spacing
    }
  }
  return positions
}

function linearPositions(
  units: Array<{ id: string; box: Box }>,
  origin: Point,
  spacing: number,
  horizontal: boolean,
): Map<string, Point> {
  const sorted = [...units].sort((a, b) =>
    horizontal
      ? a.box.x - b.box.x || a.box.y - b.box.y
      : a.box.y - b.box.y || a.box.x - b.box.x,
  )
  const positions = new Map<string, Point>()
  const maxCross = Math.max(...sorted.map(item => horizontal ? item.box.height : item.box.width))
  let cursor = horizontal ? origin.x : origin.y
  for (const item of sorted) {
    if (horizontal) {
      positions.set(item.id, {
        x: cursor,
        y: origin.y + Math.round((maxCross - item.box.height) / 2),
      })
      cursor += item.box.width + spacing
    } else {
      positions.set(item.id, {
        x: origin.x + Math.round((maxCross - item.box.width) / 2),
        y: cursor,
      })
      cursor += item.box.height + spacing
    }
  }
  return positions
}

export async function computeCompositionLayout(
  board: Board,
  request: CompositionLayoutRequest,
): Promise<CompositionLayoutResult> {
  request.signal?.throwIfAborted()
  if (request.mode === 'free') {
    return {
      moves: [],
      commands: [],
      ...(request.containerId ? { containerId: request.containerId } : {}),
      warnings: [],
      fallbackUsed: false,
      skippedLockedIds: [],
    }
  }

  const compIndex = indexComposition(board)
  const { units, lockedIds, origin } = collectScopeUnits(board, compIndex, request)
  const warnings: string[] = []
  if (lockedIds.length) {
    warnings.push(`Preserved ${lockedIds.length} locked item(s) as fixed anchors.`)
  }
  if (!units.length) {
    return {
      moves: [],
      commands: [],
      ...(request.containerId ? { containerId: request.containerId } : {}),
      warnings,
      fallbackUsed: false,
      skippedLockedIds: lockedIds,
    }
  }

  const boxResolver = resolveEntityBoxFromMap(compIndex.entityMap, request.sizes)
  const unitBoxes = units.map(unit => ({
    id: unit.id,
    unit,
    box: getEntityBounds(unit, request.sizes?.get(unit.id), boxResolver),
  }))
  const spacing = request.spacing ?? 36
  const direction = request.direction ?? 'RIGHT'

  // Map every entity ID inside a composite unit to its top-level unit so cross-container/internal edges guide ELK.
  const memberToUnit = new Map<string, string>()
  for (const unit of units) {
    memberToUnit.set(unit.id, unit.id)
    for (const desc of compositionDescendants(compIndex, unit.id)) {
      memberToUnit.set(desc, unit.id)
    }
  }

  let maxLabelGap = 0
  for (const link of board.connections) {
    if (link.hidden) continue
    const uSrc = memberToUnit.get(link.source)
    const uDst = memberToUnit.get(link.target)
    if (!uSrc || !uDst || uSrc === uDst) continue
    if (link.title.trim()) {
      const sz = estimateEdgeLabelSize(link.title, 'primary')
      maxLabelGap = Math.max(maxLabelGap, sz.width + 44)
    }
    for (const extra of link.labels ?? []) {
      if (extra.text.trim()) {
        const sz = estimateEdgeLabelSize(extra.text, 'extra')
        maxLabelGap = Math.max(maxLabelGap, sz.width + 36)
      }
    }
  }
  const levels = Math.max(request.levels ?? 96, Math.min(320, Math.ceil(maxLabelGap)))

  let layoutMap = new Map<string, Point>()
  let fallbackUsed = false

  if (request.mode === 'grid') {
    const ordered = [...unitBoxes].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)
    layoutMap = deterministicGridPositions(ordered, origin, spacing, request.columns)
  } else if (request.mode === 'linear-horizontal' || request.mode === 'linear-vertical') {
    const linearSpacing = request.mode === 'linear-horizontal' ? Math.max(spacing, Math.min(280, Math.ceil(maxLabelGap))) : spacing
    layoutMap = linearPositions(unitBoxes, origin, linearSpacing, request.mode === 'linear-horizontal')
  } else {
    const semanticEdges = directedSemanticEdges(board, id => memberToUnit.get(id))
    const edges = request.mode === 'hierarchy'
      ? board.connections
          .filter(edge => edge.kind === 'hierarchy' && memberToUnit.has(edge.source) && memberToUnit.has(edge.target))
          .map(edge => ({ id: edge.id, sources: [memberToUnit.get(edge.source)!], targets: [memberToUnit.get(edge.target)!] }))
      : semanticEdges.map(edge => ({ id: edge.id, sources: [edge.source], targets: [edge.target] }))

    let workerCleanup: (() => void) | undefined
    let cancelAbort: (() => void) | undefined
    try {
      const provided = request.runner ? { runner: request.runner, cleanup: undefined } : defaultWorkerRunner()
      workerCleanup = provided.cleanup
      const running = provided.runner.layout({
        id: request.containerId ?? 'composition',
        layoutOptions: {
          'elk.algorithm': 'layered',
          'elk.direction': direction,
          'elk.spacing.nodeNode': String(spacing),
          'elk.layered.spacing.nodeNodeBetweenLayers': String(levels),
          ...(unitBoxes.length <= 250 ? {
            'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
          } : {}),
        },
        children: unitBoxes.map(({ id, box }) => ({ id, width: box.width, height: box.height })),
        edges,
      })
      const result = request.signal
        ? await Promise.race([running, new Promise<never>((_resolve, reject) => {
            cancelAbort = () => reject(request.signal!.reason)
            request.signal!.addEventListener('abort', cancelAbort, { once: true })
            if (request.signal!.aborted) cancelAbort()
          })])
        : await running
      const positioned = result.children ?? []
      if (!positioned.length) throw new Error('Layout engine returned no node coordinates.')
      const minX = Math.min(...positioned.map(n => n.x ?? 0))
      const minY = Math.min(...positioned.map(n => n.y ?? 0))
      for (const child of positioned) {
        if (typeof child.x !== 'number' || typeof child.y !== 'number' || !Number.isFinite(child.x) || !Number.isFinite(child.y)) {
          throw new Error(`Invalid coordinate for "${child.id}"`)
        }
        layoutMap.set(child.id, {
          x: Math.round(origin.x + child.x - minX),
          y: Math.round(origin.y + child.y - minY),
        })
      }
      if (layoutMap.size < unitBoxes.length) {
        throw new Error('Layout engine returned partial positions.')
      }
    } catch (error) {
      if (error instanceof Error && (error.name === 'AbortError' || error.message.includes('aborted'))) {
        throw error
      }
      fallbackUsed = true
      warnings.push(`ELK composition layout unavailable (${error instanceof Error ? error.message : 'error'}); deterministic grid placement used.`)
      layoutMap = deterministicGridPositions(unitBoxes, origin, spacing, request.columns)
    } finally {
      if (cancelAbort) request.signal?.removeEventListener('abort', cancelAbort)
      workerCleanup?.()
    }
  }

  // Shift unlocked layout away from any fixed/locked obstacles in the same scope (or root canvas).
  const fixedObstacles = new BoxIndex()
  for (const entity of board.entities) {
    if (entity.hidden || entity.kind === 'line' || entity.kind === 'container' || entity.kind === 'group') continue
    if (memberToUnit.has(entity.id)) continue
    if (request.scope === 'container' && request.containerId && entity.parentId !== request.containerId) continue
    fixedObstacles.add(getEntityBounds(entity, request.sizes?.get(entity.id)))
  }

  let shift: Point = { x: 0, y: 0 }
  if (lockedIds.length || request.scope === 'selection') {
    const candidates: Point[] = [{ x: 0, y: 0 }]
    for (let step = 1; step <= 8; step++) {
      candidates.push({ x: 0, y: step * 80 }, { x: step * 120, y: 0 })
    }
    const foundShift = candidates.find(delta => unitBoxes.every(({ id, box }) => {
      const p = layoutMap.get(id)
      if (!p) return true
      return !fixedObstacles.intersects({ x: p.x + delta.x, y: p.y + delta.y, width: box.width, height: box.height }, 6)
    }))
    if (foundShift) shift = foundShift
  }

  const moves: Array<{ id: string; position: Point }> = []
  for (const { id, unit } of unitBoxes) {
    const next = layoutMap.get(id)
    if (!next) continue
    const target = { x: next.x + shift.x, y: next.y + shift.y }
    if (target.x !== unit.position.x || target.y !== unit.position.y) {
      moves.push({ id, position: target })
    }
  }

  const commands: DocumentCommand[] = []
  if (moves.length) {
    commands.push({ type: 'moveEntities', moves })
  }
  if (request.containerId && request.fitContainer !== false) {
    const container = compIndex.entityMap.get(request.containerId)
    if (container && container.kind === 'container' && !isEffectiveLocked(container.id, compIndex.entityMap)) {
      commands.push({
        type: 'fitContainer',
        id: container.id,
        ...(request.padding !== undefined ? { padding: request.padding } : {}),
      })
    }
  }

  return {
    moves,
    commands,
    ...(request.containerId ? { containerId: request.containerId } : {}),
    warnings,
    fallbackUsed,
    skippedLockedIds: lockedIds,
  }
}
