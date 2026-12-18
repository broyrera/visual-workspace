import { semanticPortIds } from './semantic/ports'
import { createSemanticEntity, supportsCustomPorts, type CustomConnectionPort, type CustomPortPosition, type AnchorSpec } from './entities'
import { customTemplateSchema, semanticDefinition, type CustomTemplate, type SemanticType } from './semantic/registry'
import { SemanticDocumentDialog } from './semantic-ui'
import { CanvasRenderError } from './integration/bridge-protocol'
import { ContextBar } from './context-bar'
import { EdgeLayer } from './edge-layer'
import { PortDots, PortEditorOverlay, PortEditorPanel } from './port-editor'
import { BoardMinimap, type MinimapItem } from './board-minimap'
import { computeWheelZoomDelta, enclosing, pathBounds, zoomViewportAtPoint } from './viewport'
import { useViewportScene } from './viewport-scene'
import { createSaveQueue } from './save-queue'
import { api, documentPath, downloadJson, type HostedDocument, type StorageMode } from './hosted/api'
import { createHostedEditor, type HostedStatus } from './hosted/editor'
import type { Draft } from './hosted/cache'
import { CollaborationStatus, Collaborators, RemoteCursors } from './hosted/presence'
import { ShareDialog } from './hosted/sharing'
import { AgentIntegrations } from './hosted/agent-integrations'
import { exportDocument } from './exchange'
import { NotesDialog } from './notes'
import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointer } from 'react'
import { useStore } from 'zustand'
import {
  Background,
  BackgroundVariant,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  getViewportForBounds,
  useReactFlow,
  type Edge,
  type OnNodeDrag,
} from '@xyflow/react'
import {
  AudioLines,
  CircleHelp,
  Layers,
  LayoutGrid,
  Maximize,
  Minus,
  Pencil,
  Plus,
  Redo2,
  Undo2,
  X,
} from 'lucide-react'
import {
  DEFAULT_BOARD_TITLE,
  DEFAULT_ENTITY_SIZES,
  boardMindmapNodes,
  createDefaultEntity,
  createMetadata,
  getEntityText,
  hierarchy,
  isCompositionParent,
  isConnectableEntity,
  isHierarchyParticipant,
  toggle,
  type Board,
  type CompositionLayoutMode,
  type ConnectorEndpoint,
  type LineEntity,
  type Link,
  type Point,
  type ShapeKind,
  type Size,
  type VisualEntity,
} from './domain'
import {
  compositionDescendants,
  deduplicateTransformIds,
  findDeepestContainerAt,
  indexComposition,
} from './composition'
import { computeCompositionLayout, type CompositionLayoutScope } from './composition-layout'
import { LayersPanel } from './composition-ui'
import {
  isEffectiveHidden,
  isEffectiveLocked,
  lineToConnectorSnapshot,
  routeConnectorSnapshot,
} from './connector'
import { canReparent, fragment } from './commands'
import type { ConnectorRoutingMode, DocumentCommand, EntityPatch } from './command-types'
import { clampResize, getEntityBounds, type AttachmentCandidate } from './geometry'
import { seed } from './seed'
import { nodeTypes, RouteHandleContext, type WorkspaceNode } from './renderers'
import { createEditor, type CreateKind, type Tool } from './editor-state'
import { initialViewport, openBoard, saveBoard, saveRecoveryBackup, exportRecovery } from './storage'
import { hint, useShortcuts, type Shortcut } from './shortcuts'
import { cardSize, layoutBoard, type LayoutScope } from './layout'
import { insertRouteBend, removeRouteBend, routeConnector, routeFrame, waypointOffsets } from './routing'
import { createCanvasProjection, type EndpointDraft } from './canvas-model'
import { CanvasMenu, Dialog, LayoutDialog, type LayoutOptions, type MenuAction } from './editor-ui'
import { ExchangeDialog, type ExchangeTab } from './exchange-ui'
import { EntityInspector, Inspector, type ConnectionUpdatePatch } from './inspector'
import { Drawing } from './drawing'
import { LIBRARY_DRAG_MIME, Toolbar, type LibraryDragPayload } from './toolbar'
import { useCanvasBridge } from './integration/bridge-context'
import { IntegrationStatus } from './integration/integration-status'
import { CANVAS_THEME_PALETTES } from '@visual-workspace/document-engine/render/theme'
import { ThemeContext, ThemeSwitch, useResolvedTheme, useTheme } from './theme'

type Initial = Awaited<ReturnType<typeof openBoard>>
type MenuTarget = { point: Point; node?: string; edge?: string; waypoint?: number; bend?: number }
type EditorDialog =
  | { kind: 'name'; id?: string; parent?: string; point?: Point; sibling?: { id: string; before: boolean } }
  | { kind: 'color' | 'childLabel'; id: string }
  | { kind: 'notes'; item: 'node' | 'edge'; id: string }
  | { kind: 'delete'; ids: string[] }
  | { kind: 'layout'; scope: LayoutScope | CompositionLayoutScope; mode?: CompositionLayoutMode; ids: string[] }
  | { kind: 'exchange'; tab: ExchangeTab; contextIds?: string[] }
  | { kind: 'boardTitle' }

const CREATION_TOOLS = new Set<Tool>(['shape', 'text', 'sticky', 'line', 'icon', 'container'])

function SnapIndicatorSvg({ candidate }: { candidate: AttachmentCandidate | null }) {
  if (!candidate) return null
  const { entity, box, snapPoint } = candidate
  return <>
    {supportsCustomPorts(entity) && <PortDots entity={entity} box={box} />}
    <svg className="snap-indicator" width="1" height="1" aria-hidden="true">
      <rect
        x={box.x - 3}
        y={box.y - 3}
        width={box.width + 6}
        height={box.height + 6}
        rx={6}
        fill="none"
        stroke="#8ab8be"
        strokeWidth={1.5}
        strokeDasharray="4 3"
      />
      <circle
        cx={snapPoint.x}
        cy={snapPoint.y}
        r={5}
        fill="#1e3b31"
        stroke="#7cc4a8"
        strokeWidth={2}
      />
    </svg>
  </>
}

function PrimitiveCreator({
  active,
  kind,
  shapeKind,
  findSnap,
  commit,
  commitConnector,
  cancel,
}: {
  active: boolean
  kind: CreateKind
  shapeKind: ShapeKind
  findSnap: (pointer: Point, zoom: number, excludedIds?: ReadonlySet<string>, oppositePoint?: Point) => AttachmentCandidate | undefined
  commit: (entity: VisualEntity) => void
  commitConnector: (start: ConnectorEndpoint, end: ConnectorEndpoint) => void
  cancel: () => void
}) {
  const theme = useResolvedTheme()
  const flow = useReactFlow()
  const [draft, setDraft] = useState<{ start: Point; end: Point; snap: AttachmentCandidate | null } | null>(null)
  const [hoverSnap, setHoverSnap] = useState<AttachmentCandidate | null>(null)
  const gesture = useRef<{
    pointer: number
    start: Point
    end: Point
    startEndpoint: ConnectorEndpoint
    startPoint: Point
    endEndpoint: ConnectorEndpoint
    endSnap: AttachmentCandidate | null
  } | null>(null)

  const constrainPoint = (start: Point, end: Point, shift: boolean): Point => {
    if (!shift) return end
    const dx = end.x - start.x
    const dy = end.y - start.y
    if (kind === 'line') {
      const length = Math.hypot(dx, dy)
      if (length < 1) return end
      const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
      return { x: start.x + Math.cos(angle) * length, y: start.y + Math.sin(angle) * length }
    }
    if (kind === 'text') return end
    const side = Math.max(Math.abs(dx), Math.abs(dy))
    return {
      x: start.x + (dx < 0 ? -side : side),
      y: start.y + (dy < 0 ? -side : side),
    }
  }

  useEffect(() => {
    const abort = () => {
      gesture.current = null
      setDraft(null)
      setHoverSnap(null)
    }
    if (!active) { abort(); return }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      abort()
      cancel()
    }
    window.addEventListener('blur', abort)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('blur', abort)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [active, cancel])

  if (!active) return null

  const position = (event: ReactPointer) => flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })
  const snapAt = (p: Point, disableSnap: boolean, oppositePoint?: Point): { endpoint: ConnectorEndpoint; point: Point; candidate: AttachmentCandidate | null } => {
    if (kind !== 'line' || disableSnap) {
      return { endpoint: { kind: 'free', point: p }, point: p, candidate: null }
    }
    const cand = findSnap(p, flow.getZoom(), undefined, oppositePoint)
    if (!cand) return { endpoint: { kind: 'free', point: p }, point: p, candidate: null }
    return {
      endpoint: { kind: 'entity', entityId: cand.entity.id, anchor: cand.anchor },
      point: cand.snapPoint,
      candidate: cand,
    }
  }

  const end = (event: ReactPointer, cancelled = false) => {
    const current = gesture.current
    if (current?.pointer !== event.pointerId) return
    gesture.current = null
    setDraft(null)
    setHoverSnap(null)
    if (cancelled) return

    const dx = current.end.x - current.start.x
    const dy = current.end.y - current.start.y
    const dist = Math.hypot(dx, dy)
    const id = crypto.randomUUID()

    if (kind === 'line') {
      const snappedEnd = snapAt(current.end, event.altKey, current.startPoint)
      const sameEntityClick =
        current.startEndpoint.kind === 'entity' &&
        snappedEnd.endpoint.kind === 'entity' &&
        current.startEndpoint.entityId === snappedEnd.endpoint.entityId &&
        dist < 14
      if ((dist < 12 && snappedEnd.endpoint.kind === 'free') || sameEntityClick) {
        commitConnector(
          current.startEndpoint,
          { kind: 'free', point: { x: current.startPoint.x + 180, y: current.startPoint.y } },
        )
        return
      }
      commitConnector(current.startEndpoint, snappedEnd.endpoint)
      return
    }

    const base = createDefaultEntity(kind, id, current.start, { shape: shapeKind, theme }) as Exclude<
      VisualEntity,
      { kind: 'line' } | { kind: 'freehand' }
    >
    if (dist < 12) {
      const defaultSize = 'size' in base && base.size ? base.size : DEFAULT_ENTITY_SIZES[kind]
      commit({
        ...base,
        position: { x: current.start.x - defaultSize.width / 2, y: current.start.y - defaultSize.height / 2 },
      })
      return
    }

    const lockSquare = kind === 'icon' || (kind === 'shape' && shapeKind === 'circle')
    const clamped = clampResize(kind, { width: Math.abs(dx), height: Math.abs(dy) }, lockSquare)
    const topLeft = {
      x: Math.min(current.start.x, current.end.x),
      y: Math.min(current.start.y, current.end.y),
    }
    commit({ ...base, position: topLeft, size: clamped } as VisualEntity)
  }

  const activeSnap = draft?.snap ?? hoverSnap
  const lockSquarePreview = kind === 'icon' || (kind === 'shape' && shapeKind === 'circle')
  const previewX = draft ? Math.min(draft.start.x, draft.end.x) : 0
  const previewY = draft ? Math.min(draft.start.y, draft.end.y) : 0
  const rawPreviewW = draft ? Math.max(4, Math.abs(draft.end.x - draft.start.x)) : 0
  const rawPreviewH = draft ? Math.max(4, Math.abs(draft.end.y - draft.start.y)) : 0
  const previewW = lockSquarePreview ? Math.max(rawPreviewW, rawPreviewH) : rawPreviewW
  const previewH = lockSquarePreview ? Math.max(rawPreviewW, rawPreviewH) : rawPreviewH
  const palette = CANVAS_THEME_PALETTES[theme]
  const previewStroke = kind === 'sticky' ? palette.stickyStroke : kind === 'line' ? palette.lineStroke : palette.accent
  const previewFill = kind === 'sticky'
    ? (theme === 'light' ? 'rgba(250, 243, 220, 0.7)' : '#2d281f66')
    : kind === 'container'
      ? (theme === 'light' ? 'rgba(238, 241, 246, 0.6)' : '#171b234d')
      : (theme === 'light' ? 'rgba(61, 109, 168, 0.1)' : '#7da5d41a')
  const showDimensions = draft && Math.hypot(draft.end.x - draft.start.x, draft.end.y - draft.start.y) >= 12

  const renderShapePreview = () => {
    if (kind === 'line' && draft) {
      return (
        <line
          x1={draft.start.x}
          y1={draft.start.y}
          x2={draft.end.x}
          y2={draft.end.y}
          stroke={previewStroke}
          strokeWidth={2}
          strokeDasharray="6 4"
        />
      )
    }
    if (kind === 'shape') {
      if (shapeKind === 'circle') {
        const radius = Math.min(previewW, previewH) / 2
        return (
          <circle
            cx={previewX + previewW / 2}
            cy={previewY + previewH / 2}
            r={radius}
            fill={previewFill}
            stroke={previewStroke}
            strokeWidth={1.5}
            strokeDasharray="6 4"
          />
        )
      }
      if (shapeKind === 'ellipse') {
        return (
          <ellipse
            cx={previewX + previewW / 2}
            cy={previewY + previewH / 2}
            rx={previewW / 2}
            ry={previewH / 2}
            fill={previewFill}
            stroke={previewStroke}
            strokeWidth={1.5}
            strokeDasharray="6 4"
          />
        )
      }
      if (shapeKind === 'diamond') {
        const cx = previewX + previewW / 2
        const cy = previewY + previewH / 2
        return (
          <polygon
            points={`${cx},${previewY} ${previewX + previewW},${cy} ${cx},${previewY + previewH} ${previewX},${cy}`}
            fill={previewFill}
            stroke={previewStroke}
            strokeWidth={1.5}
            strokeDasharray="6 4"
          />
        )
      }
      if (shapeKind === 'cylinder') {
        const ry = Math.min(14, Math.max(4, previewH * 0.14))
        const rx = previewW / 2
        const cx = previewX + rx
        return (
          <g fill={previewFill} stroke={previewStroke} strokeWidth={1.5} strokeDasharray="6 4">
            <path d={`M ${previewX} ${previewY + ry} V ${previewY + previewH - ry} A ${rx} ${ry} 0 0 0 ${previewX + previewW} ${previewY + previewH - ry} V ${previewY + ry} Z`} />
            <ellipse cx={cx} cy={previewY + ry} rx={rx} ry={ry} />
          </g>
        )
      }
    }
    return (
      <rect
        x={previewX}
        y={previewY}
        width={previewW}
        height={previewH}
        rx={kind === 'shape' && shapeKind === 'rounded-rectangle' ? 14 : kind === 'container' ? 8 : 4}
        fill={kind === 'text' ? 'transparent' : previewFill}
        stroke={previewStroke}
        strokeWidth={1.5}
        strokeDasharray="6 4"
      />
    )
  }

  return <>
    <ViewportPortal>
      <SnapIndicatorSvg candidate={kind === 'line' ? activeSnap : null} />
      {draft && (
        <svg className="draft-primitive" width="1" height="1" aria-hidden="true">
          {renderShapePreview()}
          {showDimensions && (
            <g transform={`translate(${kind === 'line' ? (draft.start.x + draft.end.x) / 2 : previewX + previewW / 2}, ${(kind === 'line' ? Math.max(draft.start.y, draft.end.y) : previewY + previewH) + 18})`}>
              <rect x={-36} y={-10} width={72} height={18} rx={4} fill="#141820e6" stroke="#3b4557" strokeWidth={1} />
              <text x={0} y={2} textAnchor="middle" fontSize={10} fill="#ccd7e4" fontFamily="Inter, system-ui, sans-serif">
                {kind === 'line'
                  ? `${Math.round(Math.hypot(draft.end.x - draft.start.x, draft.end.y - draft.start.y))} px`
                  : `${Math.round(previewW)} × ${Math.round(previewH)}`}
              </text>
            </g>
          )}
        </svg>
      )}
    </ViewportPortal>
    <div
      className="draw-overlay"
      aria-label={`Create ${kind} area`}
      onPointerDown={event => {
        if (event.button !== 0 || gesture.current) return
        event.currentTarget.setPointerCapture(event.pointerId)
        const p = position(event)
        const startSnap = snapAt(p, event.altKey)
        gesture.current = {
          pointer: event.pointerId,
          start: p,
          end: p,
          startEndpoint: startSnap.endpoint,
          startPoint: startSnap.point,
          endEndpoint: startSnap.endpoint,
          endSnap: startSnap.candidate,
        }
        setHoverSnap(null)
        setDraft({ start: startSnap.point, end: startSnap.point, snap: startSnap.candidate })
      }}
      onPointerMove={event => {
        const raw = position(event)
        if (!gesture.current) {
          if (kind === 'line') {
            const hover = snapAt(raw, event.altKey)
            setHoverSnap(hover.candidate)
          }
          return
        }
        if (gesture.current.pointer !== event.pointerId) return
        const p = constrainPoint(gesture.current.start, raw, event.shiftKey)
        gesture.current.end = p
        const endSnap = snapAt(p, event.altKey, gesture.current.startPoint)
        gesture.current.endEndpoint = endSnap.endpoint
        gesture.current.endSnap = endSnap.candidate
        setDraft({ start: gesture.current.startPoint, end: endSnap.point, snap: endSnap.candidate })
      }}
      onPointerLeave={() => {
        if (!gesture.current) setHoverSnap(null)
      }}
      onPointerUp={event => end(event)}
      onPointerCancel={event => end(event, true)}
      onLostPointerCapture={event => end(event, true)}
    />
  </>
}

type HostedView = { doc: HostedDocument; accountId: string; drafts: Draft[]; offline?: boolean }

export function Workspace(props: { storageMode?: 'local' } | { storageMode: 'hosted'; hosted: HostedView }) {
  const { resolved } = useTheme()
  const mode: StorageMode = props.storageMode ?? 'local'
  if (mode === 'hosted' && props.storageMode === 'hosted') {
    const { hosted } = props
    const initial: Initial = { board: hosted.doc.board, metadata: hosted.doc.metadata,
      viewport: initialViewport, revision: 0, restored: true, error: false }
    return <ThemeContext.Provider value={resolved}><ReactFlowProvider><BoardView initial={initial} hosted={hosted} /></ReactFlowProvider></ThemeContext.Provider>
  }
  return <ThemeContext.Provider value={resolved}><LocalWorkspace /></ThemeContext.Provider>
}

function LocalWorkspace() {
  const [initial, setInitial] = useState<Initial | null>(null)
  useEffect(() => {
    let mounted = true
    openBoard().then(result => { if (mounted) setInitial(result) }).catch(() => {
      if (mounted) {
        setInitial({
          metadata: createMetadata(DEFAULT_BOARD_TITLE),
          board: seed, viewport: initialViewport, revision: 0, restored: false, error: true,
        })
      }
    })
    return () => { mounted = false }
  }, [])
  return initial ? <ReactFlowProvider><BoardView initial={initial} /></ReactFlowProvider> : <main className="loading">Opening local board…</main>
}

function BoardView({ initial, hosted }: { initial: Initial; hosted?: HostedView }) {
  const resolvedTheme = useResolvedTheme()
  const [canvasModel] = useState(createCanvasProjection)
  const [notice, setNotice] = useState('')
  const [showDrafts, setShowDrafts] = useState(false)
  const [confirmHostedSave, setConfirmHostedSave] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [integrations, setIntegrations] = useState(false)
  const [hostedMessage, setHostedMessage] = useState('')
  const [saveStatus, setSaveStatus] = useState<string>(() => hosted ?
    (hosted.doc.role === 'viewer' || hosted.doc.archivedAt ? 'Read only' : hosted.offline ? 'Offline · cached copy' : 'Saved to workspace') :
    initial.error ? 'Local data unavailable · saving paused' : 'Saved locally')
  const [hostedEditor] = useState(() => hosted && createHostedEditor(hosted.doc, hosted.accountId, initial.viewport,
    (status: HostedStatus, message) => { setSaveStatus(status); setHostedMessage(message ?? '') }))
  const [editor] = useState(() => hostedEditor?.editor ?? createEditor(initial.board, initial.metadata, initial.viewport))
  const {
    history, editorRevision, activeInteraction, viewport, tool, shapeKind, focus, selected, source, target, routing, routeSelection, inspector, inspectorPinned, activeGroupId,
    beginInteraction, endInteraction, dispatchCommand, dispatchTransaction, commitPreparedTransaction, back, forward,
  } = useStore(editor)
  const set = editor.setState
  const { board, metadata } = history.present
  const flow = useReactFlow<WorkspaceNode, Edge>()
  const section = useRef<HTMLElement>(null)
  const cursor = useRef<Point | null>(null)
  const clipboard = useRef<Board | null>(null)
  const textEditing = useRef(false)
  const layoutSerial = useRef(0)
  const layoutTask = useRef<AbortController | null>(null)
  const dragActive = useRef(false)
  const endpointDragActive = useRef(false)
  const suppressPaneClick = useRef(false)
  const frame = useRef<number | undefined>(undefined)
  const pendingDrag = useRef<Record<string, Point>>({})

  const [menu, setMenu] = useState<MenuTarget>({ point: { x: 0, y: 0 } })
  const [dialog, setDialog] = useState<EditorDialog | null>(null)
  const storageRevision = useRef(initial.revision)
  const [saveQueue] = useState(() => {
    let revision = initial.revision
    let conflict = false
    const recoveryId = crypto.randomUUID()
    return createSaveQueue<Parameters<typeof saveBoard>[0]>(async snapshot => {
      const result = await saveBoard(snapshot, revision, recoveryId)
      revision = result.revision
      storageRevision.current = result.revision
      conflict = result.conflict
    }, error => setSaveStatus(error ? 'Could not save locally' : conflict ? 'Conflict · draft backed up' : 'Saved locally'))
  })
  const previousSave = useRef({ present: history.present, viewport })
  const [help, setHelp] = useState(false)
  const [temporaryPan, setTemporaryPan] = useState(false)
  const pan = tool === 'pan' || temporaryPan
  const [drag, setDrag] = useState<Record<string, Point>>({})
  const [dragging, setDragging] = useState(false)
  const connectSourcePort = useRef<{ id: string; anchor?: AnchorSpec } | undefined>(undefined)
  const [semanticDialogId, setSemanticDialogId] = useState<string>()
  const [resizeDraft, setResizeDraft] = useState<{ id: string; position: Point; size: Size } | null>(null)
  const [lineDraft, setLineDraft] = useState<{ ids: string[]; delta: Point } | null>(null)
  const [endpointDraft, setEndpointDraft] = useState<EndpointDraft | null>(null)
  const [endpointSnap, setEndpointSnap] = useState<AttachmentCandidate | null>(null)
  const [showLayers, setShowLayers] = useState(false)
  const [dropTargetId, setDropTargetId] = useState<string | null>(null)

  useEffect(() => {
    if (hostedEditor || initial.error || (previousSave.current.present === history.present && previousSave.current.viewport === viewport)) return
    previousSave.current = { present: history.present, viewport }
    setSaveStatus('Saving…')
    saveQueue.schedule({ board, metadata, viewport })
  }, [board, metadata, history.present, viewport, initial.error, saveQueue, hostedEditor])

  useEffect(() => hostedEditor?.attach(), [hostedEditor])

  useEffect(() => {
    if (hostedEditor) return
    const flush = () => { void saveQueue.flush() }
    const hidden = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', hidden)
      flush()
    }
  }, [saveQueue, hostedEditor])

  useEffect(() => {
    if (hostedEditor ? !hostedEditor.hasDraft : saveStatus !== 'Saving…' && saveStatus !== 'Could not save locally') return
    const warn = (event: BeforeUnloadEvent) => {
      if (hostedEditor) void hostedEditor.flush()
      else void saveQueue.flush()
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [saveStatus, saveQueue, hostedEditor])

  function retrySave() {
    setSaveStatus('Saving…')
    const current = editor.getState()
    saveQueue.schedule({ ...current.history.present, viewport: current.viewport })
    void saveQueue.flush()
  }

  async function downloadRecovery() {
    const currentState = editor.getState()
    const current = { ...currentState.history.present, viewport: currentState.viewport }
    const backup = await exportRecovery(current).catch(() => ({ current, copies: [] }))
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'visual-workspace-recovery.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const clear = () => { set({ focus: null, selected: [], source: null, target: null, routing: null, routeSelection: null, inspector: false }); setNotice('') }
  const choose = (next: Tool) => { clear(); set({ tool: next }) }
  const selectEdge = (id: string, openInspector = inspectorPinned, additive = false) => {
    const entity = editor.getState().history.present.board.entities.find(item => item.id === id)
    if (entity?.kind === 'line') {
      const prevSel = editor.getState().selected
      const nextSel = additive ? toggle(prevSel, id) : [id]
      set({
        focus: null,
        selected: nextSel,
        inspector: openInspector && nextSel.length === 1,
        routing: routing === id ? id : null, routeSelection: null,
        target: null,
      })
      return
    }
    set({ focus: { kind: 'edge', id }, selected: [], inspector: openInspector, routing: routing === id ? id : null, routeSelection: null, target: null })
  }

  const editLink = (id: string, patch: ConnectionUpdatePatch | { geometry?: Link['geometry']; source?: string; target?: string }) => {
    if ('geometry' in patch) {
      dispatchCommand({ type: 'setConnectionGeometry', id, geometry: patch.geometry ?? null })
      return
    }
    if ('source' in patch || 'target' in patch) {
      dispatchCommand({ type: 'reconnectConnection', id, source: patch.source, target: patch.target })
      return
    }
    const changes = patch as ConnectionUpdatePatch
    dispatchCommand({
      type: 'updateConnection',
      id,
      changes: {
        ...(changes.title !== undefined ? { title: changes.title } : {}),
        ...(changes.notes !== undefined ? { notes: changes.notes } : {}),
        ...(changes.category !== undefined ? { category: changes.category } : {}),
        ...(changes.semantics !== undefined ? { semantics: changes.semantics } : {}),
        ...(changes.style !== undefined ? { style: changes.style } : {}),
        ...(changes.labels !== undefined ? { labels: changes.labels } : {}),
      },
    })
  }

  function editLinkText(id: string, patch: ConnectionUpdatePatch, finish?: boolean) {
    if (finish) {
      textEditing.current = false
      endInteraction()
      return
    }
    if (!textEditing.current) beginInteraction('text')
    dispatchCommand({
      type: 'updateConnection',
      id,
      changes: {
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
        ...(patch.category !== undefined ? { category: patch.category } : {}),
        ...(patch.semantics !== undefined ? { semantics: patch.semantics } : {}),
        ...(patch.style !== undefined ? { style: patch.style } : {}),
        ...(patch.labels !== undefined ? { labels: patch.labels } : {}),
      },
    }, { coalesce: textEditing.current })
    textEditing.current = true
  }

  function editEntity(id: string, changes: EntityPatch) {
    dispatchCommand({ type: 'updateEntity', id, changes })
  }

  function editEntityText(id: string, changes: EntityPatch, finish?: boolean) {
    if (finish) {
      textEditing.current = false
      endInteraction()
      return
    }
    if (!textEditing.current) beginInteraction('text')
    dispatchCommand({ type: 'updateEntity', id, changes }, { coalesce: textEditing.current })
    textEditing.current = true
  }

  const toggleBranch = (id: string) => {
    const current = editor.getState().history.present.board
    dispatchCommand({ type: 'setCollapsed', id, collapsed: !current.collapsed.includes(id) })
  }

  const sizes = () => {
    const dimensions = new Map<string, typeof cardSize>()
    for (const node of flow.getNodes()) {
      if (node.type !== 'card') continue
      const width = node.measured?.width ?? node.width ?? cardSize.width
      const height = node.measured?.height ?? node.height ?? cardSize.height
      if (width !== cardSize.width || height !== cardSize.height) dimensions.set(node.id, { width, height })
    }
    return dimensions
  }

  const [gridSnap, setGridSnap] = useState(false)
  const [portEditor, setPortEditor] = useState<{ entityId: string; portId?: string }>()
  const [hoveredPortEntity, setHoveredPortEntity] = useState<string>()
  const [portPreview, setPortPreview] = useState<CustomConnectionPort>()
  useEffect(() => {
    if (!portEditor) return
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setPortEditor(undefined)
      setPortPreview(undefined)
      endInteraction()
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [portEditor, endInteraction])
  const handlers = {
    editSemantic: (id: string) => {
      const entity = board.entities.find(candidate => candidate.id === id)
      if (entity?.kind !== 'semantic') return
      if (entity.semanticType === 'document' || entity.semanticType === 'code') setSemanticDialogId(id)
      else set({ selected: [id], focus: null, inspector: true })
    },
    collapse: toggleBranch,
    select: (id: string, additive?: boolean) => selectEdge(id, inspectorPinned, additive),
    geometry: (id: string, geometry: Link['geometry']) => editLink(id, { geometry }),
    setRouting: (id: string, routing: ConnectorRoutingMode, route: NonNullable<NonNullable<Link['geometry']>['route']>) =>
      dispatchCommand({ type: 'setConnectorRouting', id, routing, route }),
    insertBend: (id: string, point: Point) => editBend(id, 'add', point),
    add: (id: string, where: 'child' | 'above' | 'below') => quickAdd(id, where),
    reparent: connectParent,
    label: (id: string) => setDialog({ kind: 'childLabel', id }),
    resize: (id: string, position: Point, size: Size, finish?: boolean, cancel?: boolean, sizingMode?: 'fixed-width' | 'manual') => {
      if (cancel) {
        if (endpointDragActive.current) suppressPaneClick.current = true
        setResizeDraft(null)
        endInteraction()
        return
      }
      if (finish) {
        setResizeDraft(null)
        dispatchCommand({ type: 'resizeEntity', id, position, size, ...(sizingMode ? { sizingMode } : {}) })
        endInteraction()
        return
      }
      beginInteraction('resize')
      setResizeDraft({ id, position, size })
    },
    moveLine: (id: string, delta: Point, finish?: boolean, cancel?: boolean) => {
      if (cancel) {
        if (endpointDragActive.current) suppressPaneClick.current = true
        setLineDraft(null)
        endInteraction()
        return
      }
      if (finish) {
        setLineDraft(null)
        if (delta.x || delta.y) {
          const sel = editor.getState().selected
          const currentBoard = editor.getState().history.present.board
          const lineIds = sel.includes(id)
            ? sel.filter(itemId => currentBoard.entities.some(e => e.id === itemId && e.kind === 'line'))
            : [id]
          dispatchCommand({ type: 'moveEntities', moves: lineIds.map(lineId => ({ id: lineId, delta })) })
        }
        endInteraction()
        return
      }
      beginInteraction('drag')
      const sel = editor.getState().selected
      const currentBoard = editor.getState().history.present.board
      const lineIds = sel.includes(id)
        ? sel.filter(itemId => currentBoard.entities.some(e => e.id === itemId && e.kind === 'line'))
        : [id]
      setLineDraft({ ids: lineIds, delta })
    },
    dragEndpoint: (id: string, handle: 'start' | 'end', pointer: Point, altKey: boolean, finish?: boolean, cancel?: boolean) => {
      if (cancel) {
        if (endpointDragActive.current) suppressPaneClick.current = true
        endpointDragActive.current = false
        setEndpointDraft(null)
        setEndpointSnap(null)
        endInteraction()
        return
      }
      const snap = !altKey ? model.findSnapTarget(pointer, flow.getZoom()) : undefined
      const endpoint: ConnectorEndpoint = snap
        ? { kind: 'entity', entityId: snap.entity.id, anchor: snap.anchor }
        : { kind: 'free', point: flow.screenToFlowPosition(flow.flowToScreenPosition(pointer)) }
      if (finish) {
        endpointDragActive.current = false
        setEndpointDraft(null)
        setEndpointSnap(null)
        dispatchCommand({ type: 'setConnectorEndpoint', id, handle, endpoint })
        endInteraction()
        return
      }
      endpointDragActive.current = true
      beginInteraction('route')
      setEndpointSnap(snap ?? null)
      setEndpointDraft({ id, handle, endpoint })
    },
  }
  const latest = useRef(handlers)
  latest.current = handlers
  const [events] = useState<typeof handlers>(() => ({
    editSemantic: id => latest.current.editSemantic(id),
    collapse: id => latest.current.collapse(id),
    select: (id, additive) => latest.current.select(id, additive),
    geometry: (id, geometry) => latest.current.geometry(id, geometry),
    setRouting: (id, mode, route) => latest.current.setRouting(id, mode, route),
    insertBend: (id, point) => latest.current.insertBend(id, point),
    add: (id, where) => latest.current.add(id, where),
    reparent: (id, parent) => latest.current.reparent(id, parent),
    label: id => latest.current.label(id),
    resize: (id, position, size, finish, cancel) => latest.current.resize(id, position, size, finish, cancel),
    moveLine: (id, delta, finish, cancel) => latest.current.moveLine(id, delta, finish, cancel),
    dragEndpoint: (id, handle, pointer, altKey, finish, cancel) => latest.current.dragEndpoint(id, handle, pointer, altKey, finish, cancel),
  }))

  const previewBoard = useMemo(() => portEditor && portPreview ? {
    ...board,
    entities: board.entities.map(entity => entity.id === portEditor.entityId && supportsCustomPorts(entity) ? {
      ...entity, ports: entity.ports?.map(port => port.id === portPreview.id ? portPreview : port),
    } : entity),
  } : board, [board, portEditor, portPreview])
  const model = useMemo(() => canvasModel(previewBoard, {
    selected, focus, source: target?.id ?? source, routing, drag, dragging, resizeDraft, lineDraft, endpointDraft,
    dropTargetId, activeGroupId,
    editingNodes: tool === 'select' && !pan && !target, readOnly: hostedEditor?.readOnly, sizes: sizes(),
  }, events), [previewBoard, selected, focus, target, source, routing, drag, dragging, resizeDraft, lineDraft, endpointDraft, dropTargetId, activeGroupId, tool, pan, hostedEditor?.readOnly, events])

  const { graph, active } = model
  const mindmapNodes = useMemo(() => boardMindmapNodes(board), [board])
  const selectedMindmapIds = selected.filter(id => graph.nodes.has(id))
  const singleMindmap = selected.length === 1 ? graph.nodes.get(selectedMindmapIds[0]) : undefined
  const singleEntity = selected.length === 1 ? graph.entities.get(selected[0]) : undefined
  const singleTextEditable = singleEntity && singleEntity.kind !== 'freehand' && singleEntity.kind !== 'semantic' ? singleEntity : undefined
  const activePrimitive = singleEntity && singleEntity.kind !== 'freehand' ? singleEntity : undefined
  const notesCapable = singleEntity &&
    (singleEntity.kind === 'mindmap' || singleEntity.kind === 'shape' || singleEntity.kind === 'sticky' ||
      singleEntity.kind === 'icon' || singleEntity.kind === 'container' || singleEntity.kind === 'line')
    ? singleEntity : undefined
  const notesTarget = active
    ? { item: 'edge' as const, id: active.id }
    : notesCapable ? { item: 'node' as const, id: notesCapable.id } : undefined
  const openNotes = (item: 'node' | 'edge', id: string) => setDialog({ kind: 'notes', item, id })
  const focusNode = (id: string) => set({ focus: { kind: 'node', id }, selected: [id], routing: null, routeSelection: null, inspector: false })
  const [held, setHeld] = useState<string>()
  const [marquee, setMarquee] = useState<{ x: number; y: number; width: number; height: number } | null>(null)
  const marqueeGesture = useRef<{ pointer: number; start: Point; end: Point; active: boolean } | null>(null)
  const [showMinimap, setShowMinimap] = useState(true)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [movingViewport, setMovingViewport] = useState(false)
  const movingViewportRef = useRef(false)
  const pinchActiveRef = useRef(false)
  const [canvasSize, setCanvasSize] = useState({ width: 1280, height: 648 })

  useEffect(() => {
    const el = section.current
    if (!el) return
    let rafId = 0
    let settleTimer: number | undefined
    let pendingDelta = 0
    let pendingPoint: Point = { x: 0, y: 0 }

    const flush = () => {
      rafId = 0
      const delta = pendingDelta
      pendingDelta = 0
      if (!delta) return
      const current = flow.getViewport()
      const next = zoomViewportAtPoint(current, pendingPoint, delta, 0.2, 2.5)
      if (next !== current) flow.setViewport(next)
    }

    const settle = () => {
      settleTimer = undefined
      if (rafId) {
        cancelAnimationFrame(rafId)
        flush()
      }
      pinchActiveRef.current = false
      movingViewportRef.current = false
      setMovingViewport(false)
      const next = flow.getViewport()
      const previous = editor.getState().viewport
      if (next.x !== previous.x || next.y !== previous.y || next.zoom !== previous.zoom) set({ viewport: next })
    }

    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.metaKey) return
      if (event.target instanceof Element && event.target.closest('.nowheel, [role="dialog"]')) return
      const zoomDelta = computeWheelZoomDelta(event.deltaY, event.deltaMode, event.ctrlKey)
      if (!zoomDelta) return
      event.preventDefault()
      event.stopPropagation()
      const rect = el.getBoundingClientRect()
      pendingPoint = { x: event.clientX - rect.left, y: event.clientY - rect.top }
      pendingDelta += zoomDelta
      pinchActiveRef.current = true
      if (!movingViewportRef.current) {
        movingViewportRef.current = true
        setMovingViewport(true)
      }
      if (!rafId) rafId = requestAnimationFrame(flush)
      if (settleTimer !== undefined) window.clearTimeout(settleTimer)
      settleTimer = window.setTimeout(settle, 150)
    }

    el.addEventListener('wheel', onWheel, { passive: false, capture: true })
    return () => {
      el.removeEventListener('wheel', onWheel, { capture: true })
      if (rafId) cancelAnimationFrame(rafId)
      if (settleTimer !== undefined) window.clearTimeout(settleTimer)
      pinchActiveRef.current = false
      movingViewportRef.current = false
    }
  }, [editor, flow, set])

  useEffect(() => {
    const el = section.current
    if (!el) return
    const updateSize = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) setCanvasSize({ width: rect.width, height: rect.height })
    }
    updateSize()
    const observer = new ResizeObserver(updateSize)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    let releaseFrame = 0
    const release = () => {
      cancelAnimationFrame(releaseFrame)
      releaseFrame = requestAnimationFrame(() => setHeld(undefined))
    }
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    window.addEventListener('lostpointercapture', release)
    window.addEventListener('blur', release)
    return () => {
      cancelAnimationFrame(releaseFrame)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      window.removeEventListener('lostpointercapture', release)
      window.removeEventListener('blur', release)
    }
  }, [])

  const pinned = useMemo(() => new Set([
    held, active?.id, target?.id, source, routing, resizeDraft?.id, endpointDraft?.id, ...(lineDraft?.ids ?? []), ...Object.keys(drag),
  ].filter((id): id is string => id !== undefined)), [held, active?.id, target?.id, source, routing, resizeDraft?.id, endpointDraft?.id, lineDraft, drag])

  const scene = useViewportScene(model.nodes, model.edges, initial.viewport, pinned)

  const connectorBounds = (id: string) => {
    const route = model.computedRoutes.get(id)
    return route && enclosing(pathBounds(route.path))
  }
  const mapItems = useMemo(() => {
    const connMap = new Map(board.connections.map(edge => [edge.id, edge]))
    return board.entities.flatMap<MinimapItem>(entity => {
      if (isEffectiveHidden(entity.id, graph.entities, connMap)) return []
      if (isHierarchyParticipant(entity) && graph.representative(entity.id) !== entity.id) return []
      if (entity.kind === 'line' && entity.geometry?.route) {
        const bounds = connectorBounds(entity.id)
        const route = model.computedRoutes.get(entity.id)
        if (bounds && route) return [{ ...bounds, connectorPath: route.path }]
      }
      return [{
        ...getEntityBounds(entity, undefined, id => model.boxes.get(id) ?? model.connectableBoxes.get(id)),
        ink: entity.kind === 'freehand' || entity.kind === 'line',
        container: entity.kind === 'container',
      }]
    })
  }, [board.entities, board.connections, graph, model.boxes, model.connectableBoxes, model.computedRoutes])

  const fitBoundsBox = (boundsBox: { x: number; y: number; width: number; height: number } | undefined) => {
    const size = section.current?.getBoundingClientRect()
    if (!boundsBox || !size || !size.width || !size.height) return
    const leftInset = Math.min(76, size.width * 0.12)
    const rightInset = inspector && (activeLink || activePrimitive) ? Math.min(308, size.width * 0.3) : 20
    const topInset = 20
    const bottomInset = 64
    const safeW = Math.max(240, size.width - leftInset - rightInset)
    const safeH = Math.max(180, size.height - topInset - bottomInset)
    const nextVp = getViewportForBounds(boundsBox, safeW, safeH, 0.2, 1.0, 0.08)
    void flow.setViewport({
      x: nextVp.x + leftInset,
      y: nextVp.y + topInset,
      zoom: nextVp.zoom,
    })
  }
  const fit = () => {
    const resolveBox = (id: string) => model.boxes.get(id) ?? model.connectableBoxes.get(id)
    const allBoxes = board.entities
      .filter(e => !isEffectiveHidden(e.id, graph.entities))
      .map(e => (e.kind === 'line' && e.geometry?.route ? connectorBounds(e.id) : undefined)
        ?? getEntityBounds(e, sizes().get(e.id), resolveBox))
    for (const link of board.connections) {
      if (!link.geometry?.route) continue
      const bounds = connectorBounds(link.id)
      if (bounds) allBoxes.push(bounds)
    }
    if (!allBoxes.length) { fitBoundsBox(scene.bounds); return }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const b of allBoxes) {
      minX = Math.min(minX, b.x); minY = Math.min(minY, b.y)
      maxX = Math.max(maxX, b.x + b.width); maxY = Math.max(maxY, b.y + b.height)
    }
    fitBoundsBox({ x: minX, y: minY, width: maxX - minX, height: maxY - minY })
  }
  const fitSelection = () => {
    const resolveBox = (id: string) => model.boxes.get(id) ?? model.connectableBoxes.get(id)
    const boxes = selected
      .map(id => graph.entities.get(id))
      .filter((e): e is VisualEntity => !!e)
      .map(e => (e.kind === 'line' && e.geometry?.route ? connectorBounds(e.id) : undefined)
        ?? getEntityBounds(e, sizes().get(e.id), resolveBox))
    if (!boxes.length) return
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const b of boxes) {
      minX = Math.min(minX, b.x); minY = Math.min(minY, b.y)
      maxX = Math.max(maxX, b.x + b.width); maxY = Math.max(maxY, b.y + b.height)
    }
    fitBoundsBox({ x: minX, y: minY, width: maxX - minX, height: maxY - minY })
  }

  const fitEntitiesById = (ids: string[]) => {
    const currentBoard = editor.getState().history.present.board
    const entityMap = new Map(currentBoard.entities.map(e => [e.id, e]))
    const resolveBox = (id: string) => {
      const targetEntity = entityMap.get(id)
      return targetEntity && targetEntity.kind !== 'line' ? getEntityBounds(targetEntity) : undefined
    }
    const boxes = ids
      .map(id => entityMap.get(id))
      .filter((e): e is VisualEntity => !!e)
      .map(e => getEntityBounds(e, undefined, resolveBox))
    if (!boxes.length) return
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const b of boxes) {
      minX = Math.min(minX, b.x); minY = Math.min(minY, b.y)
      maxX = Math.max(maxX, b.x + b.width); maxY = Math.max(maxY, b.y + b.height)
    }
    fitBoundsBox({ x: minX, y: minY, width: maxX - minX, height: maxY - minY })
  }

  const bridge = useCanvasBridge({
    enabled: !hosted,
    editor,
    renderCanvas: async (request, state) => {
      const width = section.current?.clientWidth ?? 0
      const height = section.current?.clientHeight ?? 0
      if (width < 1 || height < 1) throw new CanvasRenderError('render_unavailable', 'The canvas view is not mounted.')
      const live = { width, height, viewport: flow.getViewport(), detail: scene.detail }
      const { renderCanvas } = await import('./canvas-render')
      return renderCanvas(request, state, live)
    },
    backupBeforeReplace: async currentSnapshot => {
      await saveRecoveryBackup(currentSnapshot, storageRevision.current)
    },
    viewportController: {
      fitBoard: () => requestAnimationFrame(() => {
        const currentBoard = editor.getState().history.present.board
        fitEntitiesById(currentBoard.entities.map(e => e.id))
      }),
      fitEntities: ids => requestAnimationFrame(() => fitEntitiesById(ids)),
      focusEntity: id => requestAnimationFrame(() => focusNode(id)),
      selectEntities: ids => set({ selected: ids, focus: ids.length === 1 ? { kind: 'node', id: ids[0] } : null }),
    },
    onNotice: setNotice,
  })
  const [pickEdge] = useState(() => (id: string, additive?: boolean) => {
    section.current?.focus()
    latest.current.select(id, additive)
  })

  const customTemplates = useMemo(() => {
    const templates = new Map<string, CustomTemplate>()
    for (const entity of board.entities) {
      if (entity.kind !== 'semantic' || entity.semanticType !== 'custom') continue
      const template = customTemplateSchema.parse(entity.data.template)
      templates.set(JSON.stringify(template), template)
    }
    return [...templates.values()]
  }, [board.entities])
  const semanticDialog = semanticDialogId ? graph.entities.get(semanticDialogId) : undefined
  const semanticReferences = (id: string) => board.entities.filter(entity => entity.id !== id)
    .map(entity => ({ id: entity.id, label: getEntityText(entity) || entity.id }))
  const semanticUpdate = (id: string, changes: EntityPatch) => dispatchCommand({ type: 'updateEntity', id, changes }).ok

  function newSemantic(type: SemanticType, template?: CustomTemplate, at?: Point) {
    const id = crypto.randomUUID()
    const basePoint = at ?? flow.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 })
    const data = type === 'custom' ? template
      ? { title: template.name, template, values: {} }
      : {
          title: 'Custom object',
          template: { ...customTemplateSchema.parse(semanticDefinition('custom').defaults().template), id: crypto.randomUUID() },
          values: {},
        }
      : undefined
    const entity = createSemanticEntity(type, id, basePoint, data)
    if (at) {
      entity.position = { x: at.x - entity.size.width / 2, y: at.y - entity.size.height / 2 }
    } else {
      const bounds = { ...basePoint, ...entity.size }
      for (const offset of [0, 1, -1, 2, -2, 3, -3]) {
        const candidate = { ...bounds, y: basePoint.y + offset * (entity.size.height + 36) }
        if (!scene.nodes.some(node => {
          const x = node.position.x
          const y = node.position.y
          return candidate.x < x + (node.width ?? 0) + 16 && candidate.x + candidate.width + 16 > x &&
            candidate.y < y + (node.height ?? 0) + 16 && candidate.y + candidate.height + 16 > y
        })) {
          entity.position = { x: candidate.x, y: candidate.y }
          break
        }
      }
    }
    if (dispatchCommand({ type: 'createEntity', entity }).ok) {
      set({ selected: [id], focus: null, tool: 'select', inspector: true })
    }
  }

  function dropLibraryItem(payload: LibraryDragPayload, at: Point) {
    if (hostedEditor?.readOnly) return
    if (payload.kind === 'mindmap') {
      createNodeDirect(at)
      return
    }
    if (payload.kind === 'semantic') {
      newSemantic(payload.semanticType, payload.template, at)
      return
    }
    if (!CREATION_TOOLS.has(payload.tool)) return
    const createKind = payload.tool as Exclude<CreateKind, 'line'>
    const id = crypto.randomUUID()
    const defaultSize = DEFAULT_ENTITY_SIZES[createKind]
    const base = createDefaultEntity(createKind, id, at, { shape: payload.shape ?? shapeKind, theme: resolvedTheme }) as Exclude<
      VisualEntity,
      { kind: 'line' } | { kind: 'freehand' }
    >
    const entity = {
      ...base,
      position: { x: at.x - defaultSize.width / 2, y: at.y - defaultSize.height / 2 },
    } as VisualEntity
    if (dispatchCommand({ type: 'createEntity', entity }).ok) {
      set({ selected: [id], focus: null, tool: 'select', inspector: inspectorPinned })
    }
  }

  function createNodeDirect(at?: Point) {
    const id = crypto.randomUUID()
    const base = at ?? flow.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 })
    let position = at ? { x: at.x - cardSize.width / 2, y: at.y - cardSize.height / 2 } : base
    if (!at) {
      for (const offset of [0, 1, -1, 2, -2, 3, -3]) {
        const y = base.y + offset * (cardSize.height + 28)
        if (!mindmapNodes.some(node => Math.abs(node.position.x - base.x) < cardSize.width + 16 &&
          Math.abs(node.position.y - y) < cardSize.height + 16)) {
          position = { x: base.x, y }
          break
        }
      }
    }
    if (dispatchCommand({ type: 'createNode', id, title: 'New node', position }).ok) {
      set({ selected: [id], focus: null, tool: 'select' })
    }
  }

  function newNode(at?: Point, relative?: string, sibling = false) {
    const reference = relative ? graph.nodes.get(relative) : undefined
    const parent = reference && (sibling ? graph.parents.get(reference.id) : reference.id)
    const siblings = parent ? graph.children.get(parent) ?? [] : []
    const owner = parent ? graph.nodes.get(parent) : undefined
    const following = mindmapNodes.filter(node => siblings.includes(node.id))
    const point = at ?? (reference
      ? {
          x: sibling ? reference.position.x : reference.position.x + 260,
          y: Math.max(owner?.position.y ?? reference.position.y, ...following.map(node => node.position.y)) + (sibling || siblings.length ? 75 : 0),
        }
      : cursor.current ?? flow.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }))
    setDialog({ kind: 'name', point, parent: parent || undefined })
  }

  function quickAdd(id: string, where: 'child' | 'above' | 'below') {
    if (where === 'child') { newNode(undefined, id); return }
    const reference = graph.nodes.get(id)
    if (!reference) return
    const { x, y } = reference.position
    const step = where === 'above' ? -75 : 75
    let nextY = y + step
    while (mindmapNodes.some(node => Math.abs(node.position.x - x) < cardSize.width + 8 &&
      Math.abs(node.position.y - nextY) < cardSize.height + 8)) nextY += step
    setDialog({
      kind: 'name',
      point: { x, y: nextY },
      parent: graph.parents.get(id),
      sibling: { id, before: where === 'above' },
    })
  }

  function connectParent(id: string, parent?: string) {
    if (!parent) { startTarget('reparent', id); return }
    const result = dispatchCommand({ type: 'reparentNode', id, parent })
    if (!result.ok) {
      setNotice('Choose a different parent outside this subtree')
      return
    }
    setNotice('')
  }

  function submitName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (dialog?.kind !== 'name') return
    const title = String(new FormData(event.currentTarget).get('title')).trim()
    if (!title) return
    const id = dialog.id ?? crypto.randomUUID()
    if (dialog.id) {
      const targetEntity = graph.entities.get(dialog.id)
      if (!targetEntity || targetEntity.kind === 'mindmap') {
        dispatchCommand({ type: 'updateNode', id: dialog.id, changes: { title } })
      } else if (targetEntity.kind === 'shape') {
        dispatchCommand({ type: 'updateEntity', id: dialog.id, changes: { kind: 'shape', text: title } })
      } else if (targetEntity.kind === 'text' || targetEntity.kind === 'sticky') {
        dispatchCommand({ type: 'updateEntity', id: dialog.id, changes: { kind: targetEntity.kind, content: title } })
      } else if (targetEntity.kind === 'line') {
        dispatchCommand({ type: 'updateEntity', id: dialog.id, changes: { kind: 'line', label: title } })
      } else if (targetEntity.kind === 'icon') {
        dispatchCommand({ type: 'updateEntity', id: dialog.id, changes: { kind: 'icon', label: title } })
      } else if (targetEntity.kind === 'container') {
        dispatchCommand({ type: 'updateEntity', id: dialog.id, changes: { kind: 'container', title } })
      }
    } else {
      dispatchCommand({
        type: 'createNode',
        id,
        title,
        position: dialog.point!,
        ...(dialog.parent ? { parent: dialog.parent } : {}),
        ...(dialog.sibling ? { sibling: dialog.sibling } : {}),
      })
    }
    set({ selected: [id], focus: null, tool: 'select' })
    setDialog(null)
    section.current?.focus()
  }

  function duplicate(ids: string[], subtree = false) {
    const result = dispatchCommand({ type: 'duplicateEntities', ids, subtree })
    if (!result.ok || !result.createdIds.length) return
    const current = editor.getState().history.present.board
    const entitySet = new Set(current.entities.map(e => e.id))
    set({ selected: result.createdIds.filter(id => entitySet.has(id)), focus: null })
  }

  function pasteNodes(at?: Point) {
    if (!clipboard.current) return
    const result = dispatchCommand({ type: 'pasteFragment', fragment: clipboard.current, at })
    if (result.ok && result.createdIds.length) {
      const current = editor.getState().history.present.board
      const entitySet = new Set(current.entities.map(e => e.id))
      set({ selected: result.createdIds.filter(id => entitySet.has(id)), focus: null, tool: 'select' })
    }
  }

  function deleteItems(ids: string[], mode: 'keep-children' | 'subtree') {
    const current = editor.getState().history.present.board
    const entitySet = new Set(current.entities.map(entity => entity.id))
    const linkSet = new Set(current.connections.map(edge => edge.id))
    const entityIds = ids.filter(id => entitySet.has(id))
    const linkIds = ids.filter(id => linkSet.has(id))
    const commands: DocumentCommand[] = [
      ...(entityIds.length ? [{ type: 'deleteEntities' as const, ids: entityIds, mode }] : []),
      ...(linkIds.length ? [{ type: 'deleteConnections' as const, ids: linkIds }] : []),
    ]
    if (commands.length) dispatchTransaction(commands)
    clear()
    setDialog(null)
  }

  function requestDelete(ids: string[]) {
    if (ids.some(id => graph.children.get(id)?.length)) setDialog({ kind: 'delete', ids })
    else deleteItems(ids, 'keep-children')
  }

  function startTarget(kind: 'reparent' | 'source' | 'target', id: string) {
    set({ target: { kind, id }, tool: 'select', source: null, routing: null })
    setNotice(kind === 'reparent'
      ? 'Click a new parent or drag the subtree root onto it · Esc to cancel'
      : 'Click a connectable entity to reconnect · Esc to cancel')
  }

  function finishTarget(id: string) {
    const mode = editor.getState().target
    if (!mode) return
    if (mode.kind === 'reparent') {
      const result = dispatchCommand({ type: 'reparentNode', id: mode.id, parent: id })
      if (!result.ok) {
        setNotice('Choose a different parent outside this subtree')
        return
      }
    } else {
      dispatchCommand({ type: 'reconnectConnection', id: mode.id, [mode.kind]: id })
    }
    set({ target: null })
    setNotice('')
  }

  function resetDrag() {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current)
    frame.current = undefined
    pendingDrag.current = {}
    dragActive.current = false
    setDrag({})
    setDragging(false)
    setDropTargetId(null)
    endInteraction()
  }

  useEffect(() => {
    const interrupt = () => { if (dragActive.current) resetDrag() }
    const unsubscribe = editor.subscribe((state, previous) => {
      if (state.history.present !== previous.history.present && layoutTask.current) {
        layoutTask.current.abort()
      }
    })
    const clearSuppress = () => { suppressPaneClick.current = false }
    window.addEventListener('blur', interrupt)
    window.addEventListener('pointercancel', interrupt)
    window.addEventListener('pointerdown', clearSuppress, true)
    return () => {
      unsubscribe()
      layoutTask.current?.abort()
      if (frame.current !== undefined) cancelAnimationFrame(frame.current)
      window.removeEventListener('blur', interrupt)
      window.removeEventListener('pointercancel', interrupt)
      window.removeEventListener('pointerdown', clearSuppress, true)
    }
  }, [editor])

  function resolveOuterGroupId(compIndex: ReturnType<typeof indexComposition>, id: string, currentActiveGroup: string | null) {
    let cur = id
    while (true) {
      const pId = compIndex.parentById.get(cur)
      if (!pId || pId === currentActiveGroup) break
      const p = compIndex.entityMap.get(pId)
      if (p?.kind !== 'group') break
      cur = pId
    }
    return cur
  }

  function resolveDraggedRoots(
    compIndex: ReturnType<typeof indexComposition>,
    items: readonly WorkspaceNode[],
    currentActiveGroup: string | null,
  ) {
    const mapped = new Map<string, Point>()
    for (const item of items) {
      const origItem = compIndex.entityMap.get(item.id)
      if (!origItem || origItem.kind === 'line') continue
      const targetRootId = resolveOuterGroupId(compIndex, item.id, currentActiveGroup)
      if (mapped.has(targetRootId)) continue
      if (targetRootId === item.id) {
        mapped.set(targetRootId, item.position)
      } else {
        const origRoot = compIndex.entityMap.get(targetRootId)
        if (!origRoot || origRoot.kind === 'line') continue
        const dx = item.position.x - origItem.position.x
        const dy = item.position.y - origItem.position.y
        mapped.set(targetRootId, { x: origRoot.position.x + dx, y: origRoot.position.y + dy })
      }
    }
    const rootIds = deduplicateTransformIds(compIndex, [...mapped.keys()])
    return { rootIds, rootPositions: mapped }
  }

  const trackDrag: OnNodeDrag<WorkspaceNode> = (event, node, dragged) => {
    if (!dragActive.current) return
    const items = dragged.length ? dragged : [node]
    const current = editor.getState()
    const currentBoard = current.history.present.board
    const compIndex = indexComposition(currentBoard)
    const { rootIds, rootPositions } = resolveDraggedRoots(compIndex, items, current.activeGroupId)
    const nextPending: Record<string, Point> = {}
    for (const rootId of rootIds) {
      const rootEntity = compIndex.entityMap.get(rootId)
      const nextPos = rootPositions.get(rootId)
      if (!rootEntity || !nextPos) continue
      nextPending[rootId] = nextPos
      if (rootEntity.kind !== 'line' && isCompositionParent(rootEntity)) {
        const dx = nextPos.x - rootEntity.position.x
        const dy = nextPos.y - rootEntity.position.y
        for (const descId of compositionDescendants(compIndex, rootId)) {
          const desc = compIndex.entityMap.get(descId)
          if (desc && desc.kind !== 'line') {
            nextPending[descId] = { x: desc.position.x + dx, y: desc.position.y + dy }
          }
        }
      }
    }
    pendingDrag.current = nextPending
    const lineIds = current.selected.filter(id =>
      compIndex.entityMap.get(id)?.kind === 'line')
    let lineDelta: Point | null = null
    if (lineIds.length && rootIds.length) {
      const refEntity = compIndex.entityMap.get(rootIds[0])
      const refNext = rootPositions.get(rootIds[0])
      if (refEntity && refEntity.kind !== 'line' && refNext) {
        lineDelta = { x: refNext.x - refEntity.position.x, y: refNext.y - refEntity.position.y }
      }
    }
    let nextDropId: string | null = null
    const altHeld = 'altKey' in event && Boolean(event.altKey)
    if (!altHeld && rootIds.length === 1) {
      const movedEntity = compIndex.entityMap.get(rootIds[0])
      const movedPos = nextPending[rootIds[0]]
      if (movedEntity && movedEntity.kind !== 'line' && movedEntity.kind !== 'group' && movedPos) {
        const curSizes = sizes()
        const movedBox = getEntityBounds({ ...movedEntity, position: movedPos }, curSizes.get(movedEntity.id))
        const excluded = new Set<string>([movedEntity.id, ...compositionDescendants(compIndex, movedEntity.id)])
        const center = { x: movedBox.x + movedBox.width / 2, y: movedBox.y + movedBox.height / 2 }
        const drop = findDeepestContainerAt(center, currentBoard, curSizes, excluded)
        if (drop && drop.id !== movedEntity.parentId) nextDropId = drop.id
      }
    }
    if (frame.current === undefined) {
      frame.current = requestAnimationFrame(() => {
        frame.current = undefined
        setDrag(pendingDrag.current)
        setDropTargetId(nextDropId)
        if (lineDelta && lineIds.length) setLineDraft({ ids: lineIds, delta: lineDelta })
        else setLineDraft(null)
      })
    }
  }

  const finishDrag: OnNodeDrag<WorkspaceNode> = (event, node, dragged) => {
    const active = dragActive.current
    resetDrag()
    setLineDraft(null)
    if (!active) return
    if (target?.kind === 'reparent' && node.id === target.id) {
      const point = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })
      const hit = [...model.nodes].reverse().find(item => item.type === 'card' && item.id !== node.id &&
        point.x >= item.position.x && point.y >= item.position.y &&
        point.x <= item.position.x + cardSize.width && point.y <= item.position.y + cardSize.height)
      if (hit) finishTarget(hit.id)
      return
    }
    if (target) return
    const items = dragged.length ? dragged : [node]
    const currentState = editor.getState()
    const current = currentState.history.present.board
    const compIndex = indexComposition(current)
    const { rootIds, rootPositions } = resolveDraggedRoots(compIndex, items, currentState.activeGroupId)
    const moves: Array<{ id: string; position?: Point; end?: Point; delta?: Point }> = []
    let sharedDelta: Point | undefined
    for (const id of rootIds) {
      const entity = compIndex.entityMap.get(id)
      if (!entity || entity.kind === 'line') continue
      const next = rootPositions.get(entity.id)
      if (!next) continue
      if (next.x !== entity.position.x || next.y !== entity.position.y) {
        if (!sharedDelta) {
          sharedDelta = { x: next.x - entity.position.x, y: next.y - entity.position.y }
        }
        moves.push({ id: entity.id, position: next })
      }
    }
    if (sharedDelta && (sharedDelta.x || sharedDelta.y)) {
      for (const id of currentState.selected) {
        const entity = compIndex.entityMap.get(id)
        if (entity?.kind === 'line' && !rootIds.includes(id)) moves.push({ id: entity.id, delta: sharedDelta })
      }
    }
    const commands: DocumentCommand[] = moves.length ? [{ type: 'moveEntities', moves }] : []
    const altHeld = 'altKey' in event && Boolean(event.altKey)
    if (!altHeld && moves.length && rootIds.length === 1) {
      const movedEntity = compIndex.entityMap.get(rootIds[0])
      const nextPos = rootPositions.get(rootIds[0])
      if (movedEntity && movedEntity.kind !== 'line' && movedEntity.kind !== 'group' && nextPos) {
        const curSizes = sizes()
        const movedBox = getEntityBounds({ ...movedEntity, position: nextPos }, curSizes.get(movedEntity.id))
        const excluded = new Set<string>([movedEntity.id, ...compositionDescendants(compIndex, movedEntity.id)])
        const center = { x: movedBox.x + movedBox.width / 2, y: movedBox.y + movedBox.height / 2 }
        const drop = findDeepestContainerAt(center, current, curSizes, excluded)
        const curParent = movedEntity.parentId ? compIndex.entityMap.get(movedEntity.parentId) : undefined
        if (drop && drop.id !== movedEntity.parentId && !isEffectiveLocked(drop.id, compIndex.entityMap)) {
          commands.push({ type: 'setCompositionParent', ids: [movedEntity.id], parentId: drop.id })
        } else if (!drop && curParent?.kind === 'container') {
          commands.push({ type: 'setCompositionParent', ids: [movedEntity.id], parentId: null })
        }
      }
    }
    if (commands.length === 1) dispatchCommand(commands[0])
    else if (commands.length > 1) dispatchTransaction(commands)
  }

  function openLayout(scope?: LayoutScope | CompositionLayoutScope, ids?: string[], mode?: CompositionLayoutMode) {
    const resolvedIds = ids ?? (selected.length ? selected : selectedMindmapIds)
    const singleSel = resolvedIds.length === 1 ? graph.entities.get(resolvedIds[0]) : undefined
    const inferredScope: LayoutScope | CompositionLayoutScope = scope ??
      (singleSel?.kind === 'container'
        ? 'container'
        : singleSel?.kind === 'mindmap'
          ? 'subtree'
          : resolvedIds.length > 1
            ? 'selection'
            : 'all')
    const inferredMode: CompositionLayoutMode = mode ??
      (singleSel?.kind === 'container'
        ? (singleSel.layout?.mode && singleSel.layout.mode !== 'free' ? singleSel.layout.mode : 'layered')
        : selectedMindmapIds.length > 0 && selectedMindmapIds.length === resolvedIds.length
          ? 'hierarchy'
          : resolvedIds.length > 1
            ? 'layered'
            : mindmapNodes.length >= board.entities.length / 2 && mindmapNodes.length > 0
              ? 'hierarchy'
              : 'layered')
    setDialog({ kind: 'layout', scope: inferredScope, mode: inferredMode, ids: resolvedIds })
  }

  async function runCompositionLayoutNow(options: {
    mode: CompositionLayoutMode
    scope: CompositionLayoutScope
    containerId?: string
    entityIds?: string[]
    direction?: LayoutOptions['direction']
    spacing?: number
    levels?: number
  }) {
    const serial = ++layoutSerial.current
    layoutTask.current?.abort()
    const controller = new AbortController()
    layoutTask.current = controller
    const snapshot = editor.getState().history.present.board
    setNotice('Calculating layout…')
    try {
      const result = await computeCompositionLayout(snapshot, {
        scope: options.scope,
        mode: options.mode,
        containerId: options.containerId,
        entityIds: options.entityIds,
        direction: options.direction,
        spacing: options.spacing,
        levels: options.levels,
        sizes: sizes(),
        signal: controller.signal,
      })
      if (serial !== layoutSerial.current || snapshot !== editor.getState().history.present.board) {
        if (serial === layoutSerial.current) setNotice('Layout skipped because the board changed')
        return
      }
      layoutTask.current = null
      if (!result.commands.length) {
        setNotice(result.warnings[0] ?? 'No visible unlocked entities in this scope')
        return
      }
      if (result.commands.length === 1) dispatchCommand(result.commands[0])
      else dispatchTransaction(result.commands)
      setNotice(result.warnings.length ? result.warnings[0] : 'Layout applied')
    } catch (error) {
      if (serial === layoutSerial.current) {
        setNotice(controller.signal.aborted
          ? 'Layout cancelled because the board or interaction changed'
          : error instanceof Error ? error.message : 'Could not calculate layout')
      }
    } finally {
      if (layoutTask.current === controller) layoutTask.current = null
    }
  }

  async function runLayout(options: LayoutOptions) {
    if (dialog?.kind !== 'layout') return
    const ids = dialog.ids
    setDialog(null)
    if (options.mode !== 'hierarchy' || options.scope === 'container') {
      await runCompositionLayoutNow({
        mode: options.mode,
        scope: options.scope === 'container' ? 'container' : options.scope === 'selection' ? 'selection' : 'all',
        containerId: options.scope === 'container' ? ids[0] : undefined,
        entityIds: ids,
        direction: options.direction,
        spacing: options.spacing,
        levels: options.levels,
      })
      return
    }
    const serial = ++layoutSerial.current
    layoutTask.current?.abort()
    const controller = new AbortController()
    layoutTask.current = controller
    const snapshot = editor.getState().history.present.board
    setNotice('Calculating layout…')
    try {
      const hierScope: LayoutScope = options.scope === 'root' || options.scope === 'subtree' || options.scope === 'selection' ? options.scope : 'all'
      const positions = await layoutBoard(snapshot, hierScope, ids.filter(id => graph.nodes.has(id)), sizes(), options.direction, options.spacing, options.levels, controller.signal)
      if (serial !== layoutSerial.current || snapshot !== editor.getState().history.present.board) {
        if (serial === layoutSerial.current) setNotice('Layout skipped because the board changed')
        return
      }
      layoutTask.current = null
      const layoutMoves = [...positions].map(([id, position]) => ({ id, position }))
      dispatchCommand({ type: 'applyLayoutPositions', positions: layoutMoves })
      setNotice(positions.size ? 'Layout applied' : 'No visible nodes in this scope')
    } catch (error) {
      if (serial === layoutSerial.current) {
        setNotice(controller.signal.aborted
          ? 'Layout cancelled because the board or interaction changed'
          : error instanceof Error && error.name === 'LayoutCollision' ? error.message : 'Could not calculate layout')
      }
    } finally {
      if (layoutTask.current === controller) layoutTask.current = null
    }
  }

  function align(ids: string[], alignment: 'left' | 'top' = 'left') {
    dispatchCommand({ type: 'alignEntities', ids, alignment })
  }

  function groupSelection(ids: string[]) {
    if (ids.length < 2) return
    const groupId = crypto.randomUUID()
    const res = dispatchCommand({ type: 'groupEntities', id: groupId, ids })
    if (res.ok) set({ selected: [groupId], focus: null, inspector: false })
  }

  function ungroupTarget(id: string) {
    const compIndex = indexComposition(editor.getState().history.present.board)
    const members = [...(compIndex.childrenByParent.get(id) ?? [])]
    const res = dispatchCommand({ type: 'ungroupEntity', id })
    if (res.ok) {
      set({
        selected: members,
        activeGroupId: activeGroupId === id ? null : activeGroupId,
        focus: null,
        inspector: false,
      })
    }
  }

  function enterGroup(id: string | null) {
    set({ activeGroupId: id, selected: [], focus: null, inspector: false })
  }

  function parentOptionsFor(entityId: string) {
    const compIndex = indexComposition(board)
    const descendants = new Set(compositionDescendants(compIndex, entityId))
    return board.entities
      .filter(candidate => isCompositionParent(candidate) && candidate.id !== entityId && !descendants.has(candidate.id))
      .map(candidate => ({ id: candidate.id, label: getEntityText(candidate) }))
  }

  function openPorts(id: string) {
    const entity = graph.entities.get(id)
    if (!entity || !supportsCustomPorts(entity) || hostedEditor?.readOnly || isEffectiveLocked(id, graph.entities)) return
    set({ tool: 'select', selected: [id], focus: null, source: null, target: null, routing: null, routeSelection: null, inspector: false })
    setPortEditor({ entityId: id, portId: entity.ports?.[0]?.id })
  }

  function addPort(id: string, position: CustomPortPosition) {
    const entity = graph.entities.get(id)
    if (!entity || !supportsCustomPorts(entity)) return
    const port = { id: crypto.randomUUID(), name: `Port ${(entity.ports?.length ?? 0) + 1}`, position, direction: 'bidirectional' as const }
    if (dispatchCommand({ type: 'upsertPort', entityId: id, port }).ok) setPortEditor({ entityId: id, portId: port.id })
  }

  function connectAt(entityId: string, anchor?: AnchorSpec) {
    const sourceId = editor.getState().source
    if (!sourceId) {
      connectSourcePort.current = { id: entityId, anchor }
      set({ source: entityId })
      return
    }
    const id = crypto.randomUUID()
    const sourceAnchor = connectSourcePort.current?.id === sourceId ? connectSourcePort.current.anchor : undefined
    const result = dispatchCommand({ type: 'createConnection', id, kind: 'relation', source: sourceId, target: entityId,
      sourceAnchor, targetAnchor: anchor })
    connectSourcePort.current = undefined
    set({ source: null })
    if (result.ok) selectEdge(id, true)
  }

  function editPath(id: string) {
    selectEdge(id)
    set({ routing: routing === id ? null : id, inspector: false })
  }

  function canEditRoute(id: string) {
    return !hostedEditor?.readOnly && !model.routes.get(id)?.proxy &&
      !isEffectiveLocked(id, graph.entities, new Map(board.connections.map(link => [link.id, link])))
  }

  function clearBends(id: string) {
    if (!canEditRoute(id)) return
    dispatchCommand({ type: 'setConnectionGeometry', id, geometry: { route: null, waypoints: null, control: null } })
  }

  function setRouteMode(id: string, routing: ConnectorRoutingMode) {
    if (!canEditRoute(id)) return
    const route = model.computedRoutes.get(id)
    const vertices = route?.vertices ?? (route && [route.startPoint, route.endPoint])
    const explicit = routing === 'manual-orthogonal' || routing === 'polyline'
    dispatchCommand({
      type: 'setConnectorRouting', id, routing,
      ...(explicit && route && vertices && vertices.length >= 2 ? { route: routeFrame(route, vertices) } : {}),
    })
  }

  function editBend(id: string, action: 'add' | number, location?: Point) {
    if (!canEditRoute(id)) return
    const input = model.routes.get(id)
    const route = model.computedRoutes.get(id)
    if (!input || !route) return
    const orthogonal = input.style.routing !== 'polyline' && input.style.routing !== 'curve' && input.style.routing !== 'manual'
    const vertices = route.vertices ?? [route.startPoint, route.endPoint]
    const next = action === 'add'
      ? insertRouteBend(vertices, location ?? route.labelBase, orthogonal)
      : removeRouteBend(vertices, action, orthogonal)
    if (next.length < 2 || next.length > 256) return
    dispatchCommand({
      type: 'setConnectorRouting', id, routing: orthogonal ? 'manual-orthogonal' : 'polyline',
      route: routeFrame(route, next),
    })
    selectEdge(id)
  }

  function waypoint(id: string, action: 'add' | number, location?: Point) {
    const input = model.routes.get(id)
    if (!input || input.proxy) return
    const route = routeConnector(input)
    const points = [...route.waypoints]
    if (action === 'add') {
      const sample = location ?? route.labelBase
      const stops = [route.samples[0], ...points, route.samples.at(-1)!]
      let distance = Infinity, index = points.length
      for (let i = 0; i < stops.length - 1; i++) {
        const a = stops[i], b = stops[i + 1]
        const dx = b.x - a.x, dy = b.y - a.y
        const factor = Math.max(0, Math.min(1, ((sample.x - a.x) * dx + (sample.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
        const next = Math.hypot(sample.x - a.x - factor * dx, sample.y - a.y - factor * dy)
        if (next < distance) { distance = next; index = i }
      }
      points.splice(index, 0, sample)
    } else points.splice(action, 1)
    editLink(id, { geometry: { ...input.geometry, waypoints: waypointOffsets(points, input.source, input.target) } })
    const isLine = graph.entities.get(id)?.kind === 'line'
    set(isLine
      ? { routing: id, selected: [id], focus: null, inspector: false }
      : { routing: id, focus: { kind: 'edge', id }, inspector: false, selected: [] })
  }

  function reverse(id: string) {
    dispatchCommand({ type: 'reverseConnection', id })
  }

  function captureMenu(element: Element, x: number, y: number) {
    const rfNode = element.closest('.react-flow__node')?.getAttribute('data-id')
    const edge = element.closest('[data-relation]')?.getAttribute('data-relation') ??
      element.closest('.react-flow__edge')?.getAttribute('data-id')
    const bend = element.closest('[data-bend]')?.getAttribute('data-bend')
    const grip = element.closest('[data-waypoint]')?.getAttribute('data-waypoint')
    setMenu({
      point: flow.screenToFlowPosition({ x, y }),
      node: rfNode ?? undefined,
      edge: edge ?? undefined,
      bend: bend == null ? undefined : Number(bend),
      waypoint: grip == null ? undefined : Number(grip),
    })
  }

  function selectAll() {
    const lineIds = model.edges.filter(edge => edge.type === 'connector-line').map(edge => edge.id)
    set({ selected: [...model.nodes.map(node => node.id), ...lineIds], focus: null, inspector: false })
  }

  function connectorMenu(connector: { id: string; style: Link['style'] }): MenuAction[] {
    const { id } = connector
    if (!canEditRoute(id)) return []
    const legacy = connector.style.routing === 'curve' || connector.style.routing === 'manual'
    return [
      ...(legacy ? [
        { label: 'Edit path', dividerBefore: true, run: () => editPath(id) },
        { label: 'Add waypoint', run: () => waypoint(id, 'add', menu.point) },
        ...(menu.waypoint === undefined ? [] : [{ label: 'Remove waypoint', run: () => waypoint(id, menu.waypoint!) }]),
      ] : []),
      { label: 'Add bend', run: () => editBend(id, 'add', menu.point) },
      ...(menu.bend === undefined ? [] : [{ label: 'Remove bend', run: () => editBend(id, menu.bend!) }]),
      { label: 'Reset to automatic', run: () => setRouteMode(id, 'orthogonal') },
      { label: 'Reset to straight', run: () => setRouteMode(id, 'straight') },
      { label: 'Remove all manual bends', run: () => clearBends(id) },
    ]
  }

  function menuActions(): MenuAction[] {
    const link = menu.edge && board.connections.find(edge => edge.id === menu.edge && edge.kind === 'relation')
    const childLink = menu.edge && board.connections.find(edge => edge.id === menu.edge && edge.kind === 'hierarchy')
    const lineMenuEntity = menu.edge
      ? board.entities.find((entity): entity is LineEntity => entity.id === menu.edge && entity.kind === 'line')
      : undefined
    if (childLink) return [
      { label: 'Edit child link label', run: () => setDialog({ kind: 'childLabel', id: childLink.id }) },
      { label: 'Notes', shortcut: 'notes', run: () => openNotes('edge', childLink.id) },
    ]
    if (lineMenuEntity) {
      return [
        { label: 'Inspect properties', shortcut: 'inspect', run: () => set({ selected: [lineMenuEntity.id], focus: null, inspector: true }) },
        { label: 'Edit label', shortcut: 'rename', run: () => setDialog({ kind: 'name', id: lineMenuEntity.id }) },
        { label: 'Notes', shortcut: 'notes', run: () => openNotes('node', lineMenuEntity.id) },
        ...connectorMenu(lineMenuEntity),
        ...(canEditRoute(lineMenuEntity.id)
          ? [{ label: 'Reverse direction', run: () => reverse(lineMenuEntity.id) }] : []),
        { label: 'Copy', dividerBefore: true, shortcut: 'copy', run: () => { clipboard.current = fragment(board, [lineMenuEntity.id]) } },
        { label: 'Duplicate', shortcut: 'duplicate', run: () => duplicate([lineMenuEntity.id]) },
        { label: 'Delete', dividerBefore: true, shortcut: 'delete', run: () => requestDelete([lineMenuEntity.id]) },
      ]
    }
    if (link) {
      return [
        { label: 'Inspect relationship', run: () => selectEdge(link.id, true) },
        { label: 'Notes', shortcut: 'notes', run: () => openNotes('edge', link.id) },
        { label: 'Focus endpoints', run: () => set({ focus: { kind: 'edge', id: link.id }, selected: [], inspector: false }) },
        ...connectorMenu(link),
        { label: 'Reverse direction', dividerBefore: true, run: () => reverse(link.id) },
        { label: 'Reconnect source', run: () => startTarget('source', link.id) },
        { label: 'Reconnect target', run: () => startTarget('target', link.id) },
        { label: 'Delete relationship', dividerBefore: true, shortcut: 'delete', run: () => requestDelete([link.id]) },
      ]
    }
    const id = menu.node
    if (!id) return [
      { label: 'Add root node', shortcut: 'create', run: () => newNode(menu.point) },
      ...(clipboard.current ? [{ label: 'Paste', shortcut: 'paste' as const, run: () => pasteNodes(menu.point) }] : []),
      { label: 'Select all', dividerBefore: true, shortcut: 'selectAll', run: selectAll },
      { label: 'Auto layout entire canvas', shortcut: 'layout', run: () => openLayout('all', []) },
      { label: 'Fit canvas', run: fit },
      { label: hosted ? 'Export JSON' : 'Import / Export JSON', dividerBefore: true, run: () => setDialog({ kind: 'exchange', tab: hosted ? 'export' : 'import' }) },
      { label: 'Apply Patch JSON', run: () => setDialog({ kind: 'exchange', tab: 'patch' }) },
      { label: 'Rename board', run: () => setDialog({ kind: 'boardTitle' }) },
    ]
    const ids = selected.includes(id) && selected.length > 1 ? selected : [id]
    const entity = ids.length === 1 ? graph.entities.get(id) : undefined
    const mindmap = entity?.kind === 'mindmap' ? entity : undefined
    const ordered = graph.children.get(graph.parents.get(id) ?? '') ?? []
    const canAlign = ids.filter(item => graph.entities.has(item)).length > 1
    const alignLayoutIds = ids.filter(item => graph.nodes.has(item))
    return [
      ...(mindmap ? [
        { label: 'Add child', shortcut: 'child' as const, run: () => newNode(undefined, id) },
        { label: 'Add sibling', shortcut: 'sibling' as const, run: () => newNode(undefined, id, true) },
        { label: 'Rename', dividerBefore: true, shortcut: 'rename' as const, run: () => setDialog({ kind: 'name', id }) },
        { label: 'Notes', shortcut: 'notes' as const, run: () => openNotes('node', id) },
        { label: 'Change node color', run: () => setDialog({ kind: 'color', id }) },
        ...(mindmapNodes.some(node => canReparent(board, id, node.id)) ? [{ label: 'Move to parent', dividerBefore: true, run: () => startTarget('reparent', id) }] : []),
        ...(graph.parents.has(id) ? [{ label: 'Detach subtree', run: () => { dispatchCommand({ type: 'reparentNode', id, parent: null }) } }] : []),
        ...(graph.children.get(id)?.length ? [
          { label: board.collapsed.includes(id) ? 'Expand subtree' : 'Collapse subtree', run: () => toggleBranch(id) },
          { label: 'Duplicate subtree', run: () => duplicate([id], true) },
        ] : []),
        ...(ordered.indexOf(id) > 0 ? [{ label: 'Move earlier among siblings', run: () => { dispatchCommand({ type: 'reorderChild', id, direction: -1 }) } }] : []),
        ...(ordered.indexOf(id) >= 0 && ordered.indexOf(id) < ordered.length - 1 ? [{ label: 'Move later among siblings', run: () => { dispatchCommand({ type: 'reorderChild', id, direction: 1 }) } }] : []),
        { label: 'Focus neighbors', dividerBefore: true, shortcut: 'focus' as const, run: () => focusNode(id) },
        { label: 'Fit selection', run: fitSelection },
        { label: 'Auto layout subtree', shortcut: 'layout' as const, run: () => openLayout('subtree', [id]) },
      ] : entity?.kind === 'semantic' ? [
        { label: 'Edit object', shortcut: 'rename' as const, run: () => handlers.editSemantic(id) },
        { label: 'Inspect properties', shortcut: 'inspect' as const, run: () => set({ selected: [id], focus: null, inspector: true }) },
        { label: 'Focus neighbors', shortcut: 'focus' as const, run: () => focusNode(id) },
        { label: 'Fit selection', run: fitSelection },
      ] : entity && entity.kind !== 'freehand' ? [
        { label: 'Inspect properties', shortcut: 'inspect' as const, run: () => set({ selected: [id], focus: null, inspector: true }) },
        { label: 'Edit text', shortcut: 'rename' as const, run: () => setDialog({ kind: 'name', id }) },
        ...(entity.kind !== 'text' && entity.kind !== 'line' ? [
          { label: 'Notes', shortcut: 'notes' as const, run: () => openNotes('node', id) },
        ] : []),
        { label: 'Focus neighbors', dividerBefore: true, shortcut: 'focus' as const, run: () => focusNode(id) },
        { label: 'Fit selection', run: fitSelection },
      ] : []),
      ...(entity && supportsCustomPorts(entity) && !hostedEditor?.readOnly && !isEffectiveLocked(entity.id, graph.entities)
        ? [{ label: 'Edit ports', run: () => openPorts(entity.id) }] : []),
      { label: 'Copy', dividerBefore: true, shortcut: 'copy', run: () => { clipboard.current = fragment(board, ids) } },
      { label: 'Copy context JSON', run: () => setDialog({ kind: 'exchange', tab: 'context', contextIds: ids }) },
      { label: 'Duplicate', shortcut: 'duplicate', run: () => duplicate(ids) },
      ...(canAlign ? [{ label: 'Align left', dividerBefore: true, run: () => align(ids) }] : []),
      ...(alignLayoutIds.length > 1 ? [{ label: 'Auto layout selection', shortcut: 'layout' as const, run: () => openLayout('selection', alignLayoutIds) }] : []),
      { label: 'Delete', dividerBefore: true, shortcut: 'delete', run: () => requestDelete(ids) },
    ]
  }

  function shortcut(action: Shortcut) {
    if (dialog || semanticDialogId || portEditor) return false
    switch (action) {
      case 'select': case 'pan': case 'connect': case 'draw':
      case 'shape': case 'text': case 'sticky': case 'line': case 'container':
        choose(action); return true
      case 'inspect':
        if (!activeLink && !activePrimitive) return false
        set({ inspector: !inspector }); return true
      case 'library':
        setLibraryOpen(open => !open); return true
      case 'notes': if (!notesTarget) return false; openNotes(notesTarget.item, notesTarget.id); return true
      case 'create': createNodeDirect(); return true
      case 'menu': {
        const keyboardNode = document.activeElement?.closest('.react-flow__node')
        const selector = active ? `.scene-edge[data-id="${CSS.escape(active.id)}"]`
          : selected.at(-1) ? `.react-flow__node[data-id="${CSS.escape(selected.at(-1)!)}"]` : '.react-flow__pane'
        const element = keyboardNode ?? section.current?.querySelector(selector)
        if (!element) return false
        const box = element.getBoundingClientRect()
        element.dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true, cancelable: true, button: 2,
          clientX: box.x + box.width / 2, clientY: box.y + box.height / 2,
        }))
        return true
      }
      case 'layout': openLayout(); return true
      case 'temporaryPan': setTemporaryPan(true); return true
      case 'undo': if (!history.past.length) return false; back(); return true
      case 'redo': if (!history.future.length) return false; forward(); return true
      case 'focus': if (!singleEntity) return false; focusNode(singleEntity.id); return true
      case 'child':
        if (!singleMindmap) return false
        newNode(undefined, singleMindmap.id, false); return true
      case 'sibling':
        if (singleMindmap) { newNode(undefined, singleMindmap.id, true); return true }
        if (singleEntity?.kind === 'semantic') { handlers.editSemantic(singleEntity.id); return true }
        if (singleTextEditable) { setDialog({ kind: 'name', id: singleTextEditable.id }); return true }
        return false
      case 'rename':
        if (singleEntity?.kind === 'semantic') { handlers.editSemantic(singleEntity.id); return true }
        if (!singleTextEditable) return false
        setDialog({ kind: 'name', id: singleTextEditable.id })
        return true
      case 'delete': {
        const current = editor.getState().routeSelection
        if (current?.kind === 'vertex' && (active?.id === current.connectorId || selected.includes(current.connectorId))) {
          editBend(current.connectorId, current.index)
          set({ routeSelection: null })
          return true
        }
        if (active || selected.length) { requestDelete(active ? [active.id] : selected); return true }
        return false
      }
      case 'duplicate': if (!selected.length) return false; duplicate(selected, !!singleMindmap); return true
      case 'copy': if (!selected.length) return false; clipboard.current = fragment(board, selected); return true
      case 'paste': if (!clipboard.current) return false; pasteNodes(cursor.current ?? undefined); return true
      case 'selectAll': {
        const hasAny = model.nodes.length > 0 || model.edges.some(edge => edge.type === 'connector-line')
        if (!hasAny) return false
        selectAll(); return true
      }
      case 'cancel':
        if (editor.getState().routeSelection) { set({ routeSelection: null }); return true }
        if (dragActive.current) { resetDrag(); clear(); return true }
        if (layoutTask.current) { layoutTask.current.abort(); return true }
        if (activeGroupId) { enterGroup(null); return true }
        if (!focus && !source && !target && !routing && !selected.length && !help && !inspector && tool === 'select') return false
        clear(); setHelp(false); if (tool !== 'select') set({ tool: 'select' }); return true
    }
  }
  useShortcuts(shortcut, () => setTemporaryPan(false))

  const activeLink = board.connections.find(link => link.id === active?.id && link.kind === 'relation')
  const portItem = portEditor ? graph.entities.get(portEditor.entityId) : undefined
  const portTarget = portItem && supportsCustomPorts(portItem) && !isEffectiveLocked(portItem.id, graph.entities) ? portItem : undefined
  const portBox = portTarget ? model.boxes.get(portTarget.id) : undefined
  const portCandidates = new Set([hoveredPortEntity, source])
  const updatePort = (port: CustomConnectionPort) => {
    if (portTarget) dispatchCommand({ type: 'upsertPort', entityId: portTarget.id, port })
  }
  const noteEntity = dialog?.kind === 'notes' && dialog.item === 'node' ? graph.entities.get(dialog.id) : undefined
  const noteLink = dialog?.kind === 'notes' && dialog.item === 'edge' ? board.connections.find(c => c.id === dialog.id) : undefined
  const noteItem = noteEntity ?? noteLink
  const noteValue = noteLink
    ? noteLink.notes
    : noteEntity && 'notes' in noteEntity ? (noteEntity.notes ?? '') : ''

  function saveNote(value: string) {
    if (dialog?.kind !== 'notes' || !noteItem) return
    if (value !== noteValue) {
      if (noteLink) dispatchCommand({ type: 'updateConnection', id: dialog.id, changes: { notes: value } })
      else if (noteEntity && (noteEntity.kind === 'mindmap' || noteEntity.kind === 'shape' ||
        noteEntity.kind === 'sticky' || noteEntity.kind === 'icon' || noteEntity.kind === 'container' || noteEntity.kind === 'line')) {
        dispatchCommand({ type: 'updateEntity', id: dialog.id, changes: { kind: noteEntity.kind, notes: value } })
      }
    }
    closeDialog()
  }

  const colorNode = dialog?.kind === 'color' ? graph.nodes.get(dialog.id) : undefined
  const childLabel = dialog?.kind === 'childLabel' ? board.connections.find(link => link.id === dialog.id) : undefined
  const nameTarget = dialog?.kind === 'name' && dialog.id ? graph.entities.get(dialog.id) : undefined
  const closeDialog = () => { setDialog(null); section.current?.focus() }

  const downloadDrafts = () => [...(hostedEditor?.hasDraft ? [hostedEditor.draft()] : []), ...(hosted?.drafts ?? [])].map(draft =>
    <div key={draft.id} className="dialog-actions">
      <span>Revision {draft.baseRevision} · {new Date(draft.updatedAt).toLocaleString()}</span>
      <button type="button" onClick={() => void exportDocument(draft.snapshot).then(payload =>
        downloadJson(draft.snapshot.metadata.title + '-draft', payload))}>Download draft</button>
    </div>)

  if (hostedEditor?.revoked) return <main className="hosted-auth"><section>
    <a href="/hosted">← Workspaces</a><h1>Document access ended</h1><p role="alert">{hostedMessage}</p>
    {downloadDrafts()}
  </section></main>

  return <main className={hosted ? 'workspace hosted-board' : 'workspace'}>
    <header className="topbar">
      <div className="brand"><span className="brand-icon"><LayoutGrid size={15} /></span>
        {hosted ? <a className="hosted-back" href={`/hosted?workspace=${hosted.doc.workspaceId}`}>← Library</a> :
          <>Visual Workspace <a className="hosted-back local-hosted-link" href="/hosted">Hosted</a></>}
      </div>
      <div className="board-name">
        <span className="breadcrumb">Workspace</span><span className="slash">/</span>
        <span className="board-title" title={metadata.title}>{metadata.title}</span>
        <span className="board-meta">· {board.entities.length} {board.entities.length === 1 ? 'item' : 'items'}</span>
        <button type="button" className="icon rename-board" aria-label="Rename board" title="Rename board"
          disabled={hostedEditor?.readOnly} onClick={() => setDialog({ kind: 'boardTitle' })}><Pencil size={13} /></button>
      </div>
      <div className="top-actions">
        {hostedEditor && <><CollaborationStatus collaboration={hostedEditor.collaboration} />
          <button className="topbar-btn" type="button" onClick={() => setSharing(true)}>Share</button>
          <button className="topbar-btn" type="button" onClick={() => setIntegrations(true)}>AI Integrations</button></>}
        {bridge.snapshot && <IntegrationStatus
          snapshot={bridge.snapshot}
          onConnect={bridge.connect}
          onDisconnect={bridge.disconnect}
        />}
        <span className="save" role="status" title={hostedMessage || saveStatus}><i /><span>{saveStatus}</span></span>
        {saveStatus === 'Could not save locally' && <button className="icon" aria-label="Retry save" title="Retry save" onClick={retrySave}>↻</button>}
        {(initial.error || saveStatus === 'Conflict · draft backed up' || saveStatus === 'Could not save locally') &&
          <button className="icon" aria-label="Download recovery copy" title="Download recovery copy" onClick={() => void downloadRecovery()}>↓</button>}
        {hostedEditor?.canRetry && saveStatus !== 'Saving…' &&
          <button className="icon" type="button" title="Retry hosted save" aria-label="Retry hosted save" onClick={() => {
            if (hostedEditor.needsConfirmation) setConfirmHostedSave(true)
            else hostedEditor.retry()
          }}>↻</button>}
        {hostedEditor && (hostedEditor.hasDraft || !!hosted?.drafts.length) &&
          <button type="button" className="topbar-btn" onClick={() => setShowDrafts(true)}>Recover drafts</button>}
        <button type="button" className="topbar-btn" aria-expanded={showLayers} onClick={() => setShowLayers(v => !v)}>
          <Layers size={13} /> Layers
        </button>
        <button type="button" className="topbar-btn" onClick={() => setDialog({ kind: 'exchange', tab: 'export' })}>{hosted ? 'Export' : 'Import / Export'}</button>
        <ThemeSwitch compact />
        <button className="icon" aria-label="Help" onClick={() => setHelp(!help)}><CircleHelp size={18} /></button>
      </div>
    </header>
    <section className="canvas" aria-label="Visual board" ref={section} tabIndex={-1} data-detail={scene.detail}
      onPointerDownCapture={event => {
        if (event.button !== 0 || !(event.target instanceof Element)) return
        hostedEditor?.holdCanvas()
        const element = event.target.closest('[data-relation], .react-flow__node, .scene-edge')
        const id = element?.getAttribute('data-relation') ?? element?.getAttribute('data-id')
        if (id) {
          setHeld(id)
          return
        }
        if (!pan && tool === 'select' && !event.target.closest('.react-flow__panel, .context-bar, .inspector, [role="dialog"], [role="menu"]')) {
          const p = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })
          const pointer = event.pointerId
          const g = { pointer, start: p, end: p, active: false }
          marqueeGesture.current = g
          const onMove = (moveEvent: PointerEvent) => {
            if (moveEvent.pointerId !== pointer || marqueeGesture.current !== g) return
            const next = flow.screenToFlowPosition({ x: moveEvent.clientX, y: moveEvent.clientY })
            g.end = next
            if (!g.active && Math.hypot(next.x - g.start.x, next.y - g.start.y) > 4) {
              g.active = true
              suppressPaneClick.current = true
            }
            if (g.active) {
              setMarquee({
                x: Math.min(g.start.x, g.end.x),
                y: Math.min(g.start.y, g.end.y),
                width: Math.abs(g.end.x - g.start.x),
                height: Math.abs(g.end.y - g.start.y),
              })
            }
          }
          const cleanup = () => {
            window.removeEventListener('pointermove', onMove, true)
            window.removeEventListener('pointerup', onUp, true)
            window.removeEventListener('pointercancel', cleanup, true)
            if (marqueeGesture.current === g) {
              marqueeGesture.current = null
              setMarquee(null)
            }
          }
          const onUp = (upEvent: PointerEvent) => {
            if (upEvent.pointerId !== pointer) return
            const wasActive = g.active
            const box = {
              x: Math.min(g.start.x, g.end.x),
              y: Math.min(g.start.y, g.end.y),
              width: Math.abs(g.end.x - g.start.x),
              height: Math.abs(g.end.y - g.start.y),
            }
            cleanup()
            if (!wasActive) return
            const compIndex = indexComposition(board)
            const ids = new Set<string>()
            for (const entity of board.entities) {
              if (entity.hidden || entity.kind === 'line') continue
              const b = getEntityBounds(entity)
              if (b.x < box.x + box.width && b.x + b.width > box.x && b.y < box.y + box.height && b.y + b.height > box.y) {
                let selectId = entity.id
                while (true) {
                  const pId = compIndex.parentById.get(selectId)
                  if (!pId || pId === activeGroupId) break
                  const parent = compIndex.entityMap.get(pId)
                  if (parent?.kind !== 'group') break
                  selectId = pId
                }
                ids.add(selectId)
              }
            }
            set({ selected: [...ids], focus: null, routing: null, routeSelection: null, inspector: false })
            setTimeout(() => { suppressPaneClick.current = false }, 50)
          }
          window.addEventListener('pointermove', onMove, true)
          window.addEventListener('pointerup', onUp, true)
          window.addEventListener('pointercancel', cleanup, true)
        }
      }}
      onPointerMove={event => {
        cursor.current = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })
        hostedEditor?.collaboration.stage({ cursor: cursor.current })
      }}
      onPointerLeave={() => hostedEditor?.collaboration.stage({ cursor: null })}
      onDragOver={event => {
        if (event.dataTransfer.types.includes(LIBRARY_DRAG_MIME)) {
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
        }
      }}
      onDrop={event => {
        const raw = event.dataTransfer.getData(LIBRARY_DRAG_MIME)
        if (!raw) return
        event.preventDefault()
        try {
          const payload = JSON.parse(raw) as LibraryDragPayload
          const at = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })
          dropLibraryItem(payload, at)
        } catch {
          // Ignore malformed external drag payloads.
        }
      }}>
      <CanvasMenu actions={menuActions()} capture={captureMenu}>
      <ReactFlow<WorkspaceNode, Edge> className={portEditor ? 'editing-ports' : tool === 'connect' ? 'picking-node connecting-ports' : target ? 'picking-node' : undefined} nodes={scene.nodes} nodeTypes={nodeTypes}
        defaultViewport={initial.viewport} proOptions={{ hideAttribution: true }} onInit={() => { if (!initial.restored) fit() }}
        minZoom={0.2} maxZoom={2.5}
        onMoveStart={() => {
          if (!movingViewportRef.current) {
            movingViewportRef.current = true
            setMovingViewport(true)
          }
        }}
        onMoveEnd={(_event, next) => {
          if (pinchActiveRef.current) return
          movingViewportRef.current = false
          setMovingViewport(false)
          const previous = editor.getState().viewport
          if (next.x !== previous.x || next.y !== previous.y || next.zoom !== previous.zoom) set({ viewport: next })
        }}
        colorMode={resolvedTheme} nodesConnectable={false} deleteKeyCode={null} selectionKeyCode={null} panActivationKeyCode={null}
        panOnScroll
        nodesDraggable={!portEditor && !hostedEditor?.readOnly && !pan && tool === 'select'} panOnDrag={pan ? [0, 1] : [1]} snapToGrid={gridSnap} snapGrid={[22, 22]}
        onNodeDragStart={() => {
          ++layoutSerial.current
          layoutTask.current?.abort()
          dragActive.current = true
          beginInteraction('drag')
          setDragging(true)
          setNotice(current => current === 'Calculating layout…' ? 'Layout skipped because node dragging started' : current)
        }}
        onNodeDrag={trackDrag} onNodeDragStop={finishDrag}
        onNodeMouseEnter={(_, node) => setHoveredPortEntity(node.id)}
        onNodeMouseLeave={(_, node) => setHoveredPortEntity(current => current === node.id ? undefined : current)}
        onPaneClick={() => {
          if (portEditor) return
          section.current?.focus()
          if (suppressPaneClick.current) { suppressPaneClick.current = false; return }
          clear()
        }}
        onNodeDoubleClick={(_event, node) => {
          if (!pan && graph.entities.get(node.id)?.kind === 'semantic' && tool === 'select') {
            handlers.editSemantic(node.id)
            return
          }
          section.current?.focus()
          if (pan || tool !== 'select') return
          const entity = graph.entities.get(node.id)
          if (!entity || entity.kind === 'freehand') return
          if (entity.kind === 'group') {
            enterGroup(entity.id)
            return
          }
          const compIndex = indexComposition(board)
          let outerGroup: string | undefined
          let cur = entity.id
          while (true) {
            const pId = compIndex.parentById.get(cur)
            if (!pId || pId === activeGroupId) break
            const p = compIndex.entityMap.get(pId)
            if (p?.kind !== 'group') break
            outerGroup = pId
            cur = pId
          }
          if (outerGroup) {
            enterGroup(outerGroup)
            return
          }
          set({ selected: [node.id], focus: null, inspector: entity.kind !== 'mindmap' })
          if (entity.kind === 'mindmap') setDialog({ kind: 'name', id: node.id })
        }}
        onNodeClick={(event, node) => {
          section.current?.focus()
          if (pan || portEditor) return
          const clickedEntity = graph.entities.get(node.id)
          if (target) {
            if (target.kind === 'reparent') {
              if (clickedEntity && isHierarchyParticipant(clickedEntity)) finishTarget(node.id)
              return
            }
            if (clickedEntity && isConnectableEntity(clickedEntity)) finishTarget(node.id)
            return
          }
          if (tool === 'connect' && clickedEntity && isConnectableEntity(clickedEntity)) {
            const portId = event.target instanceof Element ? event.target.closest('[data-port-id]')?.getAttribute('data-port-id') : null
            const anchor = portId && semanticPortIds(clickedEntity).includes(portId) ? { mode: 'port' as const, portId } : undefined
            connectAt(node.id, anchor)
            return
          }
          if (tool !== 'select') return
          const compIndex = indexComposition(board)
          let selectId = node.id
          while (true) {
            const pId = compIndex.parentById.get(selectId)
            if (!pId || pId === activeGroupId) break
            const p = compIndex.entityMap.get(pId)
            if (p?.kind !== 'group') break
            selectId = pId
          }
          const targetEntity = graph.entities.get(selectId) ?? clickedEntity
          if (event.metaKey || event.ctrlKey) {
            focusNode(selectId)
          } else {
            const nextSel = event.shiftKey ? toggle(selected, selectId) : [selectId]
            const openInspector = inspectorPinned && nextSel.length === 1 && !!targetEntity && targetEntity.kind !== 'freehand'
            set({ focus: null, routing: null, routeSelection: null, selected: nextSel, inspector: openInspector })
          }
        }}>
        <RouteHandleContext.Provider value={{
          selection: routeSelection,
          select: selection => set({ routeSelection: selection }),
          drag: active => active ? beginInteraction('route') : endInteraction(),
        }}>
        <EdgeLayer edges={scene.edges} select={pickEdge} detail={scene.detail} active={held ?? active?.id}
          sparse={model.nodes.length < 40} />
        </RouteHandleContext.Provider>
        <ViewportPortal>
          <SnapIndicatorSvg candidate={endpointSnap} />
          {portTarget && portBox && <PortEditorOverlay key={portTarget.id} entity={portTarget} box={portBox}
            selected={portEditor?.portId} onSelect={portId => setPortEditor({ entityId: portTarget.id, portId })}
            onAdd={position => addPort(portTarget.id, position)} onUpdate={updatePort} onPreview={setPortPreview}
            onDrag={active => active ? beginInteraction('route') : endInteraction()} />}
          {!portEditor && !pan && (tool === 'select' || tool === 'connect' || tool === 'line' || endpointSnap) && [...portCandidates].map(id => {
            if (!id || endpointSnap?.entity.id === id) return null
            const entity = graph.entities.get(id)
            const box = model.boxes.get(id)
            return entity && supportsCustomPorts(entity) && entity.ports?.length && box
              ? <PortDots key={id} entity={entity} box={box}
                  onChoose={tool === 'connect' ? port => connectAt(id, { mode: 'port', portId: port.id }) : undefined} />
              : null
          })}
          {marquee && (
            <svg className="draft-primitive" width="1" height="1" aria-hidden="true">
              <rect
                x={marquee.x}
                y={marquee.y}
                width={marquee.width}
                height={marquee.height}
                fill="rgba(125, 165, 212, 0.12)"
                stroke="#7da5d4"
                strokeWidth={1.25}
              />
            </svg>
          )}
        </ViewportPortal>
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.15} color="var(--ui-grid-dot)" />
        <Toolbar
          active={pan ? 'pan' : tool}
          shapeKind={shapeKind}
          libraryOpen={libraryOpen}
          onToggleLibrary={open => setLibraryOpen(current => open ?? !current)}
          choose={choose}
          chooseShape={nextShape => set({ shapeKind: nextShape })}
          create={() => createNodeDirect()}
          createSemantic={newSemantic}
          customTemplates={customTemplates}
          layout={() => openLayout()}
        />
        <Panel position="bottom-left" className="nav-dock" aria-label="History and viewport controls">
          <button aria-label="Undo" title={hint('undo')} disabled={!history.past.length} onClick={back}><Undo2 size={15} /></button>
          <button aria-label="Redo" title={hint('redo')} disabled={!history.future.length} onClick={forward}><Redo2 size={15} /></button>
          <span className="divider" />
          <button aria-label="Zoom out" title="Zoom out" onClick={() => void flow.zoomOut()}><Minus size={15} /></button>
          <span>{Math.round(viewport.zoom * 100)}%</span>
          <button aria-label="Zoom in" title="Zoom in" onClick={() => void flow.zoomIn()}><Plus size={15} /></button>
          <button aria-label="Fit board" title="Fit board" onClick={fit}><Maximize size={14} /></button>
          <button aria-label="Snap to grid" aria-pressed={gridSnap} title="Toggle grid snapping" onClick={() => setGridSnap(value => !value)}><LayoutGrid size={14} /></button>
          <button aria-label="Show minimap" aria-pressed={showMinimap} title="Toggle minimap" onClick={() => setShowMinimap(value => !value)}>⊡</button>
        </Panel>
        {showMinimap && board.entities.length > 0 && <BoardMinimap items={mapItems} />}
        <Drawing active={tool === 'draw' && !pan} commit={stroke => { dispatchCommand({ type: 'createEntity', entity: stroke }) }} />
        <PrimitiveCreator
          active={CREATION_TOOLS.has(tool) && !pan}
          kind={(CREATION_TOOLS.has(tool) ? tool : 'shape') as CreateKind}
          shapeKind={shapeKind}
          findSnap={(pointer, zoom, excludedIds, oppositePoint) =>
            model.findSnapTarget(pointer, zoom, { excludedIds, oppositePoint })}
          commit={entity => {
            suppressPaneClick.current = true
            dispatchCommand({ type: 'createEntity', entity })
            set({ selected: [entity.id], focus: null, tool: 'select', inspector: inspectorPinned })
          }}
          commitConnector={(start, end) => {
            suppressPaneClick.current = true
            const id = crypto.randomUUID()
            const result = dispatchCommand({ type: 'createConnector', id, start, end })
            if (!result.ok) return
            const promoted = start.kind === 'entity' && end.kind === 'entity'
            set(promoted
              ? { selected: [], focus: { kind: 'edge', id }, tool: 'select', inspector: inspectorPinned }
              : { selected: [id], focus: null, tool: 'select', inspector: inspectorPinned })
          }}
          cancel={() => set({ tool: 'select' })}
        />
        {hostedEditor && <RemoteCursors
          collaboration={hostedEditor.collaboration}
          resolveTarget={id => model.boxes.get(id) ?? model.connectableBoxes.get(id)}
        />}
      </ReactFlow>
      </CanvasMenu>
      <ContextBar
        selectedEntities={selected.map(id => graph.entities.get(id)).filter((e): e is VisualEntity => !!e)}
        activeLink={activeLink}
        resolveEntityBox={id => model.boxes.get(id) ?? model.connectableBoxes.get(id)}
        routeBounds={(() => {
          const id = activeLink?.id ?? (singleEntity?.kind === 'line' ? singleEntity.id : undefined)
          return id ? connectorBounds(id) : undefined
        })()}
        avoidRoutePoints={(() => {
          const id = activeLink?.id ?? (singleEntity?.kind === 'line' ? singleEntity.id : undefined)
          const computed = id ? model.computedRoutes.get(id) : undefined
          return computed ? (computed.vertices ?? computed.samples) : undefined
        })()}
        edgePoint={(activeLink || singleEntity?.kind === 'line') ? (() => {
          const targetId = activeLink?.id ?? singleEntity?.id
          if (!targetId) return undefined
          const r = model.routes.get(targetId)
          if (!r) return undefined
          const routed = routeConnector(r)
          const minY = Math.min(routed.label.y, ...routed.extraLabels.map(item => item.box.y))
          return { x: routed.label.x, y: minY }
        })() : undefined}
        viewport={viewport}
        canvasSize={canvasSize}
        sizes={sizes()}
        inspectorOpen={inspector && (!!activeLink || !!activePrimitive)}
        hidden={
          !!portEditor ||
          dragging ||
          movingViewport ||
          activeInteraction === 'drag' ||
          activeInteraction === 'route' ||
          !!resizeDraft ||
          !!lineDraft ||
          pan ||
          tool === 'draw' ||
          CREATION_TOOLS.has(tool) ||
          !!target ||
          help ||
          !!dialog
        }
        onAddChild={id => newNode(undefined, id, false)}
        onAddSibling={id => newNode(undefined, id, true)}
        onUpdateNodeTone={(id, tone, color) => {
          dispatchCommand({ type: 'updateNode', id, changes: { tone, ...(color !== undefined ? { color } : {}) } })
        }}
        onUpdateEntity={(id, changes) => editEntity(id, changes)}
        onUpdateLink={(id, patch) => editLink(id, patch)}
        onRouting={setRouteMode}
        onClearBends={clearBends}
        onReverseLink={(id, representationOnly) => {
          dispatchCommand({ type: 'reverseConnection', id, ...(representationOnly ? { representationOnly: true } : {}) })
        }}
        onStartConnect={id => {
          connectSourcePort.current = undefined
          set({ tool: 'connect', source: id, selected: [], focus: null, inspector: false })
        }}
        onFocusEntity={id => focusNode(id)}
        onLayoutSubtree={id => setDialog({ kind: 'layout', scope: 'subtree', ids: [id] })}
        onDuplicate={(ids, subtree) => duplicate(ids, subtree)}
        onDelete={ids => {
          if (activeLink && ids.includes(activeLink.id)) {
            dispatchCommand({ type: 'deleteConnections', ids: [activeLink.id] })
            clear()
          } else {
            requestDelete(ids)
          }
        }}
        onOpenNotes={(kind, id) => openNotes(kind, id)}
        onToggleInspector={() => {
          if (!activeLink && !activePrimitive) return
          set({ inspector: !inspector })
        }}
        onEditPath={activeLink && !active?.proxy ? id => editPath(id) : undefined}
        onGroup={ids => groupSelection(ids)}
        onUngroup={id => ungroupTarget(id)}
        onEnterGroup={id => enterGroup(id)}
        onAlign={(ids, alignment) => align(ids, alignment)}
        onDistribute={(ids, axis) => { dispatchCommand({ type: 'distributeEntities', ids, axis }) }}
        onFitContainer={id => { dispatchCommand({ type: 'fitContainer', id }) }}
        onLayoutContainer={id => {
          const container = graph.entities.get(id)
          if (container?.kind !== 'container') return
          const mode = container.layout?.mode && container.layout.mode !== 'free' ? container.layout.mode : 'layered'
          void runCompositionLayoutNow({ mode, scope: 'container', containerId: id })
        }}
        onToggleLock={(ids, locked) => { dispatchCommand({ type: 'setCompositionFlags', ids, locked }) }}
      />
      {showLayers && (
        <LayersPanel
          board={board}
          selected={selected}
          activeEdgeId={activeLink?.id}
          activeGroupId={activeGroupId}
          onSelectEntity={(id, additive) => {
            const next = additive ? toggle(selected, id) : [id]
            set({ selected: next, focus: null, routing: null, routeSelection: null, inspector: inspectorPinned && next.length === 1 })
          }}
          onSelectEdge={id => selectEdge(id, inspectorPinned)}
          onEnterGroup={id => enterGroup(id)}
          onToggleFlags={(ids, patch) => { dispatchCommand({ type: 'setCompositionFlags', ids, ...patch }) }}
          onReorder={(ids, action) => { dispatchCommand({ type: 'reorderEntities', ids, action }) }}
          onClose={() => setShowLayers(false)}
        />
      )}
      {activeGroupId && (() => {
        const groupEntity = graph.entities.get(activeGroupId)
        if (!groupEntity || groupEntity.kind !== 'group') return null
        return (
          <div className="active-group-banner" role="status">
            <span>Editing group: <strong>{groupEntity.name || 'Group'}</strong></span>
            <button type="button" onClick={() => enterGroup(null)}>Done</button>
          </div>
        )
      })()}
      {activeLink && inspector && (
        <Inspector
          key={activeLink.id}
          link={activeLink}
          databaseEndpoints={[activeLink.source, activeLink.target].every(id => {
            const entity = graph.entities.get(id)
            return entity?.kind === 'semantic' && entity.semanticType === 'erd-table'
          })}
          update={patch => editLink(activeLink.id, patch)}
          text={(patch, finish) => editLinkText(activeLink.id, patch, finish)}
          close={() => set({ inspector: false, inspectorPinned: false })}
          pinned={inspectorPinned}
          togglePin={() => set({ inspectorPinned: !inspectorPinned })}
          reverse={() => dispatchCommand({ type: 'reverseConnection', id: activeLink.id })}
          openNotes={() => openNotes('edge', activeLink.id)}
          onRouting={canEditRoute(activeLink.id) ? mode => setRouteMode(activeLink.id, mode) : undefined}
          routing={!canEditRoute(activeLink.id) ? undefined : {
            active: routing === activeLink.id,
            toggle: () => editPath(activeLink.id),
            add: () => editBend(activeLink.id, 'add'),
            reset: () => setRouteMode(activeLink.id, 'orthogonal'),
          }}
        />
      )}
      {semanticDialog?.kind === 'semantic' && (
        <SemanticDocumentDialog key={semanticDialog.id}
          entity={semanticDialog} close={() => setSemanticDialogId(undefined)}
          openReference={id => { setSemanticDialogId(undefined); focusNode(id) }}
          locked={isEffectiveLocked(semanticDialog.id, graph.entities)}
          references={semanticReferences(semanticDialog.id)} update={changes => semanticUpdate(semanticDialog.id, changes)} />
      )}
      {portTarget && <PortEditorPanel key={portTarget.id} ports={portTarget.ports ?? []} selected={portEditor?.portId}
        onSelect={portId => setPortEditor({ entityId: portTarget.id, portId })}
        onAdd={position => addPort(portTarget.id, position)} onUpdate={updatePort}
        onDelete={(portId, replacement) => {
          const result = dispatchCommand({ type: 'deletePort', entityId: portTarget.id, portId, replacement })
          if (!result.ok) setNotice(result.issues[0]?.message ?? 'Could not delete port')
          else setPortEditor({ entityId: portTarget.id })
          return result.ok
        }}
        onClose={() => { setPortEditor(undefined); setPortPreview(undefined); endInteraction() }} />}
      {!portEditor && !activeLink && activePrimitive && inspector && (
        <EntityInspector
          key={activePrimitive.id}
          entity={activePrimitive}
          onEditPorts={!hostedEditor?.readOnly && supportsCustomPorts(activePrimitive) && !isEffectiveLocked(activePrimitive.id, graph.entities)
            ? () => openPorts(activePrimitive.id) : undefined}
          semanticUpdate={changes => semanticUpdate(activePrimitive.id, changes)}
          semanticLocked={activePrimitive.kind === 'semantic' && isEffectiveLocked(activePrimitive.id, graph.entities)}
          semanticForeignKeyPorts={activePrimitive.kind === 'semantic' && activePrimitive.semanticType === 'erd-table'
            ? [...(model.foreignKeyPorts.get(activePrimitive.id) ?? [])] : undefined}
          semanticReferences={activePrimitive.kind === 'semantic' ? semanticReferences(activePrimitive.id) : undefined}
          update={changes => editEntity(activePrimitive.id, changes)}
          text={(changes, finish) => editEntityText(activePrimitive.id, changes, finish)}
          close={() => set({ inspector: false, inspectorPinned: false })}
          pinned={inspectorPinned}
          togglePin={() => set({ inspectorPinned: !inspectorPinned })}
          move={position => dispatchCommand({ type: 'moveEntities', moves: [{ id: activePrimitive.id, position }] })}
          resize={size => dispatchCommand({ type: 'resizeEntity', id: activePrimitive.id, size })}
          openNotes={() => openNotes('node', activePrimitive.id)}
          onRouting={activePrimitive.kind === 'line' && canEditRoute(activePrimitive.id)
            ? mode => setRouteMode(activePrimitive.id, mode) : undefined}
          onDetachEndpoint={activePrimitive.kind === 'line'
            ? handle => {
                const line = activePrimitive
                const ep = handle === 'start' ? line.start : line.end
                if (ep.kind !== 'entity') return
                const routed = routeConnectorSnapshot(lineToConnectorSnapshot(line), graph.entities, {
                  representative: hierarchy(board).representative,
                })
                const pt = handle === 'start' ? routed.result.startPoint : routed.result.endPoint
                dispatchCommand({ type: 'setConnectorEndpoint', id: line.id, handle, endpoint: { kind: 'free', point: pt } })
              }
            : undefined}
          compositionParents={parentOptionsFor(activePrimitive.id)}
          onSetParent={parentId => { dispatchCommand({ type: 'setCompositionParent', ids: [activePrimitive.id], parentId }) }}
          onSetFlags={patch => { dispatchCommand({ type: 'setCompositionFlags', ids: [activePrimitive.id], ...patch }) }}
          onReorder={action => { dispatchCommand({ type: 'reorderEntities', ids: [activePrimitive.id], action }) }}
          onEnterGroup={activePrimitive.kind === 'group' ? () => enterGroup(activePrimitive.id) : undefined}
          onUngroup={activePrimitive.kind === 'group' ? () => ungroupTarget(activePrimitive.id) : undefined}
          onFitContainer={activePrimitive.kind === 'container' ? () => { dispatchCommand({ type: 'fitContainer', id: activePrimitive.id }) } : undefined}
          onLayoutContainer={activePrimitive.kind === 'container'
            ? () => {
                const mode = activePrimitive.layout?.mode && activePrimitive.layout.mode !== 'free' ? activePrimitive.layout.mode : 'layered'
                void runCompositionLayoutNow({ mode, scope: 'container', containerId: activePrimitive.id })
              }
            : undefined}
        />
      )}
      {board.entities.length === 0 && (
        <div className="empty-board-hint" role="note" aria-label="Empty canvas guide">
          <strong>Blank visual canvas</strong>
          <p>Use the left rail or shortcuts: <code>N</code> mindmap node · <code>R</code> shape · <code>T</code> text · <code>S</code> sticky · <code>G</code> frame · <code>P</code> draw.</p>
        </div>
      )}
      {help && <aside className="help"><button className="icon" aria-label="Close help" onClick={() => setHelp(false)}><X size={16} /></button>
        <strong>Canvas shortcuts</strong><p>V Select · H Pan · C Connect · P Draw · R Shape · T Text · S Sticky · G Frame · A Line · N Node · I Inspect · L Layout · F Focus · M Notes</p>
        <p>Right-click to edit. Hold Space to pan. Ctrl / ⌘ + click focuses one hop.</p><button onClick={() => void downloadRecovery()}>Download board and recovery copies</button></aside>}
    </section>
    <footer><span role="status"><AudioLines size={14} />{hostedMessage || notice || (routing ? 'Drag the path handles · right-click to edit waypoints' :
      focus ? 'Focus active · Esc to clear' : source ? 'Choose a target entity' : tool === 'draw' ? 'Drag to draw a stroke' :
        CREATION_TOOLS.has(tool) ? `Click or drag to place ${tool} · Esc to cancel` : 'Right-click for canvas actions')}</span>
      {hostedEditor && <Collaborators collaboration={hostedEditor.collaboration} />}
      <span><i className="legend blue-dot" /> Hierarchy <i className="legend purple-dot" /> Relationship</span></footer>
    {dialog?.kind === 'notes' && noteItem && <NotesDialog
      title={noteLink ? (noteLink.title || (noteLink.kind === 'hierarchy' ? 'Child' : 'Relationship')) : getEntityText(noteEntity!)}
      value={noteValue} save={saveNote} close={closeDialog}
      preview={noteLink?.kind === 'relation' ? {
        shown: board.openNotes.includes(noteLink.id),
        toggle: value => {
          const cmds: DocumentCommand[] = [
            ...(value !== noteLink.notes
              ? [{ type: 'updateConnection' as const, id: noteLink.id, changes: { notes: value } }]
              : []),
            { type: 'setNoteOpen', id: noteLink.id, open: !board.openNotes.includes(noteLink.id) },
          ]
          dispatchTransaction(cmds)
          closeDialog()
        },
      } : undefined} />}
    {dialog?.kind === 'exchange' && <ExchangeDialog
      initialTab={dialog.tab}
      exportOnly={!!hosted}
      onExportFull={hosted ? async () => {
        try { downloadJson(metadata.title, await api(documentPath(hosted.doc.id) + '/export')) }
        catch (error) { setNotice(error instanceof Error ? error.message : 'Export failed.') }
      } : undefined}
      snapshot={{ board, metadata, viewport }}
      editorRevision={hostedEditor?.revision ?? editorRevision}
      selectedNodeIds={dialog.contextIds ?? (selected.length ? selected : selectedMindmapIds)}
      getCurrent={() => {
        const current = editor.getState()
        return {
          documentId: current.history.present.metadata.id,
          editorRevision: current.editorRevision,
          activeInteraction: current.activeInteraction,
          snapshot: { ...current.history.present, viewport: current.viewport },
        }
      }}
      backupBeforeReplace={async currentSnapshot => {
        await saveRecoveryBackup(currentSnapshot, storageRevision.current)
      }}
      commitPreparedTransaction={commitPreparedTransaction}
      onApplied={(message, nextViewport) => {
        if (nextViewport) void flow.setViewport(nextViewport)
        setNotice(message)
      }}
      close={closeDialog}
    />}
    {integrations && hosted && <AgentIntegrations workspaceId={hosted.doc.workspaceId} documentId={hosted.doc.id}
      close={() => setIntegrations(false)} />}
    {sharing && hosted && <ShareDialog workspaceId={hosted.doc.workspaceId} accountId={hosted.accountId}
      close={() => setSharing(false)} />}
    {showDrafts && hosted && <Dialog title="Recover hosted drafts" close={() => setShowDrafts(false)}>
      <p>Download a draft as a complete document. Use Import JSON in your library to open it as a separate hosted document.</p>
      {downloadDrafts()}
    </Dialog>}
    {confirmHostedSave && hostedEditor && <Dialog title="Confirm destructive save" close={() => setConfirmHostedSave(false)}>
      <p>Apply these destructive changes to the hosted document?</p>
      <div className="dialog-actions">
        <button type="button" onClick={() => setConfirmHostedSave(false)}>Cancel</button>
        <button type="button" className="primary" onClick={() => {
          setConfirmHostedSave(false)
          hostedEditor.retry(true)
        }}>Apply changes</button>
      </div>
    </Dialog>}
    {dialog?.kind === 'boardTitle' && <Dialog title="Rename board" close={closeDialog}>
      <form onSubmit={event => {
        event.preventDefault()
        const title = String(new FormData(event.currentTarget).get('title')).trim()
        if (!title) return
        dispatchCommand({ type: 'renameDocument', title })
        closeDialog()
      }}>
        <label>Board title<input autoFocus required name="title" defaultValue={metadata.title} /></label>
        <button className="primary" type="submit">Save title</button>
      </form>
    </Dialog>}
    {dialog?.kind === 'name' && <Dialog title={dialog.id ? 'Edit text' : 'Add node'} close={closeDialog}>
      <form onSubmit={submitName}>
        <label>Node title
          <textarea
            autoFocus
            required
            rows={3}
            name="title"
            defaultValue={nameTarget ? getEntityText(nameTarget) : ''}
            onKeyDown={event => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault()
                event.currentTarget.form?.requestSubmit()
              }
            }}
          />
        </label>
        <div className="dialog-actions">
          <button className="primary" type="submit">{dialog.id ? 'Save name' : 'Create node'}</button>
        </div>
      </form>
    </Dialog>}
    {colorNode && <Dialog title="Node color" close={closeDialog}>
      <form onSubmit={event => {
        event.preventDefault()
        const color = String(new FormData(event.currentTarget).get('color'))
        if (/^#[0-9a-f]{6}$/i.test(color)) dispatchCommand({ type: 'updateNode', id: colorNode.id, changes: { color } })
        closeDialog()
      }}>
        <label>Color<input name="color" type="color" defaultValue={colorNode.color ?? '#a1aab8'} /></label>
        <div className="dialog-actions">
          <button className="primary" type="submit">Save color</button>
          {colorNode.color && <button type="button" onClick={() => {
            dispatchCommand({ type: 'updateNode', id: colorNode.id, changes: { color: null } })
            closeDialog()
          }}>Reset color</button>}
        </div>
      </form>
    </Dialog>}
    {childLabel && <Dialog title="Child link label" close={closeDialog}>
      <form onSubmit={event => {
        event.preventDefault()
        editLink(childLabel.id, { title: String(new FormData(event.currentTarget).get('label')).trim() })
        closeDialog()
      }}>
        <label>Label<input autoFocus name="label" defaultValue={childLabel.title} placeholder="Child" /></label>
        <button className="primary" type="submit">Save label</button>
      </form>
    </Dialog>}
    {dialog?.kind === 'delete' && <Dialog title="Delete selection" close={closeDialog}>
      <p>Keep children by attaching them to the nearest surviving ancestor, or delete the selected subtrees and their descendants.</p>
      <div className="dialog-actions">
        <button onClick={() => deleteItems(dialog.ids, 'keep-children')}>Delete selected, keep children</button>
        <button className="danger" onClick={() => deleteItems(dialog.ids, 'subtree')}>Delete entire subtrees</button>
      </div>
    </Dialog>}
    {dialog?.kind === 'layout' && <LayoutDialog scope={dialog.scope} selectionCount={dialog.ids.length}
      oneNode={dialog.ids.filter(id => graph.nodes.has(id)).length === 1}
      hasContainer={dialog.ids.length === 1 && graph.entities.get(dialog.ids[0])?.kind === 'container'}
      initialMode={dialog.mode ?? 'hierarchy'}
      run={options => void runLayout(options)} close={closeDialog} />}
  </main>
}
