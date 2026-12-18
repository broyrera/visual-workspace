import { Background, BackgroundVariant, ReactFlow, ReactFlowProvider, ViewportPortal } from '@xyflow/react'
import { toCanvas } from 'html-to-image'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { createCanvasProjection } from './canvas-model'
import { compositionDescendants, indexComposition } from './composition'
import type { Viewport } from './domain'
import { EdgeLayer } from './edge-layer'
import { supportsCustomPorts } from './entities'
import { PortDots } from './port-editor'
import type { CanvasRenderAction } from './integration/canvas-actions'
import {
  CanvasRenderError, MAX_RENDER_DIMENSION, MAX_RENDER_PNG_BASE64, RENDER_TIMEOUT_MS,
  type CanvasRenderRequest, type CanvasRenderResponse,
} from './integration/bridge-protocol'
import { CanvasDetailZoom, nodeTypes } from './renderers'
import { contains, detailAt, padBox, worldView, type Detail } from './viewport'
import { SceneIndex } from './viewport-scene'
import { ThemeContext, getResolvedTheme } from './theme'

const MAX_SCENE_ITEMS = 500
const DEFAULT_MAX_DIMENSION = 1600
const noop = () => {}
const renderEvents = { collapse: noop, select: noop, geometry: noop, add: noop, reparent: noop, label: noop }

type CanvasRenderState = Parameters<CanvasRenderAction>[1]

type LiveView = { viewport: Viewport; width: number; height: number; detail: Detail }

function planRender(request: CanvasRenderRequest, state: CanvasRenderState, live: LiveView) {
  const isViewport = request.scope === 'viewport'
  const model = createCanvasProjection()(state.board, {
    selected: isViewport ? state.selected : [],
    focus: isViewport ? state.focus : null,
    source: null, routing: null, editingNodes: false, drag: {}, sizes: new Map(),
  }, renderEvents)
  const fullScene = new SceneIndex()
  fullScene.update(model.nodes, model.edges)
  const boardBounds = fullScene.bounds()
  let nodes = model.nodes
  let edges = model.edges
  let scopedBounds = boardBounds

  if (request.scope === 'selection') {
    const ids = new Set(request.entityIds ?? (state.selected.length ? state.selected : state.focus ? [state.focus.id] : []))
    const composition = indexComposition(state.board)
    for (const id of [...ids]) {
      if (!composition.entityMap.has(id) && !composition.connectionMap.has(id)) {
        throw new CanvasRenderError('unknown_entity', `No canvas object has ID "${id}".`)
      }
      for (const child of compositionDescendants(composition, id)) ids.add(child)
    }
    nodes = nodes.filter(node => ids.has(node.id))
    edges = edges.filter(edge => ids.has(edge.id) || (ids.has(edge.source) && ids.has(edge.target)))
    const selection = new SceneIndex()
    selection.update(nodes, edges)
    scopedBounds = selection.bounds()
  }

  const bounds = isViewport ? worldView(live.viewport, live.width, live.height)
    : request.scope === 'region' ? request.region
      : scopedBounds ? padBox(scopedBounds, 48) : undefined
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
    throw new CanvasRenderError('empty_render_scope', 'This scope has no visible canvas objects. Select an object or choose a different scope.')
  }
  if (isViewport || request.scope === 'region') {
    const nodeIds = fullScene.nodesIn(bounds)
    const edgeIds = fullScene.edgesIn(bounds)
    nodes = nodes.filter(node => nodeIds.has(node.id))
    edges = edges.filter(edge => edgeIds.has(edge.id))
  }

  if (nodes.length + edges.length > MAX_SCENE_ITEMS) {
    throw new CanvasRenderError('render_too_large', 'This scope contains too many objects to capture. Request a smaller region or selection.')
  }

  const nativeZoom = isViewport ? live.viewport.zoom : 1
  const zoom = Math.min(nativeZoom,
    Math.min(request.maxWidth ?? DEFAULT_MAX_DIMENSION, MAX_RENDER_DIMENSION) / bounds.width,
    Math.min(request.maxHeight ?? DEFAULT_MAX_DIMENSION, MAX_RENDER_DIMENSION) / bounds.height)
  const width = Math.max(1, Math.ceil(bounds.width * zoom - 1e-8))
  const height = Math.max(1, Math.ceil(bounds.height * zoom - 1e-8))
  const visibleIds = new Set(nodes.map(node => node.id))
  const ports = request.scope === 'board' ? [] : state.board.entities.flatMap(entity => {
    const box = model.boxes.get(entity.id)
    return visibleIds.has(entity.id) && supportsCustomPorts(entity) && entity.ports?.length && box ? [{ entity, box }] : []
  })
  return {
    nodes, edges, ports, bounds, width, height,
    viewport: { x: -bounds.x * zoom, y: -bounds.y * zoom, zoom },
    detailZoom: nativeZoom,
    detail: isViewport ? live.detail : detailAt(nativeZoom, 'navigation'),
    partial: request.scope === 'selection' ? nodes.length + edges.length < model.nodes.length + model.edges.length
      : !!boardBounds && !contains(bounds, boardBounds),
    downscaled: zoom < nativeZoom,
  }
}

export async function renderCanvas(request: CanvasRenderRequest, state: CanvasRenderState, live: LiveView): Promise<CanvasRenderResponse> {
  const scene = planRender(request, state, live)
  const background = request.background !== false
  const host = document.createElement('div')
  host.inert = true
  host.setAttribute('aria-hidden', 'true')
  Object.assign(host.style, {
    position: 'fixed', top: '0', left: '-10000px',
    width: `${scene.width}px`, height: `${scene.height}px`,
  })
  document.body.append(host)
  const root = createRoot(host)
  const abort = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let frame: number | undefined
  const theme = getResolvedTheme()
  try {
    flushSync(() => root.render(
      <ThemeContext.Provider value={theme}>
        <section className="canvas" data-detail={scene.detail} style={{ width: '100%', height: '100%' }}>
          <ReactFlowProvider initialWidth={scene.width} initialHeight={scene.height}>
            <CanvasDetailZoom.Provider value={scene.detailZoom}>
              <ReactFlow id="canvas-render" nodes={scene.nodes} nodeTypes={nodeTypes} defaultViewport={scene.viewport} viewport={scene.viewport} minZoom={scene.viewport.zoom}
                maxZoom={scene.viewport.zoom} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}
                colorMode={theme} proOptions={{ hideAttribution: true }} style={{ background: background ? undefined : 'transparent' }}>
                <EdgeLayer edges={scene.edges} select={noop} detail={scene.detail} sparse={scene.nodes.length < 40} />
                <ViewportPortal>{scene.ports.map(({ entity, box }) => <PortDots key={entity.id} entity={entity} box={box} />)}</ViewportPortal>
                {background && <Background variant={BackgroundVariant.Dots} gap={22} size={1.15} color="var(--ui-grid-dot)" />}
              </ReactFlow>
            </CanvasDetailZoom.Provider>
          </ReactFlowProvider>
        </section>
      </ThemeContext.Provider>,
    ))

    const timedOut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        abort.abort()
        reject(new CanvasRenderError('timeout', 'Canvas render timed out. Try a smaller scope.'))
      }, RENDER_TIMEOUT_MS)
    })

    return await Promise.race([timedOut, (async () => {
      await document.fonts.ready
      for (let index = 0; index < 2; index++) {
        abort.signal.throwIfAborted()
        await new Promise<void>(resolve => { frame = requestAnimationFrame(() => resolve()) })
      }
      abort.signal.throwIfAborted()
      let image = await toCanvas(host.firstElementChild as HTMLElement, {
        width: scene.width, height: scene.height, pixelRatio: 1, preferredFontFormat: 'woff2',
      })
      abort.signal.throwIfAborted()
      let png = image.toDataURL('image/png').split(',')[1]
      while (png.length > MAX_RENDER_PNG_BASE64) {
        const smaller = document.createElement('canvas')
        smaller.width = Math.max(1, Math.floor(image.width * 0.75))
        smaller.height = Math.max(1, Math.floor(image.height * 0.75))
        const context = smaller.getContext('2d')
        if (!context) throw new CanvasRenderError('capture_failed', 'Could not allocate the PNG canvas.')
        context.drawImage(image, 0, 0, smaller.width, smaller.height)
        image = smaller
        png = image.toDataURL('image/png').split(',')[1]
      }
      return {
        png,
        metadata: {
          documentId: state.documentId, editorRevision: state.editorRevision, scope: request.scope,
          bounds: scene.bounds, width: image.width, height: image.height, partial: scene.partial,
          downscaled: scene.downscaled || image.width < scene.width || image.height < scene.height,
        },
      }
    })()])
  } finally {
    clearTimeout(timer)
    if (frame !== undefined) cancelAnimationFrame(frame)
    root.unmount()
    host.remove()
  }
}
