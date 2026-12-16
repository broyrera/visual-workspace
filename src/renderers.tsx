import { memo, useEffect, useRef, useState, type PointerEvent as ReactPointer, type CSSProperties } from 'react'
import {
  BaseEdge, EdgeLabelRenderer, useReactFlow,
  type Node, type NodeProps, type Edge,
} from '@xyflow/react'
import { getStroke } from 'perfect-freehand'
import { Marked } from 'marked'
import { Minus, Plus, GitFork } from 'lucide-react'
import type { Geometry, Link, Point, Stroke } from './domain'
import { routeRelationship, subtract, waypointOffsets, type Box, type RouteChoice } from './routing'

export type Card = Node<{
  title: string; tone: string; color?: string; count: number; total: number; collapsed: boolean;
  toggle: () => void; dim: boolean; focused: boolean;
  actions?: { add: (where: 'child' | 'above' | 'below') => void; reparent: (parent?: string) => void };

}, 'card'>
export type Ink = Node<{ stroke: Stroke; dim: boolean }, 'ink'>
export type WorkspaceNode = Card | Ink
export type WorkspaceEdge = Edge<{
  link: Link; open: boolean; select: () => void;
  dim: boolean; focused: boolean; proxy: boolean; editing: boolean;
  source: Box; target: Box; lane: number; obstacles: Box[]; labels?: Box[]; choice?: RouteChoice;
  computed: ReturnType<typeof routeRelationship>; update: (geometry: Geometry) => void;
}, 'relationship'> & { type: 'relationship' }

export type HierarchyEdge = Edge<{ title: string; path: string; label: Point; focused: boolean; edit: () => void }, 'hierarchy'> & { type: 'hierarchy' }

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
      // Pointer drags can emit click on the captured button. Only activation clicks open the picker.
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

export const HierarchyLine = memo(function HierarchyLine({ edge, showLabel }: { edge: HierarchyEdge; showLabel: boolean }) {
  const data = edge.data!
  const { x, y } = data.label
  return <>
    <BaseEdge id={edge.id} path={data.path} style={edge.style} />
    {showLabel && <EdgeLabelRenderer>
      <button className="hierarchy-label nodrag nopan" data-relation={edge.id} aria-label={`Edit child link label: ${data.title || 'Child'}`}
        style={{ transform: `translate(${x}px,${y}px) translate(-50%, -50%)`, opacity: edge.style?.opacity }}
        onClick={data.edit}>{data.title || 'Child'}</button>
    </EdgeLabelRenderer>}
  </>
})

export function inkPath(points: Point[]) {
  const polygon = getStroke(points.map(({ x, y }) => [x, y]), { size: 3.5, thinning: 0, last: true })
  return polygon.length ? 'M' + polygon.map(([x, y]) => `${x},${y}`).join('L') + 'Z' : ''
}

export function InkNode({ data, selected }: NodeProps<Ink>) {
  return <svg className={`ink ${selected ? 'selected-ink' : ''} ${data.dim ? 'dim' : ''}`}
    width={data.stroke.width} height={data.stroke.height} aria-label="Freehand stroke">
    <path d={inkPath(data.stroke.points)} />
  </svg>
}

type Grip = 'control' | 'label' | 'note' | number

export const Relationship = memo(function Relationship({ id, data, markerStart, markerEnd, showLabel }: {
  id: string; data: WorkspaceEdge['data']; markerStart?: string; markerEnd?: string; showLabel: boolean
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
    // Register only while a route grip is moving; idle edges do not need global listeners.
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
  const route = draft ? routeRelationship({ ...data, link: { ...link, geometry: draft },
    choice: grip === 'label' || grip === 'note' ? original.choice : data.choice }) : original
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
  const dash = { solid: undefined, dashed: '7 6', dotted: '1 6' }[link.style.pattern]
  return <>
    <BaseEdge id={id} path={route.path} markerStart={markerStart} markerEnd={markerEnd} style={{
      stroke: link.style.color, strokeWidth: link.style.width + (focused ? 1 : 0),
      strokeDasharray: dash, strokeLinecap: 'round', opacity: dim ? 0.27 : 1,
    }} />
    <EdgeLabelRenderer>
      {(showLabel || drag.current?.grip === 'label') && <div data-relation={id} className={`edge-label nodrag nopan nowheel ${dim ? 'dim' : ''}`} style={transform(route.label)}>
        <button className={`edge-title ${focused ? 'edge-active' : ''}`} onClick={() => {
          if (!suppressLabelClick.current) data.select()
          suppressLabelClick.current = false
        }}
          style={{ '--accent': link.style.color } as CSSProperties}
          title={data.proxy ? 'Relationship to a hidden node' : 'Drag to move label along the line'}
          {...handlers('label', original.label)}>
          {link.title || 'Relationship'}{data.proxy ? ' · proxy' : ''}
        </button>
      </div>}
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
    link: token => escapeHtml(token.text),
    image: token => escapeHtml(token.text),
  },
})
export function renderNotes(text: string) {
  return notesMarkdown.parse(text || 'No notes yet.', { async: false })
}

export const nodeTypes = { card: memo(CardNode), ink: memo(InkNode) }
