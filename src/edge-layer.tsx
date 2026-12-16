import { memo, useId, useState } from 'react'
import { ViewportPortal } from '@xyflow/react'
import type { EndpointMarker } from './domain'
import {
  HierarchyLine,
  MarkerSvgDef,
  Relationship,
  markerIdFor,
  type HierarchyEdge,
  type WorkspaceEdge,
} from './renderers'
import type { Detail } from './viewport'

export type SceneEdge = HierarchyEdge | WorkspaceEdge

const EdgeItem = memo(function EdgeItem({
  edge,
  select,
  showLabel,
  startMarkerId,
  endMarkerId,
}: {
  edge: SceneEdge
  select: (id: string) => void
  showLabel: boolean
  startMarkerId?: string
  endMarkerId?: string
}) {
  const [hovered, setHovered] = useState(false)
  const name = edge.type === 'relationship' ? edge.data?.link.title : edge.data?.title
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
    {edge.type === 'hierarchy'
      ? <HierarchyLine edge={edge} showLabel={showLabel} hovered={hovered} />
      : <Relationship
          id={edge.id}
          data={edge.data}
          markerStart={startMarkerId ? `url(#${startMarkerId})` : undefined}
          markerEnd={endMarkerId ? `url(#${endMarkerId})` : undefined}
          showLabel={showLabel}
          hovered={hovered}
        />}
  </g>
})

export function EdgeLayer({ edges, select, detail, sparse, active }: {
  edges: SceneEdge[]; select: (id: string) => void; detail: Detail; sparse: boolean; active?: string
}) {
  const prefix = useId().replace(/:/g, '')
  const markerDefs = new Map<string, { id: string; marker: EndpointMarker; color: string; opacity: number }>()
  const registerMarker = (marker: EndpointMarker, color: string, opacity: number) => {
    if (marker === 'none') return undefined
    const id = markerIdFor(prefix, marker, color, opacity)
    if (!markerDefs.has(id)) {
      markerDefs.set(id, { id, marker, color, opacity })
    }
    return id
  }

  for (const edge of edges) {
    if (edge.type !== 'relationship' || !edge.data) continue
    const { style } = edge.data.link
    const opacity = style.opacity ?? 1
    registerMarker(style.startMarker, style.color, opacity)
    registerMarker(style.endMarker, style.color, opacity)
  }

  return <ViewportPortal>
    <svg className="scene-edges react-flow__edges" width="1" height="1" aria-label="Canvas connections">
      <defs>
        {[...markerDefs.values()].map(def => (
          <MarkerSvgDef key={def.id} id={def.id} marker={def.marker} color={def.color} opacity={def.opacity} />
        ))}
      </defs>
      {edges.map(edge => {
        const style = edge.type === 'relationship' && edge.data ? edge.data.link.style : undefined
        const opacity = style?.opacity ?? 1
        const startMarkerId = style && style.startMarker !== 'none'
          ? markerIdFor(prefix, style.startMarker, style.color, opacity)
          : undefined
        const endMarkerId = style && style.endMarker !== 'none'
          ? markerIdFor(prefix, style.endMarker, style.color, opacity)
          : undefined
        const showLabel = edge.id === active || !!edge.data?.focused || detail !== 'overview' || (sparse && edge.type === 'relationship')
        return <EdgeItem
          key={edge.id}
          edge={edge}
          select={select}
          showLabel={showLabel}
          startMarkerId={startMarkerId}
          endMarkerId={endMarkerId}
        />
      })}
    </svg>
  </ViewportPortal>
}
