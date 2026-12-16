import { memo, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointer } from 'react'
import {
  BaseEdge,
  EdgeLabelRenderer,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import { Marked } from 'marked'
import { GitFork, Minus, Plus } from 'lucide-react'
import { getStroke } from 'perfect-freehand'
import type {
  ContainerEntity,
  EndpointMarker,
  FreehandEntity,
  Geometry,
  IconEntity,
  LineEntity,
  Link,
  Point,
  ShapeEntity,
  Size,
  StickyEntity,
  StrokePattern,
  TextEntity,
} from './domain'
import { clampResize, getEntityBounds } from './geometry'
import { ICONS } from './icons'
import { routeRelationship, subtract, waypointOffsets, type Box, type RouteChoice } from './routing'

export type ResizeHandler = (pos: Point, size: Size, finish?: boolean, cancel?: boolean) => void
export type LineAdjustHandler = (start: Point, end: Point, finish?: boolean, cancel?: boolean) => void

export type Card = Node<{
  title: string
  tone: string
  color?: string
  count: number
  total: number
  collapsed: boolean
  toggle: () => void
  dim: boolean
  focused: boolean
  actions?: { add: (where: 'child' | 'above' | 'below') => void; reparent: (parent?: string) => void }
}, 'card'>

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
  resize?: ResizeHandler
}, 'container'>

export type LineNodeData = Node<{
  entity: LineEntity
  dim: boolean
  focused: boolean
  adjust?: LineAdjustHandler
}, 'line'>

export type WorkspaceNode =
  | Card
  | Ink
  | ShapeNodeData
  | TextNodeData
  | StickyNodeData
  | IconNodeData
  | ContainerNodeData
  | LineNodeData

export type WorkspaceEdge = Edge<{
  link: Link
  open: boolean
  select: () => void
  dim: boolean
  focused: boolean
  proxy: boolean
  editing: boolean
  source: Box
  target: Box
  lane: number
  obstacles: Box[]
  labels?: Box[]
  choice?: RouteChoice
  computed: ReturnType<typeof routeRelationship>
  update: (geometry: Geometry) => void
}, 'relationship'> & { type: 'relationship' }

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
  const refX =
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
      <path d="M 1.5 1.5 L 10.5 6 L 1.5 10.5 Z" fill="#101216" stroke={color} strokeOpacity={opacity} strokeWidth="1.6" strokeLinejoin="round" />
    )}
    {marker === 'diamond' && (
      <path d="M 1 6 L 6 2 L 11 6 L 6 10 Z" fill="#101216" stroke={color} strokeOpacity={opacity} strokeWidth="1.5" strokeLinejoin="round" />
    )}
    {marker === 'filled-diamond' && (
      <path d="M 1 6 L 6 2 L 11 6 L 6 10 Z" fill={color} fillOpacity={opacity} />
    )}
    {marker === 'circle' && (
      <circle cx="6" cy="6" r="3.4" fill="#101216" stroke={color} strokeOpacity={opacity} strokeWidth="1.6" />
    )}
    {marker === 'filled-circle' && (
      <circle cx="6" cy="6" r="3.8" fill={color} fillOpacity={opacity} />
    )}
    {marker === 'bar' && (
      <path d="M 8.5 1.5 L 8.5 10.5" fill="none" stroke={color} strokeOpacity={opacity} strokeWidth="2" strokeLinecap="round" />
    )}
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

type Corner = 'nw' | 'ne' | 'sw' | 'se'

function ResizeGrips({
  kind,
  position,
  size,
  aspectLocked,
  resize,
}: {
  kind: 'shape' | 'text' | 'sticky' | 'icon' | 'container'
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
    if (corner === 'se' || corner === 'ne') rawW += delta.x
    else rawW -= delta.x
    if (corner === 'se' || corner === 'sw') rawH += delta.y
    else rawH -= delta.y

    const clamped = clampResize(kind, { width: rawW, height: rawH }, aspectLocked)
    const nextPos = {
      x: corner === 'nw' || corner === 'sw' ? originPos.x + (originSize.width - clamped.width) : originPos.x,
      y: corner === 'nw' || corner === 'ne' ? originPos.y + (originSize.height - clamped.height) : originPos.y,
    }
    return { nextPos, clamped }
  }

  return <>
    {(['nw', 'ne', 'sw', 'se'] as const).map(corner => (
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
          resize(nextPos, clamped, false)
        }}
        onPointerUp={event => {
          const active = gesture.current
          if (!active || active.pointer !== event.pointerId) return
          gesture.current = null
          if (active.moved) resize(active.lastPos, active.lastSize, true)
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
  const [near, setNear] = useState(false)
  const [keyboard, setKeyboard] = useState(false)
  return <div onPointerEnter={() => setNear(true)} onPointerLeave={() => setNear(false)}
    onFocus={() => setKeyboard(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setKeyboard(false) }}
    style={data.color ? { '--accent': data.color } as CSSProperties : undefined} className={`card ${selected || data.focused ? 'active' : ''} ${data.dim ? 'dim' : ''}`}>
    <span className="card-title">{data.title}</span>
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
    {data.count > 0 && <button className="branch nodrag nopan" onClick={event => { event.stopPropagation(); data.toggle() }}
      title={`${data.count} direct children / ${data.total} total descendants`}
      aria-expanded={!data.collapsed} aria-label={`${data.collapsed ? 'Expand' : 'Collapse'} ${data.title}, ${data.count}/${data.total}`}>
      {data.collapsed ? <Plus size={12} /> : <Minus size={12} />}{data.count}/{data.total}
    </button>}
  </div>
}

export function ShapeNode({ data, selected }: NodeProps<ShapeNodeData>) {
  const { entity, size, dim, focused, resize } = data
  const { style } = entity
  const { width, height } = size
  const strokeW = style.borderWidth
  const focusedOnly = focused && !selected
  const activeStroke = focusedOnly ? '#7da5d4' : style.borderColor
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
          fill={style.fill}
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
          fill={style.fill}
          stroke={activeStroke}
          strokeWidth={activeStrokeW}
          strokeDasharray={dash}
        />
      )}
      {entity.shape === 'diamond' && (
        <polygon
          points={`${width / 2},${pad} ${width - pad},${height / 2} ${width / 2},${height - pad} ${pad},${height / 2}`}
          fill={style.fill}
          stroke={activeStroke}
          strokeWidth={activeStrokeW}
          strokeDasharray={dash}
          strokeLinejoin="round"
        />
      )}
      {entity.shape === 'cylinder' && <>
        <path
          d={`M ${pad} ${pad + capRy} L ${pad} ${height - pad - capRy} A ${innerW / 2} ${capRy} 0 0 0 ${width - pad} ${height - pad - capRy} L ${width - pad} ${pad + capRy} Z`}
          fill={style.fill}
          stroke={activeStroke}
          strokeWidth={activeStrokeW}
          strokeDasharray={dash}
        />
        <ellipse
          cx={width / 2}
          cy={pad + capRy}
          rx={innerW / 2}
          ry={capRy}
          fill={style.fill}
          stroke={activeStroke}
          strokeWidth={activeStrokeW}
          strokeDasharray={dash}
        />
      </>}
    </svg>
    {entity.text && (
      <div
        className="entity-text shape-text"
        style={{
          color: style.textColor,
          fontSize: style.fontSize,
          fontFamily: fontFamilyCss(style.fontFamily),
          fontWeight: style.fontWeight,
          textAlign: style.textAlign,
          justifyContent: style.textAlign === 'left' ? 'flex-start' : style.textAlign === 'right' ? 'flex-end' : 'center',
          paddingTop: entity.shape === 'cylinder' ? capRy + 6 : undefined,
        }}
      >
        <span>{entity.text}</span>
      </div>
    )}
    {selected && resize && (
      <ResizeGrips kind="shape" position={entity.position} size={size} resize={resize} />
    )}
  </div>
}

export function TextNode({ data, selected }: NodeProps<TextNodeData>) {
  const { entity, size, dim, focused, resize } = data
  const { style } = entity
  return <div
    className={`entity-box text-entity ${selected || focused ? 'active' : ''} ${dim ? 'dim' : ''}`}
    style={{
      width: size.width,
      height: size.height,
      color: style.textColor,
      fontSize: style.fontSize,
      fontFamily: fontFamilyCss(style.fontFamily),
      fontWeight: style.fontWeight,
      textAlign: style.textAlign,
    }}
  >
    <span className="entity-multiline">{entity.content}</span>
    {selected && resize && (
      <ResizeGrips kind="text" position={entity.position} size={size} resize={resize} />
    )}
  </div>
}

export function StickyNode({ data, selected }: NodeProps<StickyNodeData>) {
  const { entity, size, dim, focused, resize } = data
  const { style } = entity
  return <div
    className={`entity-box sticky-entity ${selected || focused ? 'active' : ''} ${dim ? 'dim' : ''}`}
    style={{
      width: size.width,
      height: size.height,
      backgroundColor: style.backgroundColor,
      color: style.textColor,
      fontSize: style.fontSize,
      fontFamily: fontFamilyCss(style.fontFamily),
      fontWeight: style.fontWeight,
      textAlign: style.textAlign,
    }}
  >
    <span className="entity-multiline">{entity.content}</span>
    {selected && resize && (
      <ResizeGrips kind="sticky" position={entity.position} size={size} resize={resize} />
    )}
  </div>
}

export function IconNode({ data, selected }: NodeProps<IconNodeData>) {
  const { entity, size, dim, focused, resize } = data
  const Icon = ICONS[entity.icon]
  const glyphSize = Math.max(18, Math.round(Math.min(size.width, size.height) * 0.64))
  return <div
    className={`entity-box icon-entity ${selected || focused ? 'active' : ''} ${dim ? 'dim' : ''}`}
    style={{ width: size.width, height: size.height }}
  >
    <div className="icon-glyph" style={{ color: entity.color }}>
      <Icon size={glyphSize} color={entity.color} strokeWidth={1.75} />
    </div>
    {entity.label && <span className="icon-caption">{entity.label}</span>}
    {selected && resize && (
      <ResizeGrips kind="icon" position={entity.position} size={size} aspectLocked resize={resize} />
    )}
  </div>
}

export function ContainerNode({ data, selected }: NodeProps<ContainerNodeData>) {
  const { entity, size, dim, focused, resize } = data
  const { style } = entity
  const dash = strokeDashArray(style.borderPattern)
  const focusedOnly = focused && !selected
  return <div
    className={`entity-box container-entity ${selected ? 'active' : ''} ${focusedOnly ? 'is-focused' : ''} ${dim ? 'dim' : ''}`}
    style={{ width: size.width, height: size.height }}
  >
    <svg className="shape-svg" width={size.width} height={size.height} aria-hidden="true">
      <rect
        x={style.borderWidth / 2}
        y={style.borderWidth / 2}
        width={Math.max(4, size.width - style.borderWidth)}
        height={Math.max(4, size.height - style.borderWidth)}
        rx={style.cornerRadius}
        fill={style.fill}
        fillOpacity={0.62}
        stroke={focusedOnly ? '#7da5d4' : style.borderColor}
        strokeWidth={focusedOnly ? style.borderWidth + 0.75 : style.borderWidth}
        strokeDasharray={dash}
      />
    </svg>
    <div className="container-header" style={{ color: style.titleColor }}>
      {entity.title}
    </div>
    {selected && resize && (
      <ResizeGrips kind="container" position={entity.position} size={size} resize={resize} />
    )}
  </div>
}

export function LineNode({ id, data, selected }: NodeProps<LineNodeData>) {
  const { entity, dim, focused, adjust } = data
  const flow = useReactFlow()
  const gesture = useRef<{
    pointer: number
    handle: 'start' | 'end'
    startMouse: Point
    originStart: Point
    originEnd: Point
    lastStart: Point
    lastEnd: Point
    moved: boolean
  } | null>(null)

  useEffect(() => {
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !gesture.current) return
      const active = gesture.current
      gesture.current = null
      adjust?.(active.originStart, active.originEnd, false, true)
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener('keydown', cancel, true)
    return () => window.removeEventListener('keydown', cancel, true)
  }, [adjust])

  const bounds = getEntityBounds(entity)
  const localStart = { x: entity.position.x - bounds.x, y: entity.position.y - bounds.y }
  const localEnd = { x: entity.end.x - bounds.x, y: entity.end.y - bounds.y }
  const mid = { x: (localStart.x + localEnd.x) / 2, y: (localStart.y + localEnd.y) / 2 }
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_')
  const startMarkerId = `line-${safeId}-start`
  const endMarkerId = `line-${safeId}-end`
  const dash = strokeDashArray(entity.style.pattern)

  const handlePointer = (handle: 'start' | 'end') => ({
    onPointerDown: (event: ReactPointer) => {
      if (event.button !== 0 || !adjust || gesture.current) return
      event.stopPropagation()
      event.currentTarget.setPointerCapture(event.pointerId)
      gesture.current = {
        pointer: event.pointerId,
        handle,
        startMouse: flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }),
        originStart: entity.position,
        originEnd: entity.end,
        lastStart: entity.position,
        lastEnd: entity.end,
        moved: false,
      }
    },
    onPointerMove: (event: ReactPointer) => {
      const active = gesture.current
      if (!active || active.pointer !== event.pointerId || !adjust) return
      const cur = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })
      const delta = subtract(cur, active.startMouse)
      if (!active.moved && Math.hypot(delta.x, delta.y) * flow.getZoom() < 2) return
      active.moved = true
      const nextStart = active.handle === 'start'
        ? { x: active.originStart.x + delta.x, y: active.originStart.y + delta.y }
        : active.originStart
      const nextEnd = active.handle === 'end'
        ? { x: active.originEnd.x + delta.x, y: active.originEnd.y + delta.y }
        : active.originEnd
      active.lastStart = nextStart
      active.lastEnd = nextEnd
      adjust(nextStart, nextEnd, false)
    },
    onPointerUp: (event: ReactPointer) => {
      const active = gesture.current
      if (!active || active.pointer !== event.pointerId || !adjust) return
      gesture.current = null
      if (active.moved) adjust(active.lastStart, active.lastEnd, true)
      else adjust(active.originStart, active.originEnd, false, true)
    },
    onPointerCancel: (event: ReactPointer) => {
      const active = gesture.current
      if (!active || active.pointer !== event.pointerId || !adjust) return
      gesture.current = null
      adjust(active.originStart, active.originEnd, false, true)
    },
  })

  return <div
    className={`line-entity ${selected || focused ? 'active' : ''} ${dim ? 'dim' : ''}`}
    style={{ width: bounds.width, height: bounds.height }}
  >
    <svg width={bounds.width} height={bounds.height} viewBox={`0 0 ${bounds.width} ${bounds.height}`} className="line-svg">
      <defs>
        <MarkerSvgDef id={startMarkerId} marker={entity.style.startMarker} color={entity.style.color} opacity={entity.style.opacity} />
        <MarkerSvgDef id={endMarkerId} marker={entity.style.endMarker} color={entity.style.color} opacity={entity.style.opacity} />
      </defs>
      <line
        x1={localStart.x}
        y1={localStart.y}
        x2={localEnd.x}
        y2={localEnd.y}
        stroke="transparent"
        strokeWidth={Math.max(14, entity.style.width + 10)}
      />
      <line
        x1={localStart.x}
        y1={localStart.y}
        x2={localEnd.x}
        y2={localEnd.y}
        stroke={entity.style.color}
        strokeWidth={entity.style.width + (selected || focused ? 1 : 0)}
        strokeDasharray={dash}
        strokeLinecap="round"
        strokeOpacity={entity.style.opacity}
        markerStart={entity.style.startMarker !== 'none' ? `url(#${startMarkerId})` : undefined}
        markerEnd={entity.style.endMarker !== 'none' ? `url(#${endMarkerId})` : undefined}
      />
    </svg>
    {entity.label && (
      <span
        className="line-label"
        style={{ transform: `translate(${mid.x}px, ${mid.y}px) translate(-50%, -50%)` }}
      >
        {entity.label}
      </span>
    )}
    {selected && adjust && <>
      <button
        type="button"
        className="line-grip nodrag nopan"
        style={{ transform: `translate(${localStart.x}px, ${localStart.y}px) translate(-50%, -50%)` }}
        aria-label="Move line start"
        {...handlePointer('start')}
      />
      <button
        type="button"
        className="line-grip nodrag nopan"
        style={{ transform: `translate(${localEnd.x}px, ${localEnd.y}px) translate(-50%, -50%)` }}
        aria-label="Move line end"
        {...handlePointer('end')}
      />
    </>}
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
  const data = edge.data!
  const { x, y } = data.label
  const hasTitle = data.title.trim().length > 0
  const visible = (showLabel && hasTitle) || hovered
  return <>
    <BaseEdge id={edge.id} path={data.path} style={edge.style} />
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

type Grip = 'control' | 'label' | 'note' | number

export const Relationship = memo(function Relationship({ id, data, markerStart, markerEnd, showLabel, hovered = false }: {
  id: string; data: WorkspaceEdge['data']; markerStart?: string; markerEnd?: string; showLabel: boolean; hovered?: boolean
}) {
  const flow = useReactFlow()
  const [draft, setDraft] = useState<Geometry>()
  const suppressLabelClick = useRef(false)
  const drag = useRef<{ pointer: number; grip: Grip; start: Point; origin: Point; moved: boolean; next?: Geometry } | null>(null)
  useEffect(() => {
    const cancel = (event: Event) => {
      if (!drag.current || (event instanceof KeyboardEvent && event.key !== 'Escape')) return
      drag.current = null
      setDraft(undefined)
      if (event instanceof KeyboardEvent) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    if (!draft) return
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', cancel, true)
    return () => {
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', cancel, true)
    }
  }, [!!draft])
  if (!data) return null
  const { link, dim, focused } = data
  const original = data.computed
  const grip = drag.current?.grip
  const route = draft ? routeRelationship({
    ...data,
    link: { ...link, geometry: draft },
    choice: grip === 'label' || grip === 'note' ? original.choice : data.choice,
  }) : original
  const screen = (event: ReactPointer) => flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })
  const begin = (event: ReactPointer, grip: Grip, origin: Point) => {
    if (event.button !== 0 || data.proxy || drag.current) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    suppressLabelClick.current = false
    drag.current = { pointer: event.pointerId, grip, start: screen(event), origin, moved: false }
  }
  const move = (event: ReactPointer) => {
    const active = drag.current
    if (!active || active.pointer !== event.pointerId) return
    const delta = subtract(screen(event), active.start)
    if (!active.moved && Math.hypot(delta.x, delta.y) * flow.getZoom() < 3) return
    active.moved = true
    if (active.grip === 'label') suppressLabelClick.current = true
    const next = { x: active.origin.x + delta.x, y: active.origin.y + delta.y }
    const geometry: Geometry = { ...link.geometry }
    if (typeof active.grip === 'number') {
      const waypoints = [...original.waypoints]
      waypoints[active.grip] = next
      geometry.waypoints = waypointOffsets(waypoints, data.source, data.target)
    } else {
      const base = { control: original.baseline, label: original.labelBase, note: original.noteBase }[active.grip]
      geometry[active.grip] = subtract(next, base)
    }
    active.next = geometry
    setDraft(geometry)
  }
  const end = (event: ReactPointer, cancel = false) => {
    if (drag.current?.pointer !== event.pointerId) return
    const next = drag.current.next
    drag.current = null
    setDraft(undefined)
    if (!cancel && next) data.update(next)
  }
  const handlers = (grip: Grip, origin: Point) => ({
    onPointerDown: (event: ReactPointer) => begin(event, grip, origin),
    onPointerMove: move, onPointerUp: (event: ReactPointer) => end(event),
    onPointerCancel: (event: ReactPointer) => end(event, true),
    onLostPointerCapture: (event: ReactPointer) => end(event, true),
  })
  const transform = (point: Point, y = '-50%') => ({ transform: `translate(${point.x}px,${point.y}px) translate(-50%, ${y})` })
  const dash = strokeDashArray(link.style.pattern)
  const opacity = (dim ? 0.27 : 1) * (link.style.opacity ?? 1)
  return <>
    <BaseEdge id={id} path={route.path} markerStart={markerStart} markerEnd={markerEnd} style={{
      stroke: link.style.color,
      strokeWidth: link.style.width + (focused ? 1 : 0),
      strokeDasharray: dash,
      strokeLinecap: 'round',
      opacity,
    }} />
    <EdgeLabelRenderer>
      {((showLabel && link.title.trim().length > 0) || focused || hovered || drag.current?.grip === 'label') && (
        <div data-relation={id} className={`edge-label nodrag nopan nowheel ${dim ? 'dim' : ''}`} style={transform(route.label)}>
          <button className={`edge-title ${focused ? 'edge-active' : ''} ${link.title.trim() ? '' : 'is-placeholder'}`} onClick={() => {
            if (!suppressLabelClick.current) data.select()
            suppressLabelClick.current = false
          }}
            style={{ '--accent': link.style.color } as CSSProperties}
            title={data.proxy ? 'Relationship to a hidden node' : 'Drag to move label along the line'}
            {...handlers('label', original.label)}>
            {link.title || 'Add label'}{data.proxy ? ' · proxy' : ''}
          </button>
        </div>
      )}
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
        <div dangerouslySetInnerHTML={{ __html: renderNotes(link.notes) }} />
      </div>}
      {data.editing && !data.proxy && <>
        {!route.waypoints.length && <button data-relation={id} className="route-grip nodrag nopan"
          style={transform(route.control)} aria-label="Curve control point" title="Drag to bend path" {...handlers('control', original.control)} />}
        {route.waypoints.map((point, index) => <button key={index} data-relation={id} data-waypoint={index}
          className="route-grip waypoint nodrag nopan" style={transform(point)} aria-label={`Waypoint ${index + 1}`}
          title="Drag to move · right-click to remove" {...handlers(index, original.waypoints[index])} />)}
      </>}
    </EdgeLabelRenderer>
  </>
})

// Escape raw HTML and render links and images as inert text.
const escapeHtml = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const notesMarkdown = new Marked({
  async: false,
  renderer: {
    html: token => escapeHtml(token.text),
    link: ({ href, text }) => text === href ? href : `${text} (${href})`,
    image: ({ href, text }) => text ? `[${text}] (${href})` : href,
  },
})

export function renderNotes(source: string) {
  return notesMarkdown.parse(escapeHtml(source), { async: false }) as string
}

export const nodeTypes = {
  card: CardNode,
  ink: InkNode,
  shape: ShapeNode,
  text: TextNode,
  sticky: StickyNode,
  icon: IconNode,
  container: ContainerNode,
  line: LineNode,
}
