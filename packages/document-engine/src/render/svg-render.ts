import { cardinalityMarkers } from '../domain/entities.ts'
import {
  getEntityText,
  hierarchy,
  isConnectableEntity,
  supportsCustomPorts,
  type Board,
  type EndpointMarker,
  type Link,
  type Point,
  type StrokePattern,
  type VisualEntity,
} from '../domain/domain.ts'
import { compositionDescendants, indexComposition } from '../domain/composition.ts'
import { getEntityBounds, portPositionInBox, type Box } from '../geometry/geometry.ts'
import {
  connectionToConnectorSnapshot,
  isEffectiveHidden,
  lineToConnectorSnapshot,
  routeConnectorSnapshot,
} from '../geometry/connector.ts'
import { parallelLanes, reconcileConnectorLabels, routeBounds, type RoutedLabelEntry } from '../geometry/routing.ts'
import { BoxIndex } from '../geometry/spatial.ts'
import { enclosing, estimateEdgeLabelSize, overlaps, padBox } from '../geometry/viewport.ts'
import { columnPortIds, TABLE_HEADER_HEIGHT } from '../semantic/ports.ts'

function strokeDashArray(pattern: StrokePattern): string | undefined {
  switch (pattern) {
    case 'solid': return undefined
    case 'dashed': return '7 6'
    case 'dotted': return '1 6'
    case 'dash-dot': return '10 5 2 5'
  }
}

export interface RenderBoardOptions {
  scope?: 'board' | 'selection' | 'region'
  entityIds?: string[]
  region?: Box
  maxWidth?: number
  maxHeight?: number
  background?: boolean
}

export interface RenderBoardResult {
  svg: string
  metadata: {
    width: number
    height: number
    bounds: Box
    scope: 'board' | 'selection' | 'region'
    partial: boolean
    downscaled: boolean
    entityCount: number
    edgeCount: number
  }
}

export class RenderScopeError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

const FONT = 'DejaVu Sans, Noto Sans, Liberation Sans, sans-serif'
const MONO = 'DejaVu Sans Mono, monospace'

function esc(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const result: string[] = []
  const paragraphs = text.replace(/\r\n/g, '\n').split('\n')
  for (const rawPara of paragraphs) {
    const clean = rawPara.replace(/^[-*]\s+/, '• ').replace(/`([^`]+)`/g, '$1').trim()
    if (!clean) continue
    const words = clean.split(/\s+/)
    let line = ''
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word
      if (candidate.length <= maxChars) {
        line = candidate
      } else {
        if (line) result.push(line)
        line = word.length > maxChars ? word.slice(0, Math.max(1, maxChars - 1)) + '…' : word
        if (result.length >= maxLines) break
      }
    }
    if (result.length >= maxLines) break
    if (line) result.push(line)
    if (result.length >= maxLines) break
  }
  return result.slice(0, maxLines)
}

function markerId(color: string, kind: EndpointMarker, start: boolean): string {
  const safe = color.replace(/[^a-zA-Z0-9]/g, '')
  return `m-${kind}-${safe}-${start ? 's' : 'e'}`
}

function markerDef(id: string, color: string, kind: EndpointMarker): string {
  switch (kind) {
    case 'none':
      return ''
    case 'arrow':
      return `<marker id="${id}" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="10" markerHeight="10" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M 2 2.5 L 10 6 L 2 9.5" fill="none" stroke="${esc(color)}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></marker>`
    case 'filled-arrow':
      return `<marker id="${id}" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="10" markerHeight="10" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M 1.5 2 L 10.5 6 L 1.5 10 z" fill="${esc(color)}"/></marker>`
    case 'triangle':
      return `<marker id="${id}" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="10" markerHeight="10" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M 1.5 2 L 10.5 6 L 1.5 10 z" fill="#101216" stroke="${esc(color)}" stroke-width="1.5" stroke-linejoin="round"/></marker>`
    case 'diamond':
      return `<marker id="${id}" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="11" markerHeight="11" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M 1 6 L 6 2.5 L 11 6 L 6 9.5 z" fill="#101216" stroke="${esc(color)}" stroke-width="1.4"/></marker>`
    case 'filled-diamond':
      return `<marker id="${id}" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="11" markerHeight="11" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M 1 6 L 6 2.5 L 11 6 L 6 9.5 z" fill="${esc(color)}"/></marker>`
    case 'circle':
      return `<marker id="${id}" viewBox="0 0 12 12" refX="9.5" refY="6" markerWidth="9" markerHeight="9" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><circle cx="6" cy="6" r="3.2" fill="#101216" stroke="${esc(color)}" stroke-width="1.5"/></marker>`
    case 'filled-circle':
      return `<marker id="${id}" viewBox="0 0 12 12" refX="9.5" refY="6" markerWidth="9" markerHeight="9" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><circle cx="6" cy="6" r="3.6" fill="${esc(color)}"/></marker>`
    case 'bar':
      return `<marker id="${id}" viewBox="0 0 12 12" refX="8" refY="6" markerWidth="10" markerHeight="10" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M 8 2 L 8 10" stroke="${esc(color)}" stroke-width="1.8" stroke-linecap="round"/></marker>`
    case 'crow-foot':
      return `<marker id="${id}" viewBox="0 0 12 12" refX="10.5" refY="6" markerWidth="11" markerHeight="11" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M 10.5 2 L 2.5 6 L 10.5 10 M 2.5 6 L 10.5 6" fill="none" stroke="${esc(color)}" stroke-width="1.5" stroke-linecap="round"/></marker>`
    case 'erd-one':
      return `<marker id="${id}" viewBox="0 0 12 12" refX="12" refY="6" markerWidth="11" markerHeight="11" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M 4 2 V 10 M 9 2 V 10 M 6 6 H 12" fill="none" stroke="${esc(color)}" stroke-width="1.5" stroke-linecap="round"/></marker>`
    case 'erd-zero-one':
      return `<marker id="${id}" viewBox="0 0 12 12" refX="12" refY="6" markerWidth="11" markerHeight="11" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><circle cx="3" cy="6" r="2.2" fill="#101216" stroke="${esc(color)}" stroke-width="1.5"/><path d="M 9 2 V 10 M 5.5 6 H 12" fill="none" stroke="${esc(color)}" stroke-width="1.5" stroke-linecap="round"/></marker>`
    case 'erd-one-many':
      return `<marker id="${id}" viewBox="0 0 12 12" refX="12" refY="6" markerWidth="11" markerHeight="11" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M 4 2 V 10 M 6 6 L 11.5 2 M 6 6 L 11.5 10 M 6 6 H 12" fill="none" stroke="${esc(color)}" stroke-width="1.5" stroke-linecap="round"/></marker>`
    case 'erd-zero-many':
      return `<marker id="${id}" viewBox="0 0 12 12" refX="12" refY="6" markerWidth="11" markerHeight="11" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><circle cx="3" cy="6" r="2.2" fill="#101216" stroke="${esc(color)}" stroke-width="1.5"/><path d="M 6 6 L 11.5 2 M 6 6 L 11.5 10 M 6 6 H 12" fill="none" stroke="${esc(color)}" stroke-width="1.5" stroke-linecap="round"/></marker>`
    default:
      return ''
  }
}

function renderEntitySvg(entity: VisualEntity, box: Box, fkPorts?: ReadonlySet<string>): string {
  const { x, y, width: w, height: h } = box
  const title = getEntityText(entity)
  if (entity.kind === 'container') {
    const fill = entity.style.fill ?? '#151922'
    const stroke = entity.style.borderColor ?? '#3c4758'
    const sw = entity.style.borderWidth ?? 1.5
    const dash = strokeDashArray(entity.style.borderPattern ?? 'dashed')
    const r = entity.style.cornerRadius ?? 12
    const titleColor = entity.style.titleColor ?? '#a1a1aa'
    const bodyLines = entity.body ? wrapLines(entity.body, Math.max(18, Math.floor((w - 24) / 6.6)), 2) : []
    return [
      `<g>`,
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`,
      `<text x="${x + 12}" y="${y + 22}" fill="${esc(titleColor)}" font-family="${FONT}" font-size="12" font-weight="600">${esc(title || 'Frame')}</text>`,
      ...bodyLines.map((line, i) =>
        `<text x="${x + 12}" y="${y + 39 + i * 15}" fill="#9ca3b2" font-family="${FONT}" font-size="11">${esc(line)}</text>`),
      `</g>`,
    ].join('')
  }

  if (entity.kind === 'group') {
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="none" stroke="#4e8070" stroke-width="1.2" stroke-dasharray="5 4"/>`
  }

  if (entity.kind === 'line') return ''

  if (entity.kind === 'freehand') {
    if (entity.points.length < 2) return ''
    const d = entity.points.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${x + p.x} ${y + p.y}`).join(' ')
    return `<path d="${d}" fill="none" stroke="#8ab8be" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`
  }

  if (entity.kind === 'text') {
    const lines = wrapLines(entity.content, Math.max(12, Math.floor((w - 12) / 7)), 8)
    const color = entity.style.textColor ?? '#e4e4e7'
    const fs = entity.style.fontSize ?? 14
    return `<g>${lines.map((line, i) =>
      `<text x="${x + 6}" y="${y + fs + 4 + i * (fs * 1.35)}" fill="${esc(color)}" font-family="${FONT}" font-size="${fs}">${esc(line)}</text>`).join('')}</g>`
  }

  if (entity.kind === 'sticky') {
    const fill = entity.style.backgroundColor ?? '#2d281f'
    const stroke = '#594f3a'
    const lines = wrapLines(entity.content, Math.max(12, Math.floor((w - 24) / 6.8)), 8)
    return `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="1.5"/>${lines.map((line, i) =>
      `<text x="${x + 12}" y="${y + 24 + i * 17}" fill="#e4e4e7" font-family="${FONT}" font-size="12.5">${esc(line)}</text>`).join('')}</g>`
  }

  if (entity.kind === 'semantic') {
    const fill = '#1c212b'
    const stroke = '#536278'
    if (entity.semanticType === 'erd-table' && entity.data) {
      const cols = columnPortIds(entity.data)
      const rawCols = Array.isArray((entity.data as Record<string, unknown>).columns)
        ? ((entity.data as Record<string, unknown>).columns as Array<{
            id?: string
            name?: string
            dataType?: string
            nullable?: boolean
            primaryKey?: boolean
            unique?: boolean
          }>)
        : []
      const rowH = cols.length ? Math.max(18, (h - TABLE_HEADER_HEIGHT) / cols.length) : 22
      const maxChars = Math.max(10, Math.floor((w - 130) / 6.6))
      return [
        `<g>`,
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
        `<path d="M ${x} ${y + TABLE_HEADER_HEIGHT} L ${x + w} ${y + TABLE_HEADER_HEIGHT}" stroke="${stroke}" stroke-width="1.2"/>`,
        `<text x="${x + 12}" y="${y + 23}" fill="#e4e4e7" font-family="${FONT}" font-size="12.5" font-weight="600">${esc(title || 'Table')}</text>`,
        ...rawCols.slice(0, 24).map((col, idx) => {
          const rowTop = y + TABLE_HEADER_HEIGHT + idx * rowH
          const ry = rowTop + rowH * 0.65
          const isFk = Boolean(col.id && fkPorts?.has(col.id))
          const badge = [col.primaryKey ? 'PK' : col.unique ? 'UQ' : '', isFk ? 'FK' : ''].filter(Boolean).join(' ')
          const badgeColor = col.primaryKey ? '#93c5fd' : isFk ? '#fbbf24' : '#94a3b8'
          const rawName = col.name ?? col.id ?? ''
          const name = rawName.length > maxChars ? `${rawName.slice(0, Math.max(1, maxChars - 1))}…` : rawName
          const typeText = `${col.dataType ?? ''}${col.nullable ? '?' : ''}`
          const divider = idx > 0
            ? `<path d="M ${x + 1} ${rowTop} L ${x + w - 1} ${rowTop}" stroke="#2b3444" stroke-width="0.8" opacity="0.7"/>`
            : ''
          const badgeEl = badge
            ? `<text x="${x + 12}" y="${ry}" fill="${badgeColor}" font-family="${MONO}" font-size="10" font-weight="600">${esc(badge)}</text>`
            : ''
          const nameEl = `<text x="${x + 56}" y="${ry}" fill="#dce3ec" font-family="${MONO}" font-size="11">${esc(name)}</text>`
          const typeEl = typeText
            ? `<text x="${x + w - 12}" y="${ry}" text-anchor="end" fill="#8b96a8" font-family="${MONO}" font-size="10.5">${esc(typeText)}</text>`
            : ''
          return `${divider}${badgeEl}${nameEl}${typeEl}`
        }),
        `</g>`,
      ].join('')
    }
    const body = typeof entity.data?.description === 'string' ? entity.data.description : typeof entity.data?.summary === 'string' ? entity.data.summary : ''
    const lines = body ? wrapLines(body, Math.max(14, Math.floor((w - 24) / 6.8)), 4) : []
    return [
      `<g>`,
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
      `<text x="${x + 12}" y="${y + 24}" fill="#e4e4e7" font-family="${FONT}" font-size="13" font-weight="600">${esc(title || entity.semanticType)}</text>`,
      ...lines.map((line, i) => `<text x="${x + 12}" y="${y + 44 + i * 16}" fill="#a8b3c3" font-family="${FONT}" font-size="11.5">${esc(line)}</text>`),
      `</g>`,
    ].join('')
  }

  if (entity.kind === 'mindmap') {
    const fill = entity.color ?? '#252a32'
    const stroke = '#7da5d4'
    const body = entity.body ? wrapLines(entity.body, Math.max(14, Math.floor((w - 24) / 6.8)), 5) : []
    const textY = body.length ? y + 24 : y + h / 2 + 5
    return [
      `<g>`,
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${esc(fill)}" stroke="${stroke}" stroke-width="1.5"/>`,
      `<text x="${x + w / 2}" y="${textY}" text-anchor="middle" fill="#e4e4e7" font-family="${FONT}" font-size="13" font-weight="600">${esc(title)}</text>`,
      ...body.map((line, i) =>
        `<text x="${x + 12}" y="${y + 44 + i * 16}" fill="#c7cdd8" font-family="${FONT}" font-size="11.5">${esc(line)}</text>`),
      `</g>`,
    ].join('')
  }

  if (entity.kind === 'icon') {
    return `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="#1e2430" stroke="#414650" stroke-width="1.2"/><text x="${x + w / 2}" y="${y + h / 2 + 4}" text-anchor="middle" fill="#e4e4e7" font-family="${FONT}" font-size="11">${esc(entity.label || entity.icon)}</text></g>`
  }

  // shape
  const fill = entity.style.fill ?? '#252a32'
  const stroke = entity.style.borderColor ?? '#414650'
  const sw = entity.style.borderWidth ?? 1.5
  const dash = strokeDashArray(entity.style.borderPattern ?? 'solid')
  const textColor = entity.style.textColor ?? '#e4e4e7'
  const fs = entity.style.fontSize ?? 13
  let shapeEl = ''
  if (entity.shape === 'ellipse') {
    shapeEl = `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`
  } else if (entity.shape === 'circle') {
    const r = Math.min(w, h) / 2
    shapeEl = `<circle cx="${x + w / 2}" cy="${y + h / 2}" r="${r}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`
  } else if (entity.shape === 'diamond') {
    const pts = `${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}`
    shapeEl = `<polygon points="${pts}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`
  } else if (entity.shape === 'cylinder') {
    const capRy = Math.min(h * 0.22, 16)
    const bodyD = `M ${x} ${y + capRy} L ${x} ${y + h - capRy} A ${w / 2} ${capRy} 0 0 0 ${x + w} ${y + h - capRy} L ${x + w} ${y + capRy} Z`
    const topCap = `<ellipse cx="${x + w / 2}" cy="${y + capRy}" rx="${w / 2}" ry="${capRy}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`
    shapeEl = `<path d="${bodyD}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>${topCap}`
  } else {
    const r = entity.shape === 'rounded-rectangle' ? Math.min(entity.style.cornerRadius ?? 18, w / 2, h / 2) : Math.min(entity.style.cornerRadius ?? 4, w / 2, h / 2)
    shapeEl = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`
  }

  const maxChars = Math.max(10, Math.floor((w - 28) / 7))
  const bodyLines = entity.body ? wrapLines(entity.body, maxChars, 6) : []
  const cylCapRy = Math.min(h * 0.22, 16)
  const topOffset = entity.shape === 'cylinder' ? cylCapRy * 2 + 8 : 16
  const titleLines = wrapLines(entity.text || '', maxChars, 2)
  const lineH = Math.round(fs * 1.35)
  const totalLines = titleLines.length + bodyLines.length
  const totalTextH = totalLines * lineH + (bodyLines.length ? 4 : 0)
  const startY = entity.shape === 'cylinder'
    ? Math.max(y + topOffset + fs * 0.85, y + topOffset + (h - topOffset - totalTextH) / 2 + fs * 0.85)
    : y + Math.max(fs + 8, (h - totalTextH) / 2 + fs)

  const textEls = [
    ...titleLines.map((line, i) =>
      `<text x="${x + w / 2}" y="${startY + i * lineH}" text-anchor="middle" fill="${esc(textColor)}" font-family="${FONT}" font-size="${fs}" font-weight="600">${esc(line)}</text>`),
    ...bodyLines.map((line, i) =>
      `<text x="${x + 16}" y="${startY + titleLines.length * lineH + 4 + i * 16}" fill="#c7cdd8" font-family="${FONT}" font-size="11.5">${esc(line)}</text>`),
  ]
  return `<g>${shapeEl}${textEls.join('')}</g>`
}

export function renderBoardSvg(board: Board, options: RenderBoardOptions = {}): RenderBoardResult {
  const scope = options.scope ?? 'board'
  const composition = indexComposition(board)
  const graph = hierarchy(board)
  const connMap = new Map<string, Link>(board.connections.map(c => [c.id, c]))

  const visibleEntities = board.entities.filter(entity => {
    if (isEffectiveHidden(entity.id, composition.entityMap, connMap)) return false
    if (entity.kind === 'mindmap' && graph.representative(entity.id) !== entity.id) return false
    return true
  })

  const boxes = new Map<string, Box>()
  const obstacles = new BoxIndex()
  const obstacleBoxes: Box[] = []
  for (const entity of visibleEntities) {
    const box = getEntityBounds(entity, undefined, id => boxes.get(id))
    boxes.set(entity.id, box)
    if ((isConnectableEntity(entity) || entity.kind === 'freehand') && entity.kind !== 'container') {
      obstacles.add(box)
      obstacleBoxes.push(box)
    }
  }
  // Re-compute line boxes now that node boxes exist
  for (const entity of visibleEntities) {
    if (entity.kind === 'line') boxes.set(entity.id, getEntityBounds(entity, undefined, id => boxes.get(id)))
  }

  const foreignKeyPorts = new Map<string, Set<string>>()
  for (const link of board.connections) {
    if (link.semantics.databaseKind !== 'foreign-key') continue
    const reverse = link.semantics.direction === 'reverse'
    const table = reverse ? link.target : link.source
    const anchor = reverse ? link.targetAnchor : link.sourceAnchor
    if (anchor?.mode !== 'port') continue
    const ports = foreignKeyPorts.get(table) ?? new Set<string>()
    ports.add(anchor.portId)
    foreignKeyPorts.set(table, ports)
  }

  const visibleConnections = board.connections.filter(link => !isEffectiveHidden(link.id, composition.entityMap, connMap))
  const relations = visibleConnections.filter(link => link.kind === 'relation')
  const lanes = parallelLanes(relations)

  interface RenderedEdge {
    id: string
    sourceId?: string
    targetId?: string
    path: string
    color: string
    width: number
    opacity: number
    dash?: string
    startMarker: EndpointMarker
    endMarker: EndpointMarker
    title: string
    labelPos: Point
    labelBox: Box
    bounds: Box
  }

  const renderedEdges: RenderedEdge[] = []
  const labelBoxes = new BoxIndex()
  const plannedEntries: Array<{
    snap: ReturnType<typeof connectionToConnectorSnapshot> | ReturnType<typeof lineToConnectorSnapshot>
    routed: ReturnType<typeof routeConnectorSnapshot>
    entry: RoutedLabelEntry
  }> = []

  const planConnector = (
    snap: ReturnType<typeof connectionToConnectorSnapshot> | ReturnType<typeof lineToConnectorSnapshot>,
    lane: number,
  ) => {
    const routed = routeConnectorSnapshot(snap, composition.entityMap, {
      representative: graph.representative,
      liveBoxes: boxes,
      lane,
      obstacleIndex: obstacles,
      labelAt: box => obstacles.intersects(box, 3) || labelBoxes.intersects(box, 3),
    })
    if (snap.title.trim()) labelBoxes.add(routed.result.labelBox)
    plannedEntries.push({
      snap,
      routed,
      entry: {
        id: snap.id,
        title: snap.title,
        hasManualLabel: Boolean(snap.geometry?.label),
        hasManualNote: Boolean(snap.geometry?.note),
        result: routed.result,
      },
    })
  }

  for (const link of visibleConnections) {
    if (link.kind === 'hierarchy') {
      const srcBox = boxes.get(link.source)
      const dstBox = boxes.get(link.target)
      if (!srcBox || !dstBox) continue
      const a = { x: srcBox.x + srcBox.width, y: srcBox.y + srcBox.height / 2 }
      const b = { x: dstBox.x, y: dstBox.y + dstBox.height / 2 }
      const mx = (a.x + b.x) / 2
      const path = `M ${a.x} ${a.y} C ${mx} ${a.y} ${mx} ${b.y} ${b.x} ${b.y}`
      renderedEdges.push({
        id: link.id,
        sourceId: link.source,
        targetId: link.target,
        path,
        color: link.style.color,
        width: link.style.width,
        opacity: link.style.opacity ?? 1,
        dash: strokeDashArray(link.style.pattern),
        startMarker: 'none',
        endMarker: link.style.endMarker,
        title: link.title,
        labelPos: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        labelBox: { x: (a.x + b.x) / 2 - 20, y: (a.y + b.y) / 2 - 10, width: 40, height: 20 },
        bounds: routeBounds(a, b),
      })
      continue
    }
    planConnector(connectionToConnectorSnapshot(link, new Set(board.openNotes)), lanes.get(link.id) ?? 0)
  }
  for (const entity of visibleEntities) {
    if (entity.kind === 'line') planConnector(lineToConnectorSnapshot(entity, new Set(board.openNotes)), 0)
  }

  reconcileConnectorLabels(plannedEntries.map(item => item.entry), obstacleBoxes)

  for (const { snap, routed } of plannedEntries) {
    const { result, src, dst } = routed
    const pts = result.vertices ?? result.samples
    const bounds = enclosing([routeBounds(src.box, dst.box), ...pts.map(p => ({ x: p.x, y: p.y, width: 0, height: 0 }))]) ?? routeBounds(src.box, dst.box)
    const cardinality = snap.semantics?.cardinality
    const startMarker = cardinality ? cardinalityMarkers[cardinality.source] : snap.style.startMarker
    const endMarker = cardinality ? cardinalityMarkers[cardinality.target] : snap.style.endMarker
    renderedEdges.push({
      id: snap.id,
      sourceId: src.entityId,
      targetId: dst.entityId,
      path: result.path,
      color: snap.style.color,
      width: snap.style.width,
      opacity: snap.style.opacity ?? 1,
      dash: strokeDashArray(snap.style.pattern),
      startMarker,
      endMarker,
      title: snap.title,
      labelPos: result.label,
      labelBox: result.labelBox,
      bounds,
    })
  }

  let selectedEntities = visibleEntities
  let selectedEdges = renderedEdges

  if (scope === 'selection') {
    const ids = new Set(options.entityIds ?? [])
    if (!ids.size) throw new RenderScopeError('empty_render_scope', 'Provide entityIds when scope is "selection".')
    for (const id of [...ids]) {
      if (!composition.entityMap.has(id) && !connMap.has(id)) {
        throw new RenderScopeError('unknown_entity', `No canvas object has ID "${id}".`)
      }
      for (const child of compositionDescendants(composition, id)) ids.add(child)
    }
    selectedEntities = visibleEntities.filter(e => ids.has(e.id))
    selectedEdges = renderedEdges.filter(edge =>
      ids.has(edge.id) || (edge.sourceId && edge.targetId && ids.has(edge.sourceId) && ids.has(edge.targetId)),
    )
  } else if (scope === 'region') {
    if (!options.region) throw new RenderScopeError('invalid_render_request', 'Provide region bounds when scope is "region".')
    const r = options.region
    selectedEntities = visibleEntities.filter(e => {
      const b = boxes.get(e.id)
      return b && overlaps(b, r)
    })
    selectedEdges = renderedEdges.filter(edge => overlaps(edge.bounds, r))
  }

  const allScopeBoxes: Box[] = [
    ...selectedEntities.map(e => boxes.get(e.id)!).filter(Boolean),
    ...selectedEdges.map(e => padBox(e.bounds, 18)),
    ...selectedEdges.filter(e => e.title.trim().length > 0).map(e => e.labelBox),
  ]
  const contentBounds = enclosing(allScopeBoxes)
  const bounds = scope === 'region' ? options.region! : contentBounds ? padBox(contentBounds, 48) : undefined
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
    throw new RenderScopeError('empty_render_scope', 'This scope has no visible canvas objects.')
  }

  const maxW = Math.min(options.maxWidth ?? 1600, 2048)
  const maxH = Math.min(options.maxHeight ?? 1600, 2048)
  const zoom = Math.min(1, maxW / bounds.width, maxH / bounds.height)
  const width = Math.max(1, Math.ceil(bounds.width * zoom))
  const height = Math.max(1, Math.ceil(bounds.height * zoom))
  const background = options.background !== false

  const markers = new Map<string, string>()
  for (const edge of selectedEdges) {
    if (edge.startMarker !== 'none') {
      const id = markerId(edge.color, edge.startMarker, true)
      if (!markers.has(id)) markers.set(id, markerDef(id, edge.color, edge.startMarker))
    }
    if (edge.endMarker !== 'none') {
      const id = markerId(edge.color, edge.endMarker, false)
      if (!markers.has(id)) markers.set(id, markerDef(id, edge.color, edge.endMarker))
    }
  }

  const depthOf = (entity: VisualEntity): number => {
    let depth = 0
    let cur = entity.parentId
    const seen = new Set<string>()
    while (cur !== undefined && !seen.has(cur)) {
      seen.add(cur)
      const parent = composition.entityMap.get(cur)
      if (!parent) break
      depth++
      cur = parent.parentId
    }
    return depth
  }
  const containers = selectedEntities
    .filter(e => e.kind === 'container' || e.kind === 'group')
    .sort((a, b) => depthOf(a) - depthOf(b))
  const foreground = selectedEntities.filter(e => e.kind !== 'container' && e.kind !== 'group')

  const portDots = scope === 'selection' ? foreground.flatMap(entity => {
    const box = boxes.get(entity.id)
    if (!box || !supportsCustomPorts(entity) || !entity.ports?.length) return []
    return entity.ports.map(port => {
      const pt = portPositionInBox(box, port.position)
      return `<circle cx="${pt.x}" cy="${pt.y}" r="4" fill="#243f39" stroke="#b0d8c8" stroke-width="1.2"/>`
    })
  }) : []

  const edgeSvg = selectedEdges.map(edge => {
    const mStart = edge.startMarker !== 'none' ? ` marker-start="url(#${markerId(edge.color, edge.startMarker, true)})"` : ''
    const mEnd = edge.endMarker !== 'none' ? ` marker-end="url(#${markerId(edge.color, edge.endMarker, false)})"` : ''
    const dash = edge.dash ? ` stroke-dasharray="${edge.dash}"` : ''
    return `<path d="${edge.path}" fill="none" stroke="${esc(edge.color)}" stroke-width="${edge.width}" stroke-linecap="round" opacity="${edge.opacity}"${dash}${mStart}${mEnd}/>`
  }).join('')

  const labelSvg = selectedEdges.filter(edge => edge.title.trim().length > 0).map(edge => {
    const text = edge.title.trim()
    const size = estimateEdgeLabelSize(text, 'primary')
    const lw = Math.min(165, Math.max(44, size.width - 10))
    const lh = 22
    const lx = edge.labelPos.x - lw / 2
    const ly = edge.labelPos.y - lh / 2
    return `<g><rect x="${lx}" y="${ly}" width="${lw}" height="${lh}" rx="7" fill="#1c2027" stroke="#414650" stroke-width="1"/><text x="${edge.labelPos.x}" y="${edge.labelPos.y + 3.5}" text-anchor="middle" fill="#e4e4e7" font-family="${FONT}" font-size="10.5" font-weight="600">${esc(text)}</text></g>`
  }).join('')

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}">`,
    `<defs>`,
    background ? `<pattern id="dot-grid" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#232833"/></pattern>` : '',
    ...[...markers.values()],
    `</defs>`,
    background ? `<rect x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}" fill="#101216"/><rect x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}" fill="url(#dot-grid)"/>` : '',
    containers.map(e => renderEntitySvg(e, boxes.get(e.id)!, foreignKeyPorts.get(e.id))).join(''),
    edgeSvg,
    foreground.map(e => renderEntitySvg(e, boxes.get(e.id)!, foreignKeyPorts.get(e.id))).join(''),
    portDots.join(''),
    labelSvg,
    `</svg>`,
  ].join('')

  const fullBoardBounds = enclosing([...boxes.values()])
  return {
    svg,
    metadata: {
      width,
      height,
      bounds,
      scope,
      partial: scope === 'selection'
        ? selectedEntities.length < visibleEntities.length || selectedEdges.length < renderedEdges.length
        : Boolean(fullBoardBounds && !overlaps(fullBoardBounds, bounds)),
      downscaled: zoom < 1,
      entityCount: selectedEntities.length,
      edgeCount: selectedEdges.length,
    },
  }
}
