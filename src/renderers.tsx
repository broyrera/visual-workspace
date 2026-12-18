import { SemanticCard } from './semantic-ui'
import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointer } from 'react'
import {
  BaseEdge,
  EdgeLabelRenderer,
  useReactFlow,
  useStore,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import { Marked } from 'marked'
import { GitFork, Minus, Plus } from 'lucide-react'
import { getStroke } from 'perfect-freehand'
import type { RouteSelection } from './editor-state'
import type { ConnectorRoutingMode } from './command-types'
import type { ConnectorSnapshot } from './connector'
import type {
  ContainerEntity,
  EndpointMarker,
  FreehandEntity,
  Geometry,
  IconEntity,
  MindmapEntity,
  Point,
  PresentationMode,
  ShapeEntity,
  Size,
  StickyEntity,
  StrokePattern,
  TextEntity,
} from './domain'
import { clampResize, pointToSegmentDistance } from './geometry'
import { ICONS } from './icons'
import { getEffectivePresentation, getEntityTypography, getShapeInteriorFactors } from './text-layout'
import {
  CANVAS_THEME_PALETTES,
  adaptCanvasColor,
  getToneTokens,
  resolveCanvasInkColor,
  resolveThemeColor,
  resolveThemeTextColor,
} from '@visual-workspace/document-engine/render/theme'
import { useResolvedTheme } from './theme'
import {
  moveRouteCorner,
  moveRouteSegment,
  normalizeRoute,
  routeConnector,
  routeFrame,
  routeSegments,
  snapRouteHandle,
  subtract,
  waypointOffsets,
  type AnchorEntityHint,
  type Box,
  type RouteChoice,
} from './routing'

export const CanvasDetailZoom = createContext<number | undefined>(undefined)

function useOverviewZoom(threshold = 0.45) {
  const override = useContext(CanvasDetailZoom)
  return useStore(state => (override ?? state.transform[2]) < threshold)
}

function useShowBody(
  fontSize: number,
  presentation: PresentationMode,
  selected: boolean,
  focused: boolean,
) {
  const override = useContext(CanvasDetailZoom)
  return useStore(state => shouldShowBody(override ?? state.transform[2], fontSize, presentation, selected, focused))
}

export type ResizeHandler = (
  pos: Point,
  size: Size,
  finish?: boolean,
  cancel?: boolean,
  sizingMode?: 'fixed-width' | 'manual',
) => void
export type LineBodyDragHandler = (delta: Point, finish?: boolean, cancel?: boolean) => void
export type EndpointDragHandler = (
  handle: 'start' | 'end',
  pointer: Point,
  altKey: boolean,
  finish?: boolean,
  cancel?: boolean,
) => void

export type Card = Node<{
  entity?: MindmapEntity
  title: string
  tone: string
  color?: string
  size?: Size
  overflow?: boolean
  count: number
  total: number
  collapsed: boolean
  toggle: () => void
  dim: boolean
  focused: boolean
  resize?: ResizeHandler
  actions?: { add: (where: 'child' | 'above' | 'below') => void; reparent: (parent?: string) => void }
}, 'card'>

export type SemanticNodeData = Node<{
  entity: import('./entities').SemanticEntity
  position: Point
  size: Size
  dim: boolean
  focused: boolean
  resize?: ResizeHandler
  edit?: () => void
  progress?: { done: number; total: number }
  foreignKeyPorts?: ReadonlySet<string>
}, 'semantic'>

export type Ink = Node<{ stroke: FreehandEntity; dim: boolean }, 'ink'>

export type ShapeNodeData = Node<{
  entity: ShapeEntity
  size: Size
  dim: boolean
  focused: boolean
  resize?: ResizeHandler
}, 'shape'>

export type TextNodeData = Node<{
  entity: TextEntity
  size: Size
  dim: boolean
  focused: boolean
  resize?: ResizeHandler
}, 'text'>

export type StickyNodeData = Node<{
  entity: StickyEntity
  size: Size
  dim: boolean
  focused: boolean
  resize?: ResizeHandler
}, 'sticky'>

export type IconNodeData = Node<{
  entity: IconEntity
  size: Size
  dim: boolean
  focused: boolean
  resize?: ResizeHandler
}, 'icon'>

export type ContainerNodeData = Node<{
  entity: ContainerEntity
  size: Size
  dim: boolean
  focused: boolean
  dropTarget?: boolean
  activeGroup?: boolean
  resize?: ResizeHandler
}, 'container'>

export type WorkspaceNode =
  | Card
  | Ink
  | ShapeNodeData
  | TextNodeData
  | StickyNodeData
  | IconNodeData
  | ContainerNodeData
  | SemanticNodeData

export type ConnectorEdgeData = {
  connector: ConnectorSnapshot
  sourceId?: string
  targetId?: string
  sourceEntity?: AnchorEntityHint
  targetEntity?: AnchorEntityHint
  open: boolean
  select: (additive?: boolean) => void
  dim: boolean
  focused: boolean
  selected?: boolean
  proxy: boolean
  editing: boolean
  editable: boolean
  source: Box
  target: Box
  lane: number
  obstacles: Box[]
  labelsBoxes?: Box[]
  choice?: RouteChoice
  computed: ReturnType<typeof routeConnector>
  update: (geometry: Geometry) => void
  updateRoute?: (mode: ConnectorRoutingMode, route: NonNullable<Geometry['route']>) => void
  insertBend?: (point: Point) => void
  moveBody?: LineBodyDragHandler
  dragEndpoint?: EndpointDragHandler
}

export type WorkspaceEdge = Edge<ConnectorEdgeData, 'relationship'> & { type: 'relationship' }
export type LineEdge = Edge<ConnectorEdgeData, 'connector-line'> & { type: 'connector-line' }

export type HierarchyEdge = Edge<{
  title: string
  path: string
  label: Point
  focused: boolean
  edit: () => void
}, 'hierarchy'> & { type: 'hierarchy' }

export function strokeDashArray(pattern: StrokePattern): string | undefined {
  switch (pattern) {
    case 'solid': return undefined
    case 'dashed': return '7 6'
    case 'dotted': return '1 6'
    case 'dash-dot': return '10 5 2 5'
  }
}

export function markerIdFor(prefix: string, marker: EndpointMarker, color: string, opacity: number) {
  return `${prefix}-${marker}-${color.slice(1).toLowerCase()}-${Math.round(opacity * 100)}`
}

export function MarkerSvgDef({
  id,
  marker,
  color,
  opacity = 1,
}: {
  id: string
  marker: EndpointMarker
  color: string
  opacity?: number
}) {
  if (marker === 'none') return null
  const erd = marker.startsWith('erd-')
  const refX = erd ? 12 :
    marker === 'filled-arrow' ? 10
      : marker === 'arrow' || marker === 'triangle' ? 10.5
        : marker === 'diamond' || marker === 'filled-diamond' || marker === 'crow-foot' ? 11
          : marker === 'bar' ? 9
            : 9.5

  return <marker
    id={id}
    viewBox="0 0 12 12"
    refX={refX}
    refY="6"
    markerWidth="11"
    markerHeight="11"
    markerUnits="userSpaceOnUse"
    orient="auto-start-reverse"
  >
    {marker === 'filled-arrow' && <path d="M 1 1.5 L 10.5 6 L 1 10.5 Z" fill={color} fillOpacity={opacity} />}
    {marker === 'arrow' && (
      <path d="M 2 2 L 10.5 6 L 2 10" fill="none" stroke={color} strokeOpacity={opacity} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    )}
    {marker === 'triangle' && (
      <path d="M 1.5 1.5 L 10.5 6 L 1.5 10.5 Z" fill="var(--canvas-marker-hollow)" stroke={color} strokeOpacity={opacity} strokeWidth="1.6" strokeLinejoin="round" />
    )}
    {marker === 'diamond' && (
      <path d="M 1 6 L 6 2 L 11 6 L 6 10 Z" fill="var(--canvas-marker-hollow)" stroke={color} strokeOpacity={opacity} strokeWidth="1.5" strokeLinejoin="round" />
    )}
    {marker === 'filled-diamond' && (
      <path d="M 1 6 L 6 2 L 11 6 L 6 10 Z" fill={color} fillOpacity={opacity} />
    )}
    {marker === 'circle' && (
      <circle cx="6" cy="6" r="3.4" fill="var(--canvas-marker-hollow)" stroke={color} strokeOpacity={opacity} strokeWidth="1.6" />
    )}
    {marker === 'filled-circle' && (
      <circle cx="6" cy="6" r="3.8" fill={color} fillOpacity={opacity} />
    )}
    {marker === 'bar' && (
      <path d="M 8.5 1.5 L 8.5 10.5" fill="none" stroke={color} strokeOpacity={opacity} strokeWidth="2" strokeLinecap="round" />
    )}
    {erd && <g fill="none" stroke={color} strokeOpacity={opacity} strokeWidth="1.3">
      {marker.includes('zero')
        ? <circle cx="3" cy="6" r="2.2" fill="var(--canvas-marker-hollow)" />
        : <path d="M 4 2 V 10" />}
      {marker.endsWith('many')
        ? <path d="M 6 6 L 12 2 M 6 6 L 12 10 M 6 6 H 12" />
        : <path d="M 9 2 V 10 M 6 6 H 12" />}
    </g>}
    {marker === 'crow-foot' && (
      <path d="M 11 1.5 L 4 6 L 11 10.5 M 11 6 L 2 6" fill="none" stroke={color} strokeOpacity={opacity} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    )}
  </marker>
}

function fontFamilyCss(family: 'sans' | 'serif' | 'mono') {
  if (family === 'serif') return 'Georgia, "Times New Roman", serif'
  if (family === 'mono') return '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace'
  return 'Inter, system-ui, sans-serif'
}

type Corner = 'nw' | 'ne' | 'sw' | 'se' | 'e' | 'w'

function shouldShowBody(
  zoom: number,
  fontSize: number,
  presentation: PresentationMode,
  selected: boolean,
  focused: boolean,
): boolean {
  if (presentation === 'compact') return false
  if (selected || focused || presentation === 'expanded') return true
  return fontSize * zoom >= 5.5
}

const RichContent = memo(function RichContent({ source, className }: { source: string; className?: string }) {
  const html = useMemo(() => renderNotes(source), [source])
  return <div className={`node-rich-content ${className ?? ''}`} dangerouslySetInnerHTML={{ __html: html }} />
})

function ResizeGrips({
  kind,
  position,
  size,
  aspectLocked,
  resize,
}: {
  kind: 'mindmap' | 'shape' | 'text' | 'sticky' | 'icon' | 'container' | 'semantic'
  position: Point
  size: Size
  aspectLocked?: boolean
  resize: ResizeHandler
}) {
  const flow = useReactFlow()
  const gesture = useRef<{
    pointer: number
    corner: Corner
    startMouse: Point
    originPos: Point
    originSize: Size
    lastPos: Point
    lastSize: Size
    moved: boolean
  } | null>(null)

  useEffect(() => {
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !gesture.current) return
      const active = gesture.current
      gesture.current = null
      resize(active.originPos, active.originSize, false, true)
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener('keydown', cancel, true)
    return () => window.removeEventListener('keydown', cancel, true)
  }, [resize])

  const compute = (corner: Corner, delta: Point, originPos: Point, originSize: Size) => {
    let rawW = originSize.width
    let rawH = originSize.height
    if (corner === 'se' || corner === 'ne' || corner === 'e') rawW += delta.x
    else rawW -= delta.x
    if (corner === 'e' || corner === 'w') rawH = originSize.height
    else if (corner === 'se' || corner === 'sw') rawH += delta.y
    else rawH -= delta.y

    const clamped = clampResize(kind, { width: rawW, height: rawH }, aspectLocked)
    const nextPos = {
      x: corner === 'nw' || corner === 'sw' || corner === 'w' ? originPos.x + (originSize.width - clamped.width) : originPos.x,
      y: corner === 'nw' || corner === 'ne' ? originPos.y + (originSize.height - clamped.height) : originPos.y,
    }
    return { nextPos, clamped }
  }

  const handles: Corner[] = !aspectLocked && (kind === 'mindmap' || kind === 'shape' || kind === 'text' || kind === 'sticky')
    ? ['nw', 'ne', 'sw', 'se', 'e', 'w']
    : ['nw', 'ne', 'sw', 'se']

  return <>
    {handles.map(corner => (
      <button
        key={corner}
        type="button"
        className={`resize-grip resize-grip-${corner} nodrag nopan`}
        aria-label={`Resize ${corner.toUpperCase()}`}
        onPointerDown={event => {
          if (event.button !== 0 || gesture.current) return
          event.stopPropagation()
          event.currentTarget.setPointerCapture(event.pointerId)
          gesture.current = {
            pointer: event.pointerId,
            corner,
            startMouse: flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }),
            originPos: position,
            originSize: size,
            lastPos: position,
            lastSize: size,
            moved: false,
          }
        }}
        onPointerMove={event => {
          const active = gesture.current
          if (!active || active.pointer !== event.pointerId) return
          const cur = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })
          const delta = subtract(cur, active.startMouse)
          if (!active.moved && Math.hypot(delta.x, delta.y) * flow.getZoom() < 2) return
          active.moved = true
          const { nextPos, clamped } = compute(active.corner, delta, active.originPos, active.originSize)
          active.lastPos = nextPos
          active.lastSize = clamped
          const sizingMode = active.corner === 'e' || active.corner === 'w' ? 'fixed-width' : 'manual'
          resize(nextPos, clamped, false, false, sizingMode)
        }}
        onPointerUp={event => {
          const active = gesture.current
          if (!active || active.pointer !== event.pointerId) return
          gesture.current = null
          const sizingMode = active.corner === 'e' || active.corner === 'w' ? 'fixed-width' : 'manual'
          if (active.moved) resize(active.lastPos, active.lastSize, true, false, sizingMode)
          else resize(active.originPos, active.originSize, false, true)
        }}
        onPointerCancel={event => {
          const active = gesture.current
          if (!active || active.pointer !== event.pointerId) return
          gesture.current = null
          resize(active.originPos, active.originSize, false, true)
        }}
      />
    ))}
  </>
}

function ParentGrip({ title, connect }: { title: string; connect: (id?: string) => void }) {
  const flow = useReactFlow()
  const gesture = useRef<{ pointer: number; x: number; y: number; moved: boolean } | null>(null)
  const [end, setEnd] = useState<Point>()
  const finish = (event: ReactPointer<HTMLButtonElement>, cancelled = false) => {
    if (gesture.current?.pointer !== event.pointerId) return
    const moved = gesture.current.moved
    gesture.current = null
    setEnd(undefined)
    if (!moved || cancelled) return
    const hit = document.elementsFromPoint(event.clientX, event.clientY)
      .map(element => element.closest('.react-flow__node-card')).find(Boolean)
    const parent = hit?.getAttribute('data-id')
    if (parent) connect(parent)
  }
  return <button className="node-action parent-grip nodrag nopan" aria-label={`Change parent of ${title}`}
    title="Drag to a new parent, or click to choose one"
    onClick={event => {
      event.stopPropagation()
      if (event.detail === 0) connect()
    }}
    onPointerDown={event => {
      if (event.button !== 0) return
      event.stopPropagation()
      event.currentTarget.setPointerCapture(event.pointerId)
      const box = event.currentTarget.getBoundingClientRect()
      gesture.current = { pointer: event.pointerId, x: box.x + box.width / 2, y: box.y + box.height / 2, moved: false }
    }}
    onPointerMove={event => {
      const active = gesture.current
      if (!active || active.pointer !== event.pointerId) return
      const x = event.clientX - active.x, y = event.clientY - active.y
      active.moved ||= Math.hypot(x, y) > 6
      if (active.moved) setEnd({ x: x / flow.getZoom(), y: y / flow.getZoom() })
    }}
    onPointerUp={event => {
      const click = gesture.current?.pointer === event.pointerId && !gesture.current.moved
      finish(event)
      if (click) connect()
    }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !gesture.current) return
      event.preventDefault()
      const { pointer } = gesture.current
      gesture.current = null
      setEnd(undefined)
      if (event.currentTarget.hasPointerCapture(pointer)) event.currentTarget.releasePointerCapture(pointer)
    }}
    onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)}>
    <GitFork size={12} />
    {end && <svg className="parent-guide" width="1" height="1" aria-hidden="true">
      <line x1={0} y1={0} x2={end.x} y2={end.y} />
    </svg>}
  </button>
}

export function CardNode({ data, selected }: NodeProps<Card>) {
  const theme = useResolvedTheme()
  const [near, setNear] = useState(false)
  const [keyboard, setKeyboard] = useState(false)
  const entity = data.entity
  const presentation = entity ? getEffectivePresentation(entity) : 'standard'
  const typo = entity ? getEntityTypography(entity) : { fontSize: 13, fontFamily: 'sans' as const, fontWeight: 'semibold' as const, lineHeight: 1.38, padding: 12 }
  const showBody = useShowBody(Math.max(11, typo.fontSize - 1), presentation, Boolean(selected), data.focused)
  const bodySource = entity && presentation !== 'compact'
    ? [entity.body, presentation === 'expanded' ? entity.notes : undefined].filter(s => s && s.trim()).join('\n\n')
    : ''
  const isRichCard = Boolean(entity?.body || entity?.category || entity?.sizing || entity?.size || data.title.includes('\n'))
  const toneKey = (data.tone === 'blue' || data.tone === 'purple' || data.tone === 'green' || data.tone === 'amber') ? data.tone : undefined
  const toneTokens = !data.color && toneKey ? getToneTokens(toneKey, theme) : undefined
  const cardAccent = data.color
    ? adaptCanvasColor(data.color, theme)
    : toneTokens?.accent
  const cardSurfaceStyle = toneTokens
    ? { '--card-surface': toneTokens.surface, '--card-border': toneTokens.border } as CSSProperties
    : undefined

  return <div onPointerEnter={() => setNear(true)} onPointerLeave={() => setNear(false)}
    onFocus={() => setKeyboard(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setKeyboard(false) }}
    data-tone={toneKey}
    style={{
      ...cardSurfaceStyle,
      ...(cardAccent ? { '--accent': cardAccent } as CSSProperties : {}),
      padding: isRichCard ? `8px ${typo.padding}px` : undefined,
      textAlign: entity?.textStyle?.textAlign ?? 'left',
      fontFamily: fontFamilyCss(typo.fontFamily),
    }}
    className={`card ${isRichCard ? 'card-rich' : ''} ${selected || data.focused ? 'active' : ''} ${data.dim ? 'dim' : ''}`}>
    {entity?.category && <span className="node-category">{entity.category}</span>}
    <span className="card-title" style={{ fontSize: typo.fontSize, fontWeight: typo.fontWeight, lineHeight: typo.lineHeight }}>
      {data.title}
    </span>
    {bodySource && showBody && <RichContent source={bodySource} className="card-body" />}
    {data.overflow && <span className="node-overflow-badge" title="Content overflows current manual size">Overflow</span>}
    {data.actions && (near || keyboard || selected || data.focused) && <>
      <ParentGrip title={data.title} connect={data.actions.reparent} />
      {(['child', 'above', 'below'] as const).map(where => {
        const label = where === 'child' ? 'Add child' : `Add sibling ${where}`
        return <button key={where} className={`node-action add-${where} nodrag nopan`} title={label}
          aria-label={`${label} for ${data.title}`} onClick={event => { event.stopPropagation(); data.actions?.add(where) }}>
          <Plus size={12} />
        </button>
      })}
    </>}
    {selected && data.resize && entity && (
      <ResizeGrips kind="mindmap" position={entity.position} size={data.size ?? { width: 178, height: 48 }} resize={data.resize} />
    )}
    {data.count > 0 && <button className="branch nodrag nopan" onClick={event => { event.stopPropagation(); data.toggle() }}
      title={`${data.count} direct children / ${data.total} total descendants`}
      aria-expanded={!data.collapsed} aria-label={`${data.collapsed ? 'Expand' : 'Collapse'} ${data.title}, ${data.count}/${data.total}`}>
      {data.collapsed ? <Plus size={12} /> : <Minus size={12} />}{data.count}/{data.total}
    </button>}
  </div>
}

export function ShapeNode({ data, selected }: NodeProps<ShapeNodeData>) {
  const theme = useResolvedTheme()
  const palette = CANVAS_THEME_PALETTES[theme]
  const { entity, size, dim, focused, resize } = data
  const { style } = entity
  const { width, height } = size
  const strokeW = style.borderWidth
  const focusedOnly = focused && !selected
  const fill = resolveThemeColor(style.fill, palette.shapeFill, theme)
  const borderColor = resolveThemeColor(style.borderColor, palette.shapeStroke, theme)
  const activeStroke = focusedOnly ? palette.accent : borderColor
  const activeStrokeW = focusedOnly ? strokeW + 0.75 : strokeW
  const pad = Math.max(1, activeStrokeW / 2)
  const innerW = Math.max(2, width - pad * 2)
  const innerH = Math.max(2, height - pad * 2)
  const dash = strokeDashArray(style.borderPattern)
  const radius = Math.min(style.cornerRadius ?? (entity.shape === 'rounded-rectangle' ? 18 : 4), innerW / 2, innerH / 2)
  const capRy = Math.min(height * 0.22, 16)

  return <div
    className={`entity-box shape-node ${selected ? 'active' : ''} ${focusedOnly ? 'is-focused' : ''} ${dim ? 'dim' : ''}`}
    style={{ width, height }}
  >
    <svg className="shape-svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {(entity.shape === 'rectangle' || entity.shape === 'rounded-rectangle') && (
        <rect
          x={pad}
          y={pad}
          width={innerW}
          height={innerH}
          rx={entity.shape === 'rounded-rectangle' ? radius : Math.min(4, radius)}
          fill={fill}
          stroke={activeStroke}
          strokeWidth={activeStrokeW}
          strokeDasharray={dash}
        />
      )}
      {entity.shape === 'ellipse' && (
        <ellipse
          cx={width / 2}
          cy={height / 2}
          rx={innerW / 2}
          ry={innerH / 2}
          fill={fill}
          stroke={activeStroke}
          strokeWidth={activeStrokeW}
          strokeDasharray={dash}
        />
      )}
      {entity.shape === 'circle' && (
        <circle
          cx={width / 2}
          cy={height / 2}
          r={Math.min(innerW, innerH) / 2}
          fill={fill}
          stroke={activeStroke}
          strokeWidth={activeStrokeW}
          strokeDasharray={dash}
        />
      )}
      {entity.shape === 'diamond' && (
        <polygon
          points={`${width / 2},${pad} ${width - pad},${height / 2} ${width / 2},${height - pad} ${pad},${height / 2}`}
          fill={fill}
          stroke={activeStroke}
          strokeWidth={activeStrokeW}
          strokeDasharray={dash}
          strokeLinejoin="round"
        />
      )}
      {entity.shape === 'cylinder' && <>
        <path
          d={`M ${pad} ${pad + capRy} L ${pad} ${height - pad - capRy} A ${innerW / 2} ${capRy} 0 0 0 ${width - pad} ${height - pad - capRy} L ${width - pad} ${pad + capRy} Z`}
          fill={fill}
          stroke={activeStroke}
          strokeWidth={activeStrokeW}
          strokeDasharray={dash}
        />
        <ellipse
          cx={width / 2}
          cy={pad + capRy}
          rx={innerW / 2}
          ry={capRy}
          fill={fill}
          stroke={activeStroke}
          strokeWidth={activeStrokeW}
          strokeDasharray={dash}
        />
      </>}
    </svg>
    {(entity.text || entity.body || entity.category || (getEffectivePresentation(entity) === 'expanded' && entity.notes)) && (
      <ShapeTextContent entity={entity} width={width} height={height} capRy={capRy} selected={Boolean(selected)} focused={focused} resolvedFill={fill} />
    )}
    {selected && resize && (
      <ResizeGrips kind="shape" position={entity.position} size={size} aspectLocked={entity.shape === 'circle'} resize={resize} />
    )}
  </div>
}

function ShapeTextContent({
  entity,
  width,
  height,
  capRy,
  selected,
  focused,
  resolvedFill,
}: {
  entity: ShapeEntity
  width: number
  height: number
  capRy: number
  selected: boolean
  focused: boolean
  resolvedFill: string
}) {
  const theme = useResolvedTheme()
  const palette = CANVAS_THEME_PALETTES[theme]
  const { style } = entity
  const textColor = resolveThemeTextColor(style.textColor, palette.shapeText, theme, resolvedFill)
  const presentation = getEffectivePresentation(entity)
  const showBody = useShowBody(Math.max(11, style.fontSize - 1), presentation, selected, focused)
  const bodySource = presentation !== 'compact'
    ? [entity.body, presentation === 'expanded' ? entity.notes : undefined].filter(s => s && s.trim()).join('\n\n')
    : ''
  const factors = getShapeInteriorFactors(entity.shape)
  const horizInset = factors.widthFactor < 1 ? Math.round((width * (1 - factors.widthFactor)) / 2) : (style.padding ?? 12)
  const vertInset = factors.heightFactor < 1 ? Math.round((height * (1 - factors.heightFactor)) / 2) : (style.padding ?? 8)

  return (
    <div
      className="entity-text shape-text"
      style={{
        color: textColor,
        fontSize: style.fontSize,
        fontFamily: fontFamilyCss(style.fontFamily),
        fontWeight: style.fontWeight,
        textAlign: style.textAlign,
        lineHeight: style.lineHeight ?? 1.38,
        alignItems: bodySource ? 'flex-start' : 'center',
        justifyContent: style.textAlign === 'left' ? 'flex-start' : style.textAlign === 'right' ? 'flex-end' : 'center',
        paddingLeft: horizInset,
        paddingRight: horizInset,
        paddingTop: entity.shape === 'cylinder' ? Math.max(vertInset, Math.round(capRy * 2 + 10)) : vertInset,
        paddingBottom: vertInset,
      }}
    >
      <div className="shape-text-inner">
        {entity.category && <span className="node-category">{entity.category}</span>}
        {entity.text && <div className="entity-multiline shape-title">{entity.text}</div>}
        {bodySource && showBody && <RichContent source={bodySource} className="shape-body" />}
      </div>
    </div>
  )
}

export function TextNode({ data, selected }: NodeProps<TextNodeData>) {
  const theme = useResolvedTheme()
  const palette = CANVAS_THEME_PALETTES[theme]
  const { entity, size, dim, focused, resize } = data
  const { style } = entity
  const isMarkdown = entity.contentFormat === 'markdown'
  const textColor = resolveCanvasInkColor(style.textColor, palette.text, theme)
  return <div
    className={`entity-box text-entity ${selected || focused ? 'active' : ''} ${dim ? 'dim' : ''}`}
    style={{
      width: size.width,
      height: size.height,
      color: textColor,
      fontSize: style.fontSize,
      fontFamily: fontFamilyCss(style.fontFamily),
      fontWeight: style.fontWeight,
      textAlign: style.textAlign,
      lineHeight: style.lineHeight ?? 1.4,
      padding: style.padding ?? 6,
    }}
  >
    {isMarkdown ? <RichContent source={entity.content} /> : <span className="entity-multiline">{entity.content}</span>}
    {selected && resize && (
      <ResizeGrips kind="text" position={entity.position} size={size} resize={resize} />
    )}
  </div>
}

export function StickyNode({ data, selected }: NodeProps<StickyNodeData>) {
  const theme = useResolvedTheme()
  const palette = CANVAS_THEME_PALETTES[theme]
  const { entity, size, dim, focused, resize } = data
  const { style } = entity
  const presentation = getEffectivePresentation(entity)
  const showBody = useShowBody(Math.max(11, style.fontSize - 1), presentation, Boolean(selected), focused)
  const bodySource = presentation !== 'compact'
    ? [entity.body, presentation === 'expanded' ? entity.notes : undefined].filter(s => s && s.trim()).join('\n\n')
    : ''
  const isMarkdown = entity.contentFormat === 'markdown'
  const bg = resolveThemeColor(style.backgroundColor, palette.stickyFill, theme)
  const textColor = resolveThemeTextColor(style.textColor, palette.stickyText, theme, bg)

  return <div
    className={`entity-box sticky-entity ${selected || focused ? 'active' : ''} ${dim ? 'dim' : ''}`}
    style={{
      width: size.width,
      height: size.height,
      backgroundColor: bg,
      color: textColor,
      fontSize: style.fontSize,
      fontFamily: fontFamilyCss(style.fontFamily),
      fontWeight: style.fontWeight,
      textAlign: style.textAlign,
      lineHeight: style.lineHeight ?? 1.42,
      padding: style.padding ?? 12,
    }}
  >
    <div className="sticky-inner">
      {entity.category && <span className="node-category">{entity.category}</span>}
      {isMarkdown ? <RichContent source={entity.content} /> : <span className="entity-multiline">{entity.content}</span>}
      {bodySource && showBody && <RichContent source={bodySource} className="sticky-body" />}
    </div>
    {selected && resize && (
      <ResizeGrips kind="sticky" position={entity.position} size={size} resize={resize} />
    )}
  </div>
}

export function IconNode({ data, selected }: NodeProps<IconNodeData>) {
  const theme = useResolvedTheme()
  const palette = CANVAS_THEME_PALETTES[theme]
  const { entity, size, dim, focused, resize } = data
  const Icon = ICONS[entity.icon]
  const glyphSize = Math.max(18, Math.round(Math.min(size.width, size.height) * 0.64))
  const iconColor = resolveCanvasInkColor(entity.color, palette.iconColor, theme)
  return <div
    className={`entity-box icon-entity ${selected || focused ? 'active' : ''} ${dim ? 'dim' : ''}`}
    style={{ width: size.width, height: size.height }}
  >
    <div className="icon-glyph" style={{ color: iconColor }}>
      <Icon size={glyphSize} color={iconColor} strokeWidth={1.75} />
    </div>
    {entity.label && <span className="icon-caption">{entity.label}</span>}
    {selected && resize && (
      <ResizeGrips kind="icon" position={entity.position} size={size} aspectLocked resize={resize} />
    )}
  </div>
}

export function ContainerNode({ data, selected }: NodeProps<ContainerNodeData>) {
  const theme = useResolvedTheme()
  const palette = CANVAS_THEME_PALETTES[theme]
  const { entity, size, dim, focused, dropTarget, activeGroup, resize } = data
  const { style } = entity
  const dash = strokeDashArray(style.borderPattern)
  const focusedOnly = focused && !selected
  const fill = style.fill === '#00000000' ? style.fill : resolveThemeColor(style.fill, palette.containerFill, theme)
  const borderColor = resolveThemeColor(style.borderColor, palette.containerStroke, theme)
  const titleColor = resolveThemeTextColor(style.titleColor, palette.containerTitle, theme, fill === '#00000000' ? palette.background : fill)
  return <div
    className={`entity-box container-entity ${selected ? 'active' : ''} ${focusedOnly ? 'is-focused' : ''} ${dropTarget ? 'drop-target' : ''} ${activeGroup ? 'active-group' : ''} ${dim ? 'dim' : ''}`}
    style={{ width: size.width, height: size.height }}
  >
    <svg className="shape-svg" width={size.width} height={size.height} aria-hidden="true">
      <rect
        x={style.borderWidth / 2}
        y={style.borderWidth / 2}
        width={Math.max(4, size.width - style.borderWidth)}
        height={Math.max(4, size.height - style.borderWidth)}
        rx={style.cornerRadius}
        fill={fill}
        fillOpacity={dropTarget ? 0.8 : 0.62}
        stroke={dropTarget || activeGroup ? 'var(--canvas-group-active)' : focusedOnly ? palette.accent : borderColor}
        strokeWidth={dropTarget || focusedOnly || activeGroup ? style.borderWidth + 0.75 : style.borderWidth}
        strokeDasharray={dash}
      />
    </svg>
    <div className="container-header" style={{ color: titleColor }}>
      {entity.category && <span className="node-category">{entity.category}</span>}
      <div className="container-title">{entity.title}</div>
      {entity.body && (entity.presentation ?? 'standard') !== 'compact' && (
        <RichContent source={entity.body} className="container-body" />
      )}
    </div>
    {selected && resize && (
      <ResizeGrips kind="container" position={entity.position} size={size} resize={resize} />
    )}
  </div>
}

export const HierarchyLine = memo(function HierarchyLine({
  edge,
  showLabel,
  hovered = false,
}: {
  edge: HierarchyEdge
  showLabel: boolean
  hovered?: boolean
}) {
  const theme = useResolvedTheme()
  const palette = CANVAS_THEME_PALETTES[theme]
  const data = edge.data!
  const { x, y } = data.label
  const hasTitle = data.title.trim().length > 0
  const visible = (showLabel && hasTitle) || hovered
  const rawStroke = typeof edge.style?.stroke === 'string' ? edge.style.stroke : undefined
  const stroke = data.focused ? palette.accent : resolveCanvasInkColor(rawStroke, palette.hierarchyStroke, theme)
  const resolvedStyle = edge.style ? { ...edge.style, stroke } : { stroke }
  return <>
    <BaseEdge id={edge.id} path={data.path} style={resolvedStyle} />
    {visible && <EdgeLabelRenderer>
      <button className={`hierarchy-label nodrag nopan ${hasTitle ? '' : 'is-placeholder'}`} data-relation={edge.id}
        aria-label={`Edit child link label: ${data.title || 'Add label'}`}
        style={{ transform: `translate(${x}px,${y}px) translate(-50%, -50%)`, opacity: edge.style?.opacity }}
        onClick={data.edit}>{data.title || '+ Label'}</button>
    </EdgeLabelRenderer>}
  </>
})

export function inkPath(points: Point[]) {
  const polygon = getStroke(points.map(({ x, y }) => [x, y]), { size: 3.5, thinning: 0, last: true })
  return polygon.length ? 'M' + polygon.map(([x, y]) => `${x},${y}`).join('L') + 'Z' : ''
}

export function InkNode({ data, selected }: NodeProps<Ink>) {
  return <svg className={`ink ${selected ? 'selected-ink' : ''} ${data.dim ? 'dim' : ''}`}
    width={data.stroke.size.width} height={data.stroke.size.height} aria-label="Freehand stroke">
    <path d={inkPath(data.stroke.points)} />
  </svg>
}

export const RouteHandleContext = createContext<{
  selection: RouteSelection
  select: (selection: RouteSelection) => void
  drag: (active: boolean) => void
} | null>(null)

type PathGrip = { kind: 'segment' | 'corner'; index: number }
type Grip = 'control' | 'label' | 'note' | number | PathGrip
type RouteDraft = { geometry: Geometry; mode?: 'manual-orthogonal' | 'polyline'; point?: Point }

function placeClearPlaceholderLabel(
  anchor: Point,
  vertices: readonly Point[],
  segments: ReadonlyArray<{ start: Point; end: Point; orientation: 'horizontal' | 'vertical' | 'diagonal' }>,
  startPoint: Point,
  endPoint: Point,
  zoom: number,
): Point {
  const safeZoom = Math.max(0.25, zoom)
  const halfW = 38 / safeZoom
  const halfH = 14 / safeZoom
  const handleMargin = 18 / safeZoom
  const segMargin = 12 / safeZoom
  const stepX = halfW + 18 / safeZoom
  const stepY = halfH + 18 / safeZoom

  let nearestSeg: (typeof segments)[number] | undefined
  let nearestDist = Infinity
  for (const seg of segments) {
    const d = pointToSegmentDistance(anchor, seg.start, seg.end)
    if (d < nearestDist) {
      nearestDist = d
      nearestSeg = seg
    }
  }

  const preferHorizontalOffset = nearestSeg?.orientation === 'vertical'
  const candidates: Point[] = preferHorizontalOffset
    ? [
        { x: anchor.x + stepX, y: anchor.y },
        { x: anchor.x - stepX, y: anchor.y },
        { x: anchor.x + stepX, y: anchor.y - stepY * 0.7 },
        { x: anchor.x - stepX, y: anchor.y - stepY * 0.7 },
        { x: anchor.x + stepX, y: anchor.y + stepY * 0.7 },
        { x: anchor.x - stepX, y: anchor.y + stepY * 0.7 },
        { x: anchor.x, y: anchor.y - stepY },
        { x: anchor.x, y: anchor.y + stepY },
      ]
    : [
        { x: anchor.x, y: anchor.y - stepY },
        { x: anchor.x, y: anchor.y + stepY },
        { x: anchor.x + stepX, y: anchor.y - stepY },
        { x: anchor.x - stepX, y: anchor.y - stepY },
        { x: anchor.x + stepX, y: anchor.y + stepY },
        { x: anchor.x - stepX, y: anchor.y + stepY },
        { x: anchor.x + stepX, y: anchor.y },
        { x: anchor.x - stepX, y: anchor.y },
      ]

  const handles: Point[] = [
    startPoint,
    endPoint,
    ...vertices.slice(1, -1),
    ...segments.map(s => ({ x: (s.start.x + s.end.x) / 2, y: (s.start.y + s.end.y) / 2 })),
  ]

  const boxClearsPoint = (c: Point, p: Point, pad: number) =>
    Math.abs(p.x - c.x) >= halfW + pad || Math.abs(p.y - c.y) >= halfH + pad

  const scoreCandidate = (c: Point) => {
    let penalty = 0
    for (const h of handles) {
      if (!boxClearsPoint(c, h, handleMargin)) penalty += 100
    }
    for (const seg of segments) {
      const dist = pointToSegmentDistance(c, seg.start, seg.end)
      const clearance = seg.orientation === 'vertical' ? halfW + segMargin : seg.orientation === 'horizontal' ? halfH + segMargin : Math.hypot(halfW, halfH) * 0.6 + segMargin
      if (dist < clearance) penalty += (clearance - dist) * 10
    }
    const disp = Math.hypot(c.x - anchor.x, c.y - anchor.y) * 0.01
    return penalty + disp
  }

  let best = candidates[0]
  let bestScore = Infinity
  for (const c of candidates) {
    const score = scoreCandidate(c)
    if (score < bestScore) {
      bestScore = score
      best = c
      if (score < 1) break
    }
  }
  return best
}

export const ConnectorEdge = memo(function ConnectorEdge({ id, data, markerStart, markerEnd, showLabel, hovered = false }: {
  id: string; data: ConnectorEdgeData | undefined; markerStart?: string; markerEnd?: string; showLabel: boolean; hovered?: boolean
}) {
  const theme = useResolvedTheme()
  const palette = CANVAS_THEME_PALETTES[theme]
  const flow = useReactFlow()
  const handles = useContext(RouteHandleContext)
  const zoom = useStore(state => data?.editable && (data.focused || data.selected) ? state.transform[2] : 1)
  const [draft, setDraft] = useState<RouteDraft>()
  const [hoverSegment, setHoverSegment] = useState<number>()
  const suppressLabelClick = useRef(false)
  const drag = useRef<{
    pointer: number; grip: Grip; start: Point; origin: Point; detour: boolean
    moved: boolean; initial: ConnectorEdgeData; next?: RouteDraft
  } | null>(null)
  const bodyDrag = useRef<{ pointer: number; start: Point; last: Point; moved: boolean } | null>(null)
  const endpointDrag = useRef<{
    pointer: number
    handle: 'start' | 'end'
    startMouse: Point
    lastPointer: Point
    lastAlt: boolean
    moved: boolean
  } | null>(null)

  useEffect(() => {
    const cancel = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return
      let wasActive = false
      if (drag.current) {
        if (typeof drag.current.grip === 'object' && event instanceof KeyboardEvent) handles?.select(null)
        drag.current = null
        setDraft(undefined)
        handles?.drag(false)
        wasActive = true
      }
      if (bodyDrag.current) {
        bodyDrag.current = null
        data?.moveBody?.({ x: 0, y: 0 }, false, true)
        wasActive = true
      }
      if (endpointDrag.current) {
        const handle = endpointDrag.current.handle
        endpointDrag.current = null
        data?.dragEndpoint?.(handle, { x: 0, y: 0 }, false, false, true)
        wasActive = true
      }
      if (wasActive && event instanceof KeyboardEvent) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', cancel, true)
    return () => {
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', cancel, true)
    }
  }, [data, handles])

  if (!data) return null
  const { connector, dim, focused, selected } = data
  const original = data.computed
  const grip = drag.current?.grip
  const route = draft ? routeConnector({
    id: connector.id,
    sourceId: data.sourceId,
    targetId: data.targetId,
    source: data.source,
    target: data.target,
    sourceEntity: data.sourceEntity,
    targetEntity: data.targetEntity,
    sourceAnchor: connector.start.kind === 'entity' ? connector.start.anchor : undefined,
    targetAnchor: connector.end.kind === 'entity' ? connector.end.anchor : undefined,
    style: draft.mode ? { ...connector.style, routing: draft.mode } : connector.style,
    title: connector.title,
    labels: connector.labels,
    geometry: draft.geometry,
    lane: data.lane,
    proxy: data.proxy,
    obstacles: data.obstacles,
    labelsBoxes: data.labelsBoxes,
    choice: grip === 'label' || grip === 'note' ? original.choice : data.choice,
  }) : original
  const screen = (event: Pick<ReactPointer, 'clientX' | 'clientY'>) =>
    flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false })
  const snap = (point: Point) => flow.screenToFlowPosition(flow.flowToScreenPosition(point))
  const activeHighlight = focused || Boolean(selected)
  const canEdit = data.editable && !data.proxy
  const showPathGrips = activeHighlight && canEdit
  const mode = connector.routing
  const orthogonalHandles = mode === 'straight' || mode === 'orthogonal' || mode === 'elbow' || mode === 'manual-orthogonal'
  const explicit = mode === 'manual-orthogonal' || mode === 'polyline'
  const gripRoute = drag.current?.initial.computed ?? original
  const gripVertices = gripRoute.vertices
    ? orthogonalHandles && mode !== 'straight' ? normalizeRoute(gripRoute.vertices, true) : gripRoute.vertices
    : []
  const gripSegments = routeSegments(gripVertices).filter(segment => mode !== 'polyline' || segment.orientation !== 'diagonal')
  const begin = (event: ReactPointer, grip: Grip, origin: Point) => {
    if (event.button !== 0 || !canEdit || drag.current) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    suppressLabelClick.current = false
    if (typeof grip === 'object') handles?.select({ connectorId: id, kind: grip.kind === 'corner' ? 'vertex' : 'segment', index: grip.index })
    drag.current = { pointer: event.pointerId, grip, start: screen(event), origin, detour: event.shiftKey, moved: false, initial: data }
  }
  const move = (event: ReactPointer) => {
    const active = drag.current
    if (!active || active.pointer !== event.pointerId) return
    const delta = subtract(screen(event), active.start)
    if (!active.moved && Math.hypot(delta.x, delta.y) * flow.getZoom() < 3) return
    if (!active.moved && typeof active.grip === 'object') handles?.drag(true)
    active.moved = true
    if (active.grip === 'label') suppressLabelClick.current = true
    const unsnapped = { x: active.origin.x + delta.x, y: active.origin.y + delta.y }
    let next = typeof active.grip === 'object' ? snap(unsnapped) : unsnapped
    const geometry: Geometry = { ...connector.geometry }
    if (typeof active.grip === 'object') {
      const { kind, index } = active.grip
      const mode = active.initial.connector.routing === 'polyline' ? 'polyline' : 'manual-orthogonal'
      if (mode === 'manual-orthogonal' && !active.detour) {
        next = snapRouteHandle(gripVertices, index, next, 9 / zoom)
      }
      const vertices = kind === 'segment'
        ? moveRouteSegment(gripVertices, index, next, active.detour, mode === 'manual-orthogonal')
        : moveRouteCorner(gripVertices, index, next, mode === 'manual-orthogonal')
      if (vertices.length < 2 || vertices.length > 256) return
      delete geometry.control
      delete geometry.waypoints
      geometry.route = routeFrame(active.initial.computed, vertices)
      const segment = gripSegments.find(segment => segment.index === index)
      const handle = kind === 'segment' && segment
        ? { x: segment.orientation === 'horizontal' ? active.origin.x : next.x,
            y: segment.orientation === 'vertical' ? active.origin.y : next.y }
        : next
      active.next = { geometry, mode, point: handle }
      setDraft(active.next)
      return
    }
    if (typeof active.grip === 'number') {
      const waypoints = [...original.waypoints]
      waypoints[active.grip] = next
      geometry.waypoints = waypointOffsets(waypoints, data.source, data.target)
    } else {
      const base = { control: original.baseline, label: original.labelBase, note: original.noteBase }[active.grip]
      geometry[active.grip] = subtract(next, base)
    }
    active.next = { geometry }
    setDraft(active.next)
  }
  const end = (event: ReactPointer, cancel = false) => {
    if (drag.current?.pointer !== event.pointerId) return
    const { next, initial, grip, moved } = drag.current
    drag.current = null
    setDraft(undefined)
    if (moved && typeof grip === 'object') handles?.drag(false)
    if (cancel || !canEdit || !next || initial.connector.geometry !== connector.geometry ||
      initial.connector.routing !== connector.routing) return
    if (next.mode && next.geometry.route) data.updateRoute?.(next.mode, next.geometry.route)
    else data.update(next.geometry)
  }
  const handlers = (grip: Grip, origin: Point) => ({
    onPointerDown: (event: ReactPointer) => begin(event, grip, origin),
    onPointerMove: move, onPointerUp: (event: ReactPointer) => end(event),
    onPointerCancel: (event: ReactPointer) => end(event, true),
    onLostPointerCapture: (event: ReactPointer) => end(event, true),
  })

  const nearestSegment = (point: Point) => {
    let distance = 12 / zoom
    let closest: (typeof gripSegments)[number] | undefined
    for (const segment of gripSegments) {
      const next = pointToSegmentDistance(point, segment.start, segment.end)
      if (next < distance) { distance = next; closest = segment }
    }
    return closest
  }

  const bodyPointer = {
    onPointerDown: (event: ReactPointer<SVGPathElement>) => {
      if (event.button !== 0) return
      event.stopPropagation()
      if (showPathGrips && !event.altKey && (orthogonalHandles || mode === 'polyline')) {
        const point = screen(event)
        const segment = nearestSegment(point)
        if (segment) {
          const { start, orientation, index } = segment
          const origin = orientation === 'horizontal' ? { ...point, y: start.y }
            : orientation === 'vertical' ? { ...point, x: start.x } : point
          begin(event, { kind: 'segment', index }, origin)
          return
        }
      }
      if (!data.moveBody || connector.locked) {
        data.select(event.shiftKey)
        return
      }
      event.currentTarget.setPointerCapture(event.pointerId)
      const pt = screen(event)
      bodyDrag.current = { pointer: event.pointerId, start: pt, last: { x: 0, y: 0 }, moved: false }
    },
    onPointerMove: (event: ReactPointer<SVGPathElement>) => {
      if (drag.current) { move(event); return }
      const active = bodyDrag.current
      if (!active || active.pointer !== event.pointerId || !data.moveBody) return
      const cur = screen(event)
      const delta = subtract(cur, active.start)
      if (!active.moved && Math.hypot(delta.x, delta.y) * flow.getZoom() < 3) return
      active.moved = true
      active.last = delta
      data.moveBody(delta, false)
    },
    onPointerUp: (event: ReactPointer<SVGPathElement>) => {
      if (drag.current) { end(event, false); return }
      const active = bodyDrag.current
      if (!active || active.pointer !== event.pointerId) return
      bodyDrag.current = null
      if (active.moved && data.moveBody) {
        data.moveBody(active.last, true)
      } else {
        data.moveBody?.({ x: 0, y: 0 }, false, true)
        data.select(event.shiftKey)
      }
    },
    onPointerCancel: (event: ReactPointer<SVGPathElement>) => {
      if (drag.current) { end(event, true); return }
      const active = bodyDrag.current
      if (!active || active.pointer !== event.pointerId) return
      bodyDrag.current = null
      data.moveBody?.({ x: 0, y: 0 }, false, true)
    },
    onLostPointerCapture: (event: ReactPointer<SVGPathElement>) => {
      if (drag.current) { end(event, true); return }
      const active = bodyDrag.current
      if (!active || active.pointer !== event.pointerId) return
      bodyDrag.current = null
      data.moveBody?.({ x: 0, y: 0 }, false, true)
    },
  }

  const endpointHandlers = (handle: 'start' | 'end') => ({
    onPointerDown: (event: ReactPointer<HTMLButtonElement>) => {
      if (event.button !== 0 || !data.dragEndpoint || connector.locked || endpointDrag.current) return
      event.stopPropagation()
      event.currentTarget.setPointerCapture(event.pointerId)
      const pt = screen(event)
      endpointDrag.current = {
        pointer: event.pointerId,
        handle,
        startMouse: pt,
        lastPointer: pt,
        lastAlt: event.altKey,
        moved: false,
      }
    },
    onPointerMove: (event: ReactPointer<HTMLButtonElement>) => {
      const active = endpointDrag.current
      if (!active || active.pointer !== event.pointerId || !data.dragEndpoint) return
      const cur = screen(event)
      const delta = subtract(cur, active.startMouse)
      if (!active.moved && Math.hypot(delta.x, delta.y) * flow.getZoom() < 2) return
      active.moved = true
      active.lastPointer = cur
      active.lastAlt = event.altKey
      data.dragEndpoint(active.handle, cur, event.altKey, false)
    },
    onPointerUp: (event: ReactPointer<HTMLButtonElement>) => {
      const active = endpointDrag.current
      if (!active || active.pointer !== event.pointerId || !data.dragEndpoint) return
      endpointDrag.current = null
      if (active.moved) data.dragEndpoint(active.handle, active.lastPointer, active.lastAlt, true)
      else data.dragEndpoint(active.handle, active.startMouse, active.lastAlt, false, true)
    },
    onPointerCancel: (event: ReactPointer<HTMLButtonElement>) => {
      const active = endpointDrag.current
      if (!active || active.pointer !== event.pointerId || !data.dragEndpoint) return
      endpointDrag.current = null
      data.dragEndpoint(active.handle, active.startMouse, false, false, true)
    },
    onLostPointerCapture: (event: ReactPointer<HTMLButtonElement>) => {
      const active = endpointDrag.current
      if (!active || active.pointer !== event.pointerId || !data.dragEndpoint) return
      endpointDrag.current = null
      data.dragEndpoint(active.handle, active.startMouse, false, false, true)
    },
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation()
    },
  })

  const transform = (point: Point, y = '-50%') => ({ transform: `translate(${point.x}px,${point.y}px) translate(-50%, ${y})` })
  const selectedGrip = (kind: 'vertex' | 'segment', index: number) =>
    handles?.selection?.connectorId === id && handles.selection.kind === kind && handles.selection.index === index
  const handleTransform = (point: Point) => ({
    transform: `translate(${point.x}px,${point.y}px) scale(${1 / zoom}) translate(-50%,-50%)`,
  })
  const dash = strokeDashArray(connector.style.pattern)
  const opacity = (dim ? 0.27 : 1) * (connector.style.opacity ?? 1)
  const edgeColor = resolveCanvasInkColor(connector.style.color, palette.lineStroke, theme)
  const isLine = connector.representation === 'line'
  const showEndpointGrips = showPathGrips && !!data.dragEndpoint && connector.kind !== 'hierarchy'
  return <>
    <path
      d={route.path}
      fill="none"
      stroke="transparent"
      strokeWidth={Math.max(14, connector.style.width + 10)}
      vectorEffect="non-scaling-stroke"
      className="react-flow__edge-interaction"
      style={{ cursor: showPathGrips && hoverSegment !== undefined ? 'grab' : data.moveBody && !connector.locked ? 'move' : 'pointer' }}
      {...bodyPointer}
      onPointerMove={event => {
        bodyPointer.onPointerMove(event)
        if (!showPathGrips || drag.current || bodyDrag.current || !gripSegments.length) return
        setHoverSegment(nearestSegment(screen(event))?.index)
      }}
      onPointerLeave={() => setHoverSegment(undefined)}
      onClick={event => event.stopPropagation()}
      onDoubleClick={event => {
        if (!canEdit) return
        event.stopPropagation()
        data.insertBend?.(screen(event))
      }}
    />
    <BaseEdge id={id} path={route.path} interactionWidth={0} markerStart={markerStart} markerEnd={markerEnd} style={{
      stroke: edgeColor,
      strokeWidth: connector.style.width + (activeHighlight ? 1 : 0),
      strokeDasharray: dash,
      strokeLinecap: 'round',
      opacity,
      pointerEvents: 'none',
    }} />
    <EdgeLabelRenderer>
      {(() => {
        const hasTitle = connector.title.trim().length > 0
        const isRouteDragging = typeof grip === 'object'
        const bendSelected = handles?.selection?.connectorId === id
        const showMainLabel = hasTitle
          ? (showLabel || focused || hovered || drag.current?.grip === 'label')
          : ((focused && !bendSelected) || (hovered && data.proxy) || drag.current?.grip === 'label') && !isRouteDragging
        if (!showMainLabel) return null
        const labelPos = !hasTitle && showPathGrips
          ? placeClearPlaceholderLabel(route.label, gripVertices, gripSegments, route.startPoint, route.endPoint, zoom)
          : route.label
        return (
          <div data-relation={id} className={`edge-label nodrag nopan nowheel ${dim ? 'dim' : ''} ${isRouteDragging ? 'is-dragging-route' : ''} ${hasTitle ? '' : 'is-placeholder-label'}`} style={transform(labelPos)}>
            <button className={`edge-title ${activeHighlight ? 'edge-active' : ''} ${hasTitle ? '' : 'is-placeholder'}`} onClick={event => {
              if (!suppressLabelClick.current) data.select(event.shiftKey)
              suppressLabelClick.current = false
            }}
              style={{ '--accent': edgeColor } as CSSProperties}
              title={data.proxy ? 'Relationship to a hidden node' : 'Drag to move label along the line'}
              {...handlers('label', original.label)}>
              {connector.title || (isLine ? 'Line' : 'Add label')}{data.proxy ? ' · proxy' : ''}
            </button>
          </div>
        )
      })()}
      {(showLabel || data.editing || hovered) && route.extraLabels.map(({ label, position }) => (
        <div
          key={label.id}
          data-relation={id}
          className={`conn-extra-label conn-role-${label.role} nodrag nopan nowheel ${dim ? 'dim' : ''}`}
          style={transform(position)}
        >
          <span>{label.text}</span>
        </div>
      ))}
      {data.open && <div data-relation={id} className={`edge-note anchored-note nodrag nopan nowheel ${dim ? 'dim' : ''}`} style={transform(route.note, '0%')}>
        <button className="note-grip" title="Drag notes" aria-label="Drag notes" {...handlers('note', original.note)}>Notes</button>
        <div dangerouslySetInnerHTML={{ __html: renderNotes(connector.notes) }} />
      </div>}
      {data.editing && showPathGrips && !explicit && <>
        {!route.waypoints.length && <button data-relation={id} className="route-grip nodrag nopan"
          style={handleTransform(route.control)} aria-label="Curve control point" title="Drag to bend path" {...handlers('control', original.control)} />}
        {route.waypoints.map((point, index) => <button key={index} data-relation={id} data-waypoint={index}
          className="route-grip waypoint nodrag nopan" style={handleTransform(point)} aria-label={`Waypoint ${index + 1}`}
          title="Drag to move · right-click to remove" {...handlers(index, original.waypoints[index])} />)}
      </>}
      {showPathGrips && (orthogonalHandles || mode === 'polyline') && gripSegments.map(segment => {
        const { start, end, index, orientation } = segment
        const midpoint = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
        const active = typeof grip === 'object' && grip.kind === 'segment' && grip.index === index
        if (!active && Math.hypot(end.x - start.x, end.y - start.y) * zoom < 24) return null
        return <button key={index} type="button" data-relation={id} data-segment={index}
          className={`route-grip segment-grip ${orientation} ${selectedGrip('segment', index) ? 'is-selected' : ''} ${gripSegments.length > 1 && hoverSegment !== index ? 'is-secondary' : ''} nodrag nopan`}
          style={handleTransform(active && draft?.point ? draft.point : midpoint)}
          aria-label={`Move ${orientation === 'diagonal' ? 'straight' : orientation} segment ${index + 1}`}
          title="Drag segment · Shift-drag to add a detour" {...handlers({ kind: 'segment', index }, midpoint)} />
      })}
      {showPathGrips && explicit && gripVertices.slice(1, -1).map((point, i) => {
        const index = i + 1
        const active = typeof grip === 'object' && grip.kind === 'corner' && grip.index === index
        const distance = (other: Point) => Math.hypot(point.x - other.x, point.y - other.y) * zoom
        if (!active && !selectedGrip('vertex', index) && (
          distance(gripVertices[0]) < 12 || distance(gripVertices.at(-1)!) < 12 ||
          gripVertices.slice(1, index).some(other => distance(other) < 11)
        )) return null
        return <button key={index} type="button" data-relation={id} data-bend={index}
          className={`route-grip corner-grip ${selectedGrip('vertex', index) ? 'is-selected' : ''} nodrag nopan`}
          aria-pressed={selectedGrip('vertex', index)}
          onClick={event => {
            if (!event.detail) handles?.select({ connectorId: id, kind: 'vertex', index })
          }}
          style={handleTransform(active && draft?.point ? draft.point : point)}
          aria-label={`Move bend ${index}`} title="Drag bend · right-click to remove"
          {...handlers({ kind: 'corner', index }, point)} />
      })}
      {showEndpointGrips && <>
        <button
          type="button"
          data-relation={id}
          data-endpoint="start"
          className={`line-grip endpoint-grip nodrag nopan ${connector.start.kind === 'entity' ? 'is-attached' : ''}`}
          style={handleTransform(route.startPoint)}
          aria-label="Move line start"
          title={connector.start.kind === 'entity' ? 'Drag to move, reconnect, or detach start (Alt disables snap)' : 'Drag to move or attach start (Alt disables snap)'}
          {...endpointHandlers('start')}
        />
        <button
          type="button"
          data-relation={id}
          data-endpoint="end"
          className={`line-grip endpoint-grip nodrag nopan ${connector.end.kind === 'entity' ? 'is-attached' : ''}`}
          style={handleTransform(route.endPoint)}
          aria-label="Move line end"
          title={connector.end.kind === 'entity' ? 'Drag to move, reconnect, or detach end (Alt disables snap)' : 'Drag to move or attach end (Alt disables snap)'}
          {...endpointHandlers('end')}
        />
      </>}
    </EdgeLabelRenderer>
  </>
})

export const Relationship = ConnectorEdge

// Escape raw HTML and render links and images as inert text.
const escapeHtml = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const notesMarkdown = new Marked({
  async: false,
  renderer: {
    html: token => escapeHtml(token.text),
    link: ({ href, text }) => escapeHtml(text === href ? href : `${text} (${href})`),
    image: ({ href, text }) => escapeHtml(text ? `[${text}] (${href})` : href),
  },
})

export function renderNotes(source: string) {
  return notesMarkdown.parse(source, { async: false }) as string
}

function SemanticNode({ data, selected }: NodeProps<SemanticNodeData>) {
  const overview = useOverviewZoom(0.45)
  const focusedOnly = Boolean(data.focused && !selected)
  return (
    <div className={`semantic-node ${selected ? 'is-selected' : ''} ${focusedOnly ? 'is-focused' : ''} ${data.dim ? 'is-dim' : ''}`}>
      <SemanticCard entity={data.entity} overview={overview && !selected && !data.focused} edit={data.edit} progress={data.progress} foreignKeyPorts={data.foreignKeyPorts} />
      {selected && data.resize && <ResizeGrips kind="semantic" position={data.position} size={data.size} resize={data.resize} />}
    </div>
  )
}

export const nodeTypes = {
  semantic: SemanticNode,
  card: CardNode,
  ink: InkNode,
  shape: ShapeNode,
  text: TextNode,
  sticky: StickyNode,
  icon: IconNode,
  container: ContainerNode,
}
