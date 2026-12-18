import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { EdgeLabelRenderer, useReactFlow, useStore } from '@xyflow/react'
import type { CustomConnectionPort, CustomPortPosition, Point, PortEntity } from './entities'
import { boxCenter, getConnectionAnchor, perimeterPortPosition, type Box } from './geometry'

type Port = CustomConnectionPort
type Replacement = { mode: 'auto' } | { mode: 'port'; portId: string }

export function PortDots({ entity, box, onChoose }: {
  entity: PortEntity; box: Box; onChoose?: (port: Port) => void
}) {
  const zoom = useStore(state => state.transform[2])
  return <EdgeLabelRenderer>{entity.ports?.map(port => {
    const point = getConnectionAnchor(entity, box, boxCenter(box), { mode: 'port', portId: port.id })
    const style = { transform: `translate(${point.x}px,${point.y}px) scale(${1 / zoom}) translate(-50%, -50%)` }
    const name = port.name ?? port.id
    return onChoose
      ? <button key={port.id} type="button" className="custom-port-dot nodrag nopan" style={style} aria-label={`Connect to ${name}`}
          onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); onChoose(port) }} />
      : <span key={port.id} className="custom-port-dot passive" style={style} aria-hidden="true" />
  })}</EdgeLabelRenderer>
}

export function PortEditorOverlay({ entity, box, selected, onSelect, onAdd, onUpdate, onPreview, onDrag }: {
  entity: PortEntity
  box: Box
  selected?: string
  onSelect: (id: string) => void
  onAdd: (position: CustomPortPosition) => void
  onUpdate: (port: Port) => void
  onPreview: (port?: Port) => void
  onDrag: (active: boolean) => void
}) {
  const flow = useReactFlow()
  const zoom = useStore(state => state.transform[2])
  const gesture = useRef<{ pointer: number; port: Port; start: Point; moved: boolean } | null>(null)
  const position = (event: Pick<PointerEvent, 'clientX' | 'clientY'>) => flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false })
  const placement = (point: Point, normalized?: boolean): CustomPortPosition => normalized
    ? {
      mode: 'normalized',
      x: Math.min(1, Math.max(0, (point.x - box.x) / box.width)),
      y: Math.min(1, Math.max(0, (point.y - box.y) / box.height)),
    }
    : perimeterPortPosition(box, point)
  useEffect(() => {
    const cancel = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return
      if (!gesture.current) return
      gesture.current = null
      onPreview(undefined)
      onDrag(false)
    }
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', cancel, true)
    return () => {
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', cancel, true)
    }
  }, [onDrag, onPreview])

  const end = (event: PointerEvent, canceled: boolean) => {
    const active = gesture.current
    if (!active || active.pointer !== event.pointerId) return
    gesture.current = null
    onPreview(undefined)
    if (!active.moved) return
    onDrag(false)
    if (!canceled) onUpdate({ ...active.port, position: placement(position(event), active.port.position.mode === 'normalized') })
  }
  return <EdgeLabelRenderer>
    <button type="button" className="port-placement-surface nodrag nopan" aria-label="Click the object to add a port"
      style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
      onPointerDown={event => event.stopPropagation()}
      onClick={event => {
        event.stopPropagation()
        if (event.detail > 0) onAdd(perimeterPortPosition(box, position(event)))
      }} />
    {entity.ports?.map(port => {
      const point = getConnectionAnchor(entity, box, boxCenter(box), { mode: 'port', portId: port.id })
      return <button key={port.id} type="button" className="custom-port-dot nodrag nopan" aria-pressed={selected === port.id}
        aria-label={`Select port ${port.name ?? port.id}`}
        style={{ transform: `translate(${point.x}px,${point.y}px) scale(${1 / zoom}) translate(-50%, -50%)` }}
        onClick={event => { event.stopPropagation(); onSelect(port.id) }}
        onPointerDown={event => {
          if (event.button !== 0) return
          event.stopPropagation()
          event.currentTarget.setPointerCapture(event.pointerId)
          gesture.current = { pointer: event.pointerId, port, start: position(event), moved: false }
          onSelect(port.id)
        }}
        onPointerMove={event => {
          const active = gesture.current
          if (!active || active.pointer !== event.pointerId) return
          const next = position(event)
          if (!active.moved && Math.hypot(next.x - active.start.x, next.y - active.start.y) * zoom < 3) return
          if (!active.moved) onDrag(true)
          active.moved = true
          const update = { ...active.port, position: placement(next, active.port.position.mode === 'normalized') }
          onPreview(update)
        }}
        onPointerUp={event => end(event, false)}
        onPointerCancel={event => end(event, true)}
        onLostPointerCapture={event => end(event, true)} />
    })}
  </EdgeLabelRenderer>
}

export function PortEditorPanel({ ports, selected, onSelect, onAdd, onUpdate, onDelete, onClose }: {
  ports: Port[]
  selected?: string
  onSelect: (id: string) => void
  onAdd: (position: CustomPortPosition) => void
  onUpdate: (port: Port) => void
  onDelete: (id: string, replacement: Replacement) => boolean
  onClose: () => void
}) {
  const [removing, setRemoving] = useState<string>()
  const [replacement, setReplacement] = useState('')
  const port = ports.find(item => item.id === selected)
  const compatible = ports.filter(item => item.id !== port?.id &&
    (!port?.direction || !item.direction || port.direction === item.direction ||
      item.direction === 'bidirectional' || port.direction === 'bidirectional'))
  return <aside className="inspector port-editor" aria-label="Edit ports">
    <header><strong>Edit ports</strong><button type="button" onClick={onClose}>Done</button></header>
    <p>Click the object to add a perimeter port, or choose a side. Drag a port to move it.</p>
    <div className="insp-row">
      {(['top', 'right', 'bottom', 'left'] as const).map(edge =>
        <button type="button" key={edge} onClick={() => onAdd({ mode: 'perimeter', edge, offset: 0.5 })}>Add {edge}</button>)}
    </div>
    {ports.length > 0 && <label>Port<select value={selected ?? ''} onChange={event => onSelect(event.target.value)}>
      <option value="" disabled>Select a port</option>
      {ports.map((item, i) => <option key={item.id} value={item.id}>{item.name ?? `Port ${i + 1}`}</option>)}
    </select></label>}
    {port && <form key={port.id + (port.name ?? '')} onSubmit={event => {
      event.preventDefault()
      const name = String(new FormData(event.currentTarget).get('port-name') ?? '').trim()
      onUpdate({ ...port, name: name || undefined })
    }}>
      <label>Port name<input name="port-name" defaultValue={port.name ?? ''} maxLength={120} /></label>
      <button type="submit">Save name</button>
      <label>Direction<select value={port.direction ?? 'bidirectional'} onChange={event =>
        onUpdate({ ...port, direction: event.target.value as Port['direction'] })}>
        <option value="bidirectional">Bidirectional</option><option value="input">Input</option><option value="output">Output</option>
      </select></label>
      {removing !== port.id ? <button type="button" onClick={() => { setRemoving(port.id); setReplacement('') }}>Delete port</button>
        : <fieldset><legend>Reattach connected endpoints</legend>
          <label>Destination<select value={replacement} onChange={event => setReplacement(event.target.value)}>
            <option value="">Choose a destination</option>
            <option value="auto">Automatic perimeter</option>
            {compatible.map(item => <option key={item.id} value={`port:${item.id}`}>{item.name ?? item.id}</option>)}
          </select></label>
          <button type="button" onClick={() => setRemoving(undefined)}>Cancel</button>
          <button type="button" disabled={!replacement} onClick={() => {
            if (onDelete(port.id, replacement === 'auto' ? { mode: 'auto' } : { mode: 'port', portId: replacement.slice(5) })) {
              setRemoving(undefined)
            }
          }}>Delete and reattach</button>
        </fieldset>}
    </form>}
  </aside>
}
