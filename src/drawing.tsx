import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { ViewportPortal, useReactFlow } from '@xyflow/react'
import { inkPath } from './renderers'
import type { Point, Stroke } from './domain'

export function Drawing({ commit, active }: { commit: (stroke: Stroke) => void; active: boolean }) {
  const flow = useReactFlow()
  const [draft, setDraft] = useState<Point[]>([])
  const stroke = useRef<{ pointer: number; points: Point[] } | null>(null)
  useEffect(() => {
    const reset = () => {
      stroke.current = null
      setDraft([])
    }
    if (!active) { reset(); return }
    window.addEventListener('blur', reset)
    return () => window.removeEventListener('blur', reset)
  }, [active])
  const position = (event: PointerEvent) => flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })
  function end(event: PointerEvent, cancelled = false) {
    const current = stroke.current
    if (current?.pointer !== event.pointerId) return
    stroke.current = null
    setDraft([])
    if (cancelled) return
    const bounds = current.points.reduce((box, point) => ({
      left: Math.min(box.left, point.x), top: Math.min(box.top, point.y),
      right: Math.max(box.right, point.x), bottom: Math.max(box.bottom, point.y),
    }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity })
    const origin = { x: bounds.left - 4, y: bounds.top - 4 }
    commit({ id: crypto.randomUUID(), kind: 'freehand', position: origin,
      size: { width: bounds.right - bounds.left + 8, height: bounds.bottom - bounds.top + 8 },
      points: current.points.map(point => ({ x: point.x - origin.x, y: point.y - origin.y })) })
  }
  return active && <>
    <ViewportPortal>{draft.length > 0 && <svg className="draft" width="1" height="1"><path d={inkPath(draft)} /></svg>}</ViewportPortal>
    <div className="draw-overlay" aria-label="Freehand drawing area"
      onPointerDown={event => {
        if (event.button !== 0 || stroke.current) return
        event.currentTarget.setPointerCapture(event.pointerId)
        const points = [position(event)]
        stroke.current = { pointer: event.pointerId, points }
        setDraft(points)
      }}
      onPointerMove={event => {
        if (stroke.current?.pointer !== event.pointerId) return
        stroke.current.points.push(position(event))
        setDraft([...stroke.current.points])
      }}
      onPointerUp={event => end(event)} onPointerCancel={event => end(event, true)}
      onLostPointerCapture={event => end(event, true)} />
  </>
}
