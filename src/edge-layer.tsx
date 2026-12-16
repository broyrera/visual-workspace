import { memo, useId, useState } from 'react'
import { ViewportPortal } from '@xyflow/react'
import { HierarchyLine, Relationship, type HierarchyEdge, type WorkspaceEdge } from './renderers'
import type { Detail } from './viewport'

export type SceneEdge = HierarchyEdge | WorkspaceEdge

const EdgeItem = memo(function EdgeItem({ edge, select, showLabel, marker }: {
  edge: SceneEdge; select: (id: string) => void; showLabel: boolean; marker?: string
}) {
  const [hovered, setHovered] = useState(false)
  const name = edge.type === 'relationship' ? edge.data?.link.title : edge.data?.title
  const arrows = edge.type === 'relationship' ? edge.data?.link.style.arrows : undefined
  return <g className={`react-flow__edge scene-edge ${edge.type}`} data-id={edge.id} data-testid={`rf__edge-${edge.id}`}
    role="group" tabIndex={0} aria-label={name || (edge.type === 'hierarchy' ? 'Child link' : 'Relationship')}
    onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}
    onFocus={() => setHovered(true)} onBlur={() => setHovered(false)}
    onClick={event => {
      if (event.target instanceof SVGElement) select(edge.id)
    }}
    onKeyDown={event => {
      if (event.currentTarget !== event.target || (event.key !== 'Enter' && event.key !== ' ')) return
      event.preventDefault(); select(edge.id)
    }}>
    {edge.type === 'hierarchy' ? <HierarchyLine edge={edge} showLabel={showLabel || hovered} />
      : <Relationship id={edge.id} data={edge.data} markerEnd={arrows !== 'none' ? marker : undefined}
        markerStart={arrows === 'both' ? marker : undefined} showLabel={showLabel || hovered} />}
  </g>
})

export function EdgeLayer({ edges, select, detail, sparse, active }: {
  edges: SceneEdge[]; select: (id: string) => void; detail: Detail; sparse: boolean; active?: string
}) {
  const prefix = useId().replace(/:/g, '')
  const colors = new Map<string, string>()
  for (const edge of edges) if (edge.type === 'relationship' && edge.data && edge.data.link.style.arrows !== 'none') {
    const color = edge.data.link.style.color
    colors.set(color, prefix + '-arrow-' + color.slice(1).toLowerCase())
  }
  return <ViewportPortal>
    <svg className="scene-edges react-flow__edges" width="1" height="1" aria-label="Canvas connections">
      <defs>
        {[...colors].map(([color, id]) => <marker key={id} id={id} viewBox="0 0 10 10" refX="9" refY="5"
          markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 Z" fill={color} />
        </marker>)}
      </defs>
      {edges.map(edge => {
        const marker = edge.type === 'relationship' && edge.data ? colors.get(edge.data.link.style.color) : undefined
        const showLabel = edge.id === active || !!edge.data?.focused || detail !== 'overview' || (sparse && edge.type === 'relationship')
        return <EdgeItem key={edge.id} edge={edge} select={select} showLabel={showLabel} marker={marker && `url(#${marker})`} />
      })}
    </svg>
  </ViewportPortal>
}
