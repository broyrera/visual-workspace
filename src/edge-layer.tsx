import { memo, useId, useState } from 'react'
import { ViewportPortal } from '@xyflow/react'
import type { EndpointMarker } from './domain'
import { cardinalityMarkers } from './entities'
import type { ConnectorSnapshot } from './connector'
import {
  ConnectorEdge,
  HierarchyLine,
  MarkerSvgDef,
  markerIdFor,
  type HierarchyEdge,
  type LineEdge,
  type WorkspaceEdge,
} from './renderers'
import type { Detail } from './viewport'
import { CANVAS_THEME_PALETTES, resolveCanvasInkColor } from '@visual-workspace/document-engine/render/theme'
import { useResolvedTheme } from './theme'

export type SceneEdge = HierarchyEdge | WorkspaceEdge | LineEdge

const EdgeItem = memo(function EdgeItem({
  edge,
  select,
  showLabel,
  startMarkerId,
  endMarkerId,
}: {
  edge: SceneEdge
  select: (id: string, additive?: boolean) => void
  showLabel: boolean
  startMarkerId?: string
  endMarkerId?: string
}) {
  const [hovered, setHovered] = useState(false)
  const name = edge.type !== 'hierarchy' ? edge.data?.connector.title : edge.data?.title
  const selectedLine = edge.type === 'connector-line' && Boolean(edge.data?.selected)
  return <g className={`react-flow__edge scene-edge ${edge.type} ${selectedLine ? 'selected' : ''}`} data-id={edge.id} data-testid={`rf__edge-${edge.id}`}
    role="group" tabIndex={0} aria-label={name || (edge.type === 'hierarchy' ? 'Child link' : edge.type === 'connector-line' ? 'Line' : 'Relationship')}
    onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}
    onFocus={() => setHovered(true)} onBlur={() => setHovered(false)}
    onClick={event => {
      if (event.target instanceof SVGElement) select(edge.id, event.shiftKey)
    }}
    onKeyDown={event => {
      if (event.currentTarget !== event.target || (event.key !== 'Enter' && event.key !== ' ')) return
      event.preventDefault(); select(edge.id, event.shiftKey)
    }}>
    {edge.type === 'hierarchy'
      ? <HierarchyLine edge={edge} showLabel={showLabel} hovered={hovered} />
      : <ConnectorEdge
          id={edge.id}
          data={edge.data}
          markerStart={startMarkerId ? `url(#${startMarkerId})` : undefined}
          markerEnd={endMarkerId ? `url(#${endMarkerId})` : undefined}
          showLabel={showLabel}
          hovered={hovered}
        />}
  </g>
})

function displayMarkers(connector: ConnectorSnapshot) {
  const cardinality = connector.semantics?.cardinality
  return cardinality
    ? { start: cardinalityMarkers[cardinality.source], end: cardinalityMarkers[cardinality.target] }
    : { start: connector.style.startMarker, end: connector.style.endMarker }
}

export function EdgeLayer({ edges, select, detail, sparse, active }: {
  edges: SceneEdge[]; select: (id: string, additive?: boolean) => void; detail: Detail; sparse: boolean; active?: string
}) {
  const theme = useResolvedTheme()
  const palette = CANVAS_THEME_PALETTES[theme]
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
    if (edge.type === 'hierarchy' || !edge.data) continue
    const { style } = edge.data.connector
    const color = resolveCanvasInkColor(style.color, palette.lineStroke, theme)
    const opacity = style.opacity ?? 1
    const markers = displayMarkers(edge.data.connector)
    registerMarker(markers.start, color, opacity)
    registerMarker(markers.end, color, opacity)
  }

  return <ViewportPortal>
    <svg className="scene-edges react-flow__edges" width="1" height="1" aria-label="Canvas connections">
      <defs>
        {[...markerDefs.values()].map(def => (
          <MarkerSvgDef key={def.id} id={def.id} marker={def.marker} color={def.color} opacity={def.opacity} />
        ))}
      </defs>
      {edges.map(edge => {
        const connector = edge.type === 'hierarchy' ? undefined : edge.data?.connector
        const style = connector?.style
        const color = style ? resolveCanvasInkColor(style.color, palette.lineStroke, theme) : undefined
        const markers = connector ? displayMarkers(connector) : undefined
        const opacity = style?.opacity ?? 1
        const startMarkerId = color && markers && markers.start !== 'none'
          ? markerIdFor(prefix, markers.start, color, opacity)
          : undefined
        const endMarkerId = color && markers && markers.end !== 'none'
          ? markerIdFor(prefix, markers.end, color, opacity)
          : undefined
        const showLabel = edge.id === active || !!edge.data?.focused || (edge.type === 'connector-line' && !!edge.data?.selected) || detail !== 'overview' || (sparse && edge.type !== 'hierarchy')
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
