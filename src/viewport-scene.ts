import { useLayoutEffect, useMemo, useState } from 'react'
import { useStoreApi } from '@xyflow/react'
import type { WorkspaceNode } from './renderers'
import type { SceneEdge } from './edge-layer'
import type { Viewport } from './domain'
import type { Box } from './routing'
import {
  contains, detailAt, enclosing, estimateEdgeLabelSize, estimateMarkerOverhang,
  overlaps, padBox, pathBounds, pathEndpoints, visibilityPolicy, worldView, VisibilityGrid, type Detail,
} from './viewport'

type NodeBounds = { position: WorkspaceNode['position']; width: number; height: number; box: Box }
type EdgeBounds = { path: string; points: Box[]; label?: Box; note?: Box; extrasKey: string; boxes: Box[] }
const sameBox = (a?: Box, b?: Box) => a === b ||
  (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height)

export class SceneIndex {
  bounds() {
    return enclosing([
      ...Array.from(this.nodes.values(), node => node.box),
      ...Array.from(this.edges.values(), edge => edge.boxes).flat(),
    ])
  }

  nodesIn(rect: Box) {
    return new Set([...this.nodeGrid.query(rect)].filter(id => {
      const box = this.nodes.get(id)?.box
      return box && overlaps(padBox(box, 64), rect)
    }))
  }

  edgesIn(rect: Box) {
    return new Set([...this.edgeGrid.query(rect)].filter(id => this.edges.get(id)?.boxes.some(box => overlaps(box, rect))))
  }

  readonly nodeGrid = new VisibilityGrid()
  readonly edgeGrid = new VisibilityGrid()
  private nodes = new Map<string, NodeBounds>()
  private edges = new Map<string, EdgeBounds>()

  update(nodes: WorkspaceNode[], edges: SceneEdge[]) {
    const nextNodes = new Map<string, NodeBounds>()
    const nextEdges = new Map<string, EdgeBounds>()
    for (const node of nodes) {
      const previous = this.nodes.get(node.id)
      const width = node.width ?? 0, height = node.height ?? 0
      if (previous && previous.position === node.position && previous.width === width && previous.height === height) {
        nextNodes.set(node.id, previous)
        continue
      }
      const box = { ...node.position, width, height }
      nextNodes.set(node.id, { position: node.position, width, height, box })
      this.nodeGrid.set(node.id, [padBox(box, 64)])
    }
    for (const edge of edges) {
      if (!edge.data) continue
      const previous = this.edges.get(edge.id)
      const path = edge.type !== 'hierarchy' ? edge.data.computed.path : edge.data.path
      const label = edge.type !== 'hierarchy' ? edge.data.computed.label : edge.data.label
      const primaryText = edge.type !== 'hierarchy'
        ? (edge.data.connector.title
            ? (edge.data.proxy ? `${edge.data.connector.title} · proxy` : edge.data.connector.title)
            : (edge.data.proxy ? 'Add label · proxy' : edge.type === 'connector-line' ? 'Line' : 'Relationship'))
        : (edge.data.title || 'Child')
      const primarySize = estimateEdgeLabelSize(primaryText, 'primary')
      const labelBox = {
        x: label.x - primarySize.width / 2,
        y: label.y - primarySize.height / 2,
        width: primarySize.width,
        height: primarySize.height,
      }
      const note = edge.type !== 'hierarchy' && edge.data.open ? edge.data.computed.note : undefined
      const noteBox = note && { x: note.x - 122, y: note.y - 2, width: 244, height: 188 }
      const extraBoxes = edge.type !== 'hierarchy'
        ? edge.data.computed.extraLabels.map(item => {
            const extraSize = estimateEdgeLabelSize(item.label.text, 'extra')
            return {
              x: item.position.x - extraSize.width / 2,
              y: item.position.y - extraSize.height / 2,
              width: extraSize.width,
              height: extraSize.height,
            }
          })
        : []
      const markerKey = edge.type !== 'hierarchy'
        ? `${edge.data.connector.style.width}:${edge.data.connector.style.startMarker}:${edge.data.connector.style.endMarker}`
        : 'h'
      const extrasKey = `${markerKey}|` + extraBoxes.map(b => `${b.x},${b.y},${b.width},${b.height}`).join(';')
      if (previous && previous.path === path && sameBox(previous.label, labelBox) &&
          sameBox(previous.note, noteBox) && previous.extrasKey === extrasKey) {
        nextEdges.set(edge.id, previous)
        continue
      }
      const points = previous && previous.path === path ? previous.points : pathBounds(path)
      const markerBoxes: Box[] = []
      if (edge.type !== 'hierarchy') {
        const overhang = estimateMarkerOverhang(edge.data.connector.style)
        const ends = pathEndpoints(path)
        if (ends.start) markerBoxes.push(padBox({ x: ends.start.x, y: ends.start.y, width: 0, height: 0 }, overhang.startPad))
        if (ends.end) markerBoxes.push(padBox({ x: ends.end.x, y: ends.end.y, width: 0, height: 0 }, overhang.endPad))
      }
      const boxes = [...points, ...markerBoxes, labelBox, ...extraBoxes, ...(noteBox ? [noteBox] : [])]
      nextEdges.set(edge.id, { path, points, label: labelBox, note: noteBox, extrasKey, boxes })
      this.edgeGrid.set(edge.id, boxes)
    }
    for (const id of this.nodes.keys()) if (!nextNodes.has(id)) this.nodeGrid.delete(id)
    for (const id of this.edges.keys()) if (!nextEdges.has(id)) this.edgeGrid.delete(id)
    this.nodes = nextNodes; this.edges = nextEdges
  }
}

type Window = { rect: Box; guard: Box; zoom: number; detail: Detail }
function makeWindow(viewport: Viewport, width: number, height: number, previous: Detail): Window {
  const box = worldView(viewport, width, height)
  return {
    rect: padBox(box, visibilityPolicy.overscan / viewport.zoom),
    guard: padBox(box, visibilityPolicy.hysteresis / viewport.zoom),
    zoom: viewport.zoom,
    detail: detailAt(viewport.zoom, previous),
  }
}

function useRetainedWindow(initial: Viewport) {
  const store = useStoreApi<WorkspaceNode>()
  const [window] = useState(() => makeWindow(initial, globalThis.innerWidth, globalThis.innerHeight, 'navigation'))
  const [retained, setRetained] = useState(window)
  useLayoutEffect(() => {
    let current = window
    const update = () => {
      const { transform: [x, y, zoom], width, height } = store.getState()
      if (width < 2 || height < 2) return
      const next = { x, y, zoom }
      if (contains(current.guard, worldView(next, width, height)) && zoom / current.zoom < 1.2 &&
          detailAt(zoom, current.detail) === current.detail) return
      current = makeWindow(next, width, height, current.detail)
      setRetained(current)
    }
    update()
    return store.subscribe((state, before) => {
      if (state.transform !== before.transform || state.width !== before.width || state.height !== before.height) update()
    })
  }, [store, window])
  return retained
}

export function useViewportScene(nodes: WorkspaceNode[], edges: SceneEdge[], initial: Viewport, pinned: Set<string>) {
  const retained = useRetainedWindow(initial)
  const [index] = useState(() => new SceneIndex())
  const bounds = useMemo(() => enclosing(nodes.map(node => ({
    ...node.position, width: node.width ?? 0, height: node.height ?? 0,
  }))), [nodes])
  const grids = useMemo(() => {
    index.update(nodes, edges)
    return { nodes: index.nodeGrid, edges: index.edgeGrid }
  }, [nodes, edges, index])
  const candidates = useMemo(() => ({
    nodeIds: grids.nodes.query(retained.rect), edgeIds: grids.edges.query(retained.rect),
  }), [grids, retained.rect])
  const actualNodes = useMemo(() => nodes.filter(node => candidates.nodeIds.has(node.id) ||
    pinned.has(node.id) || !!node.selected), [nodes, candidates.nodeIds, pinned])
  const actualEdges = useMemo(() => edges.filter(edge => candidates.edgeIds.has(edge.id) ||
    pinned.has(edge.id)), [edges, candidates.edgeIds, pinned])
  return { nodes: actualNodes, edges: actualEdges, detail: retained.detail, bounds }
}
