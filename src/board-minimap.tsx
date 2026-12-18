import { memo, useMemo, type PointerEvent } from 'react'
import { Panel, useReactFlow, useStore } from '@xyflow/react'
import { useShallow } from 'zustand/react/shallow'
import type { WorkspaceNode } from './renderers'
import type { Box } from './routing'
import { enclosing, padBox, worldView } from './viewport'

const size = { width: 145, height: 94 }
function preserveAspect(box: Box): Box {
  const pad = padBox(box, Math.max(30, Math.max(box.width, box.height) * .04))
  const width = Math.max(pad.width, pad.height * size.width / size.height)
  const height = width * size.height / size.width
  return { x: pad.x + (pad.width - width) / 2, y: pad.y + (pad.height - height) / 2, width, height }
}

export type MinimapItem = Box & { ink?: boolean; container?: boolean; connectorPath?: string }
export const BoardMinimap = memo(function BoardMinimap({ items }: { items: MinimapItem[] }) {
  const flow = useReactFlow<WorkspaceNode>()
  const [transform, width, height] = useStore(useShallow(state => [state.transform, state.width, state.height] as const))
  const [x, y, zoom] = transform
  const viewport = worldView({ x, y, zoom }, width, height)
  const map = useMemo(() => preserveAspect(enclosing(items) ?? { x: 0, y: 0, width: 400, height: 250 }), [items])
  const paths = useMemo(() => {
    const cards: string[] = [], ink: string[] = [], containers: string[] = [], connectors: string[] = []
    for (const item of items) {
      const path = `M ${item.x} ${item.y} h ${item.width} v ${item.height} h ${-item.width} Z`
      if (item.connectorPath) connectors.push(item.connectorPath)
      else if (item.container) containers.push(path)
      else if (item.ink) ink.push(path)
      else cards.push(path)
    }
    return { cards: cards.join(' '), ink: ink.join(' '), containers: containers.join(' '), connectors: connectors.join(' ') }
  }, [items])
  const navigate = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    if (!box.width || !box.height) return
    const nextX = map.x + (event.clientX - box.x) / box.width * map.width
    const nextY = map.y + (event.clientY - box.y) / box.height * map.height
    void flow.setCenter(nextX, nextY, { zoom })
  }
  return <Panel position="bottom-right" className="react-flow__minimap">
    <svg width={size.width} height={size.height} role="img" aria-label="Board minimap" tabIndex={0}
      viewBox={`${map.x} ${map.y} ${map.width} ${map.height}`} preserveAspectRatio="none" className="minimap-surface nopan nodrag nowheel"
      onPointerDown={event => {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        navigate(event)
      }} onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) navigate(event) }}
      onWheel={event => { event.stopPropagation(); void flow.zoomTo(Math.min(2.5, Math.max(.2, zoom * (event.deltaY < 0 ? 1.12 : .9)))) }}
      onKeyDown={event => {
        const offsets: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
        const step = offsets[event.key]
        if (!step) return
        event.preventDefault()
        void flow.setCenter(viewport.x + viewport.width * (.5 + .25 * step[0]), viewport.y + viewport.height * (.5 + .25 * step[1]), { zoom })
      }}>
      {paths.containers && <path d={paths.containers} fill="var(--ui-minimap-container-fill)" stroke="var(--ui-minimap-container-stroke)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
      <path data-testid="minimap-nodes" d={paths.cards} fill="var(--ui-minimap-node-fill)" />
      <path d={paths.ink} fill="var(--ui-minimap-ink)" />
      {paths.connectors && <path d={paths.connectors} fill="none" stroke="var(--ui-minimap-ink)" vectorEffect="non-scaling-stroke" />}
      <rect {...viewport} fill="var(--ui-minimap-viewport-fill)" stroke="var(--ui-minimap-viewport-stroke)" strokeWidth={1.25} vectorEffect="non-scaling-stroke" />
    </svg>
  </Panel>
})
