import { EdgeLayer } from './edge-layer'
import { BoardMinimap } from './board-minimap'
import { useViewportScene } from './viewport-scene'
import { createSaveQueue } from './save-queue'
import { NotesDialog } from './notes'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useStore } from 'zustand'
import {
  Background, BackgroundVariant, Panel, ReactFlow, ReactFlowProvider, useReactFlow, getViewportForBounds,
  type Edge, type OnNodeDrag,
} from '@xyflow/react'
import {
  AudioLines, CircleHelp, GitFork, Maximize, Minus,
  Network, Pencil, Plus, Redo2, Undo2, X,
} from 'lucide-react'
import { DEFAULT_BOARD_TITLE, createMetadata, toggle, type Board, type Link, type Point } from './domain'
import { canReparent, fragment } from './commands'
import type { DocumentCommand } from './command-types'
import { seed } from './seed'
import { nodeTypes, type WorkspaceNode } from './renderers'
import { createEditor, type Tool } from './editor-state'
import { initialViewport, openBoard, saveBoard, saveRecoveryBackup, exportRecovery } from './storage'
import { hint, useShortcuts, type Shortcut } from './shortcuts'
import { cardSize, layoutBoard, type LayoutScope } from './layout'
import { routeRelationship, waypointOffsets } from './routing'
import { createCanvasProjection } from './canvas-model'
import { CanvasMenu, Dialog, LayoutDialog, type LayoutOptions, type MenuAction } from './editor-ui'
import { ExchangeDialog, type ExchangeTab } from './exchange-ui'
import { Inspector } from './inspector'
import { Drawing } from './drawing'

import { Toolbar } from './toolbar'

type Initial = Awaited<ReturnType<typeof openBoard>>
type MenuTarget = { point: Point; node?: string; edge?: string; waypoint?: number }
type EditorDialog = { kind: 'name'; id?: string; parent?: string; point?: Point; sibling?: { id: string; before: boolean } } |
  { kind: 'color' | 'childLabel'; id: string } | { kind: 'notes'; item: 'node' | 'edge'; id: string } |
  { kind: 'delete'; ids: string[] } | { kind: 'layout'; scope: LayoutScope; ids: string[] } |
  { kind: 'exchange'; tab: ExchangeTab; contextIds?: string[] } | { kind: 'boardTitle' }

export function Workspace() {
  const [initial, setInitial] = useState<Initial | null>(null)
  useEffect(() => {
    let mounted = true
    openBoard().then(result => { if (mounted) setInitial(result) }).catch(() => {
      if (mounted) setInitial({
        metadata: createMetadata(DEFAULT_BOARD_TITLE),
        board: seed, viewport: initialViewport, revision: 0, restored: false, error: true,
      })
    })
    return () => { mounted = false }
  }, [])
  return initial ? <ReactFlowProvider><BoardView initial={initial} /></ReactFlowProvider> : <main className="loading">Opening local board…</main>
}

function BoardView({ initial }: { initial: Initial }) {
  const [canvasModel] = useState(createCanvasProjection)
  const [editor] = useState(() => createEditor(initial.board, initial.metadata, initial.viewport))
  const {
    history, editorRevision, viewport, tool, focus, selected, source, target, routing, inspector,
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
  const frame = useRef<number | undefined>(undefined)
  const pendingDrag = useRef<Record<string, Point>>({})

  const [menu, setMenu] = useState<MenuTarget>({ point: { x: 0, y: 0 } })
  const [dialog, setDialog] = useState<EditorDialog | null>(null)
  const [saveStatus, setSaveStatus] = useState(initial.error ? 'Local data unavailable · saving paused' : 'Saved locally')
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
  const [notice, setNotice] = useState('')
  const [help, setHelp] = useState(false)
  const [temporaryPan, setTemporaryPan] = useState(false)
  const pan = tool === 'pan' || temporaryPan
  const [drag, setDrag] = useState<Record<string, Point>>({})
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    if (initial.error || (previousSave.current.present === history.present && previousSave.current.viewport === viewport)) return
    previousSave.current = { present: history.present, viewport }
    setSaveStatus('Saving…')
    saveQueue.schedule({ board, metadata, viewport })
  }, [board, metadata, history.present, viewport, initial.error, saveQueue])
  useEffect(() => {
    const flush = () => { void saveQueue.flush() }
    const hidden = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', hidden)
      flush()
    }
  }, [saveQueue])

  useEffect(() => {
    if (saveStatus !== 'Saving…' && saveStatus !== 'Could not save locally') return
    const warn = (event: BeforeUnloadEvent) => {
      void saveQueue.flush()
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [saveStatus, saveQueue])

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

  const clear = () => { set({ focus: null, selected: [], source: null, target: null, routing: null }); setNotice('') }
  const choose = (next: Tool) => { clear(); set({ tool: next }) }
  const selectEdge = (id: string) => {
    set({ focus: { kind: 'edge', id }, selected: [], inspector: true, routing: routing === id ? id : null, target: null })
  }
  const editLink = (id: string, patch: Partial<Link>) => {
    if ('geometry' in patch) {
      dispatchCommand({ type: 'setConnectionGeometry', id, geometry: patch.geometry ?? null })
      return
    }
    if ('source' in patch || 'target' in patch) {
      dispatchCommand({ type: 'reconnectConnection', id, source: patch.source, target: patch.target })
      return
    }
    dispatchCommand({
      type: 'updateConnection',
      id,
      changes: {
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
        ...(patch.category !== undefined ? { category: patch.category } : {}),
        ...(patch.style !== undefined ? { style: patch.style } : {}),
      },
    })
  }
  function editText(id: string, patch: Partial<Link>, finish?: boolean) {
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
        ...(patch.style !== undefined ? { style: patch.style } : {}),
      },
    }, { coalesce: textEditing.current })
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
  const handlers = {
    collapse: toggleBranch, select: selectEdge, geometry: (id: string, geometry: Link['geometry']) => editLink(id, { geometry }),
    add: (id: string, where: 'child' | 'above' | 'below') => quickAdd(id, where), reparent: connectParent,
    label: (id: string) => setDialog({ kind: 'childLabel', id }),
  }
  const latest = useRef(handlers)
  latest.current = handlers
  const [events] = useState<typeof handlers>(() => ({
    collapse: id => latest.current.collapse(id), select: id => latest.current.select(id),
    geometry: (id, geometry) => latest.current.geometry(id, geometry),
    add: (id, where) => latest.current.add(id, where), reparent: (id, parent) => latest.current.reparent(id, parent),
    label: id => latest.current.label(id),
  }))
  const model = useMemo(() => canvasModel(board, { selected, focus, source: target?.id ?? source, routing, drag, dragging,
    editingNodes: tool === 'select' && !pan && !target, sizes: sizes() }, events),
  [board, selected, focus, target, source, routing, drag, dragging, tool, pan, events])
  const { graph, active } = model
  const selectedNodes = selected.filter(id => model.nodes.some(node => node.type === 'card' && node.id === id))
  const single = selected.length === 1 ? board.nodes.find(node => node.id === selectedNodes[0]) : undefined
  const notesTarget = active ? { item: 'edge' as const, id: active.id } : single ? { item: 'node' as const, id: single.id } : undefined
  const openNotes = (item: 'node' | 'edge', id: string) => setDialog({ kind: 'notes', item, id })
  const focusNode = (id: string) => set({ focus: { kind: 'node', id }, selected: [id], routing: null })
  const [held, setHeld] = useState<string>()
  const [showMinimap, setShowMinimap] = useState(true)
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
  const pinned = useMemo(() => new Set([held, active?.id, target?.id, source, routing, ...Object.keys(drag)]
    .filter((id): id is string => id !== undefined)), [held, active?.id, target?.id, source, routing, drag])
  const scene = useViewportScene(model.nodes, model.edges, initial.viewport, pinned)
  // The complete logical board drives the minimap. Drag previews never rebuild its paths.
  const mapItems = useMemo(() => [
    ...board.nodes.filter(node => graph.representative(node.id) === node.id).map(node => ({
      ...node.position, ...cardSize, ink: false,
    })),
    ...board.strokes.map(stroke => ({ ...stroke.position, width: stroke.width, height: stroke.height, ink: true })),
  ], [board.nodes, board.strokes, graph])
  const fit = () => {
    const size = section.current?.getBoundingClientRect()
    if (scene.bounds && size && size.width && size.height) {
      void flow.setViewport(getViewportForBounds(scene.bounds, size.width, size.height, .2, 1, .18))
    }
  }
  const [pickEdge] = useState(() => (id: string) => {
    section.current?.focus()
    latest.current.select(id)
  })

  function newNode(at?: Point, relative?: string, sibling = false) {
    const reference = board.nodes.find(node => node.id === relative)
    const parent = reference && (sibling ? graph.parents.get(reference.id) : reference.id)
    const siblings = parent ? graph.children.get(parent) ?? [] : []
    const owner = board.nodes.find(node => node.id === parent)
    const following = board.nodes.filter(node => siblings.includes(node.id))
    const point = at ?? (reference ? { x: sibling ? reference.position.x : reference.position.x + 260,
      y: Math.max(owner?.position.y ?? reference.position.y, ...following.map(node => node.position.y)) + (sibling || siblings.length ? 75 : 0) }
      : cursor.current ?? flow.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }))
    setDialog({ kind: 'name', point, parent: parent || undefined })
  }

  function quickAdd(id: string, where: 'child' | 'above' | 'below') {
    if (where === 'child') { newNode(undefined, id); return }
    const reference = board.nodes.find(node => node.id === id)
    if (!reference) return
    const { x, y } = reference.position
    const step = where === 'above' ? -75 : 75
    let nextY = y + step
    while (board.nodes.some(node => Math.abs(node.position.x - x) < cardSize.width + 8 &&
      Math.abs(node.position.y - nextY) < cardSize.height + 8)) nextY += step
    setDialog({ kind: 'name', point: { x, y: nextY }, parent: graph.parents.get(id),
      sibling: { id, before: where === 'above' } })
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
      dispatchCommand({ type: 'updateNode', id: dialog.id, changes: { title } })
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
    const result = dispatchCommand({ type: 'pasteFragment', fragment: fragment(board, ids, subtree, true) })
    if (!result.ok || !result.createdIds.length) return
    const current = editor.getState().history.present.board
    const entitySet = new Set([...current.nodes.map(n => n.id), ...current.strokes.map(s => s.id)])
    set({ selected: result.createdIds.filter(id => entitySet.has(id)), focus: null })
  }
  function pasteNodes(at?: Point) {
    if (!clipboard.current) return
    const result = dispatchCommand({ type: 'pasteFragment', fragment: clipboard.current, at })
    if (result.ok && result.createdIds.length) {
      const current = editor.getState().history.present.board
      const entitySet = new Set([...current.nodes.map(n => n.id), ...current.strokes.map(s => s.id)])
      set({ selected: result.createdIds.filter(id => entitySet.has(id)), focus: null, tool: 'select' })
    }
  }
  function deleteItems(ids: string[], mode: 'keep-children' | 'subtree') {
    const current = editor.getState().history.present.board
    const nodeSet = new Set(current.nodes.map(node => node.id))
    const linkSet = new Set(current.connections.map(edge => edge.id))
    const strokeSet = new Set(current.strokes.map(stroke => stroke.id))
    const nodeIds = ids.filter(id => nodeSet.has(id))
    const linkIds = ids.filter(id => linkSet.has(id))
    const strokeIds = ids.filter(id => strokeSet.has(id))
    const commands: DocumentCommand[] = [
      ...(nodeIds.length ? [{ type: 'deleteNodes' as const, ids: nodeIds, mode }] : []),
      ...(linkIds.length ? [{ type: 'deleteConnections' as const, ids: linkIds }] : []),
      ...(strokeIds.length ? [{ type: 'deleteStrokes' as const, ids: strokeIds }] : []),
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
    setNotice(kind === 'reparent' ? 'Click a new parent or drag the subtree root onto it · Esc to cancel'
      : 'Click a node to reconnect · Esc to cancel')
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
    endInteraction()
  }
  useEffect(() => {
    const interrupt = () => { if (dragActive.current) resetDrag() }
    const unsubscribe = editor.subscribe((state, previous) => {
      if (state.history.present !== previous.history.present && layoutTask.current) {
        layoutTask.current.abort()
      }
    })
    window.addEventListener('blur', interrupt)
    window.addEventListener('pointercancel', interrupt)
    return () => {
      unsubscribe()
      layoutTask.current?.abort()
      if (frame.current !== undefined) cancelAnimationFrame(frame.current)
      window.removeEventListener('blur', interrupt)
      window.removeEventListener('pointercancel', interrupt)
    }
  }, [editor])
  const trackDrag: OnNodeDrag<WorkspaceNode> = (_event, node, dragged) => {
    if (!dragActive.current) return
    pendingDrag.current = Object.fromEntries((dragged.length ? dragged : [node]).map(item => [item.id, item.position]))
    if (frame.current === undefined) frame.current = requestAnimationFrame(() => {
      frame.current = undefined
      setDrag(pendingDrag.current)
    })
  }
  const finishDrag: OnNodeDrag<WorkspaceNode> = (event, node, dragged) => {
    const active = dragActive.current
    resetDrag()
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
    const positions = new Map((dragged.length ? dragged : [node]).map(item => [item.id, item.position]))
    const current = editor.getState().history.present.board
    const nodeMoves = current.nodes
      .flatMap(item => {
        const next = positions.get(item.id)
        return next && (next.x !== item.position.x || next.y !== item.position.y) ? [{ id: item.id, position: next }] : []
      })
    const strokeMoves = current.strokes
      .flatMap(item => {
        const next = positions.get(item.id)
        return next && (next.x !== item.position.x || next.y !== item.position.y) ? [{ id: item.id, position: next }] : []
      })
    const commands: DocumentCommand[] = [
      ...(nodeMoves.length ? [{ type: 'moveNodes' as const, moves: nodeMoves }] : []),
      ...(strokeMoves.length ? [{ type: 'moveStrokes' as const, moves: strokeMoves }] : []),
    ]
    if (commands.length) dispatchTransaction(commands)
  }

  function openLayout(scope?: LayoutScope, ids = selectedNodes) {
    setDialog({ kind: 'layout', scope: scope ?? (ids.length === 1 ? 'subtree' : ids.length ? 'selection' : 'all'), ids })
  }
  async function runLayout(options: LayoutOptions) {
    if (dialog?.kind !== 'layout') return
    const serial = ++layoutSerial.current
    layoutTask.current?.abort()
    const controller = new AbortController()
    layoutTask.current = controller
    const snapshot = editor.getState().history.present.board
    const ids = dialog.ids
    setDialog(null)
    setNotice('Calculating layout…')
    try {
      const positions = await layoutBoard(snapshot, options.scope, ids, sizes(), options.direction, options.spacing, options.levels, controller.signal)
      if (serial !== layoutSerial.current || snapshot !== editor.getState().history.present.board) {
        if (serial === layoutSerial.current) setNotice('Layout skipped because the board changed')
        return
      }
      layoutTask.current = null
      const layoutMoves = [...positions].map(([id, position]) => ({ id, position }))
      dispatchCommand({ type: 'applyLayoutPositions', positions: layoutMoves })
      setNotice(positions.size ? 'Layout applied' : 'No visible nodes in this scope')
    } catch (error) {
      if (serial === layoutSerial.current) setNotice(controller.signal.aborted ? 'Layout cancelled because the board or interaction changed'
        : error instanceof Error && error.name === 'LayoutCollision' ? error.message : 'Could not calculate layout')
    } finally {
      if (layoutTask.current === controller) layoutTask.current = null
    }
  }
  function align(ids: string[]) {
    const x = board.nodes.find(node => node.id === ids[0])?.position.x
    if (x === undefined) return
    const moves = board.nodes
      .filter(node => ids.includes(node.id) && node.position.x !== x)
      .map(node => ({ id: node.id, position: { x, y: node.position.y } }))
    if (moves.length) dispatchCommand({ type: 'moveNodes', moves })
  }

  function editPath(id: string) {
    selectEdge(id)
    set({ routing: routing === id ? null : id, inspector: false })
  }
  function waypoint(id: string, action: 'add' | number, location?: Point) {
    const input = model.routes.get(id)
    if (!input || input.proxy) return
    const route = routeRelationship(input)
    const points = [...route.waypoints]
    if (action === 'add') {
      const sample = location ?? route.labelBase
      const stops = [route.samples[0], ...points, route.samples.at(-1)!]
      // Insert near the clicked segment while preserving existing waypoint order.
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
    editLink(id, { geometry: { ...input.link.geometry, waypoints: waypointOffsets(points, input.source, input.target) } })
    set({ routing: id, focus: { kind: 'edge', id }, inspector: false, selected: [] })
  }
  function reverse(id: string) {
    dispatchCommand({ type: 'reverseConnection', id })
  }

  function captureMenu(element: Element, x: number, y: number) {
    const rfNode = element.closest('.react-flow__node')?.getAttribute('data-id')
    const edge = element.closest('[data-relation]')?.getAttribute('data-relation') ??
      element.closest('.react-flow__edge')?.getAttribute('data-id')
    const grip = element.closest('[data-waypoint]')?.getAttribute('data-waypoint')
    setMenu({ point: flow.screenToFlowPosition({ x, y }), node: rfNode ?? undefined,
      edge: edge ?? undefined, waypoint: grip == null ? undefined : Number(grip) })
  }
  function selectAll() { set({ selected: model.nodes.map(node => node.id), focus: null }) }
  function menuActions(): MenuAction[] {
    const link = menu.edge && board.connections.find(edge => edge.id === menu.edge && edge.kind === 'relation')
    const childLink = menu.edge && board.connections.find(edge => edge.id === menu.edge && edge.kind === 'hierarchy')
    if (childLink) return [
      { label: 'Edit child link label', run: () => setDialog({ kind: 'childLabel', id: childLink.id }) },
      { label: 'Notes', shortcut: 'notes', run: () => openNotes('edge', childLink.id) },
    ]
    if (link) {
      const proxy = model.routes.get(link.id)?.proxy
      return [
        { label: 'Edit relationship', run: () => selectEdge(link.id) },
        { label: 'Notes', shortcut: 'notes', run: () => openNotes('edge', link.id) },
        { label: 'Focus endpoints', run: () => set({ focus: { kind: 'edge', id: link.id }, selected: [], inspector: false }) },
        ...(!proxy ? [
          { label: 'Edit path', run: () => editPath(link.id) },
          { label: 'Add waypoint', run: () => waypoint(link.id, 'add', menu.point) },
          ...(menu.waypoint === undefined ? [] : [{ label: 'Remove waypoint', run: () => waypoint(link.id, menu.waypoint!) }]),
          ...(link.geometry ? [{ label: 'Reset routing', run: () => editLink(link.id, { geometry: undefined }) }] : []),
        ] : []),
        { label: 'Reverse direction', run: () => reverse(link.id) },
        { label: 'Reconnect source', run: () => startTarget('source', link.id) },
        { label: 'Reconnect target', run: () => startTarget('target', link.id) },
        { label: 'Delete relationship', shortcut: 'delete', run: () => requestDelete([link.id]) },
      ]
    }
    const id = menu.node
    if (!id) return [
      { label: 'Add root node', shortcut: 'create', run: () => newNode(menu.point) },
      ...(clipboard.current ? [{ label: 'Paste', shortcut: 'paste' as const, run: () => pasteNodes(menu.point) }] : []),
      { label: 'Select all', shortcut: 'selectAll', run: selectAll },
      { label: 'Auto layout entire canvas', shortcut: 'layout', run: () => openLayout('all', []) },
      { label: 'Fit canvas', run: fit },
      { label: 'Import / Export JSON', run: () => setDialog({ kind: 'exchange', tab: 'import' }) },
      { label: 'Apply Patch JSON', run: () => setDialog({ kind: 'exchange', tab: 'patch' }) },
      { label: 'Rename board', run: () => setDialog({ kind: 'boardTitle' }) },
    ]
    const ids = selected.includes(id) && selected.length > 1 ? selected : [id]
    const node = ids.length === 1 && board.nodes.find(node => node.id === id)
    const ordered = graph.children.get(graph.parents.get(id) ?? '') ?? []
    return [
      ...(node ? [
        { label: 'Add child', shortcut: 'child' as const, run: () => newNode(undefined, id) },
        { label: 'Add sibling', shortcut: 'sibling' as const, run: () => newNode(undefined, id, true) },
        { label: 'Rename', shortcut: 'rename' as const, run: () => setDialog({ kind: 'name', id }) },
        { label: 'Notes', shortcut: 'notes' as const, run: () => openNotes('node', id) },
        { label: 'Change node color', run: () => setDialog({ kind: 'color', id }) },
        ...(board.nodes.some(node => canReparent(board, id, node.id)) ? [{ label: 'Move to parent', run: () => startTarget('reparent', id) }] : []),
        ...(graph.parents.has(id) ? [{ label: 'Detach subtree', run: () => { dispatchCommand({ type: 'reparentNode', id, parent: null }) } }] : []),
        ...(graph.children.get(id)?.length ? [
          { label: board.collapsed.includes(id) ? 'Expand subtree' : 'Collapse subtree', run: () => toggleBranch(id) },
          { label: 'Duplicate subtree', run: () => duplicate([id], true) },
        ] : []),
        ...(ordered.indexOf(id) > 0 ? [{ label: 'Move earlier among siblings', run: () => { dispatchCommand({ type: 'reorderChild', id, direction: -1 }) } }] : []),
        ...(ordered.indexOf(id) >= 0 && ordered.indexOf(id) < ordered.length - 1 ? [{ label: 'Move later among siblings', run: () => { dispatchCommand({ type: 'reorderChild', id, direction: 1 }) } }] : []),
        { label: 'Focus neighbors', shortcut: 'focus' as const, run: () => focusNode(id) },
        { label: 'Auto layout subtree', shortcut: 'layout' as const, run: () => openLayout('subtree', [id]) },
      ] : []),
      { label: 'Copy', shortcut: 'copy', run: () => { clipboard.current = fragment(board, ids) } },
      { label: 'Copy context JSON', run: () => setDialog({ kind: 'exchange', tab: 'context', contextIds: ids }) },
      { label: 'Duplicate', shortcut: 'duplicate', run: () => duplicate(ids) },
      ...(ids.filter(id => board.nodes.some(node => node.id === id)).length > 1 ? [
        { label: 'Align left', run: () => align(ids.filter(id => board.nodes.some(node => node.id === id))) },
        { label: 'Auto layout selection', shortcut: 'layout' as const, run: () => openLayout('selection', ids) },
      ] : []),
      { label: 'Delete', shortcut: 'delete', run: () => requestDelete(ids) },
    ]
  }

  function shortcut(action: Shortcut) {
    if (dialog) return false
    switch (action) {
      case 'select': case 'pan': case 'connect': case 'draw': choose(action); return true
      case 'notes': if (!notesTarget) return false; openNotes(notesTarget.item, notesTarget.id); return true
      case 'create': newNode(); return true
      case 'menu': {
        const keyboardNode = document.activeElement?.closest('.react-flow__node')
        const selector = active ? `.scene-edge[data-id="${CSS.escape(active.id)}"]`
          : selected.at(-1) ? `.react-flow__node[data-id="${CSS.escape(selected.at(-1)!)}"]` : '.react-flow__pane'
        const element = keyboardNode ?? section.current?.querySelector(selector)
        if (!element) return false
        const box = element.getBoundingClientRect()
        element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2,
          clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 }))
        return true
      }
      case 'layout': openLayout(); return true
      case 'temporaryPan': setTemporaryPan(true); return true
      case 'undo': if (!history.past.length) return false; back(); return true
      case 'redo': if (!history.future.length) return false; forward(); return true
      case 'focus': if (!single) return false; focusNode(single.id); return true
      case 'child': case 'sibling':
        if (!single) return false
        newNode(undefined, single.id, action === 'sibling'); return true
      case 'rename': if (!single) return false; setDialog({ kind: 'name', id: single.id }); return true
      case 'delete': if (active || selected.length) { requestDelete(active ? [active.id] : selected); return true }; return false
      case 'duplicate': if (!selected.length) return false; duplicate(selected, !!single); return true
      case 'copy': if (!selected.length) return false; clipboard.current = fragment(board, selected); return true
      case 'paste': if (!clipboard.current) return false; pasteNodes(cursor.current ?? undefined); return true
      case 'selectAll': if (!model.nodes.length) return false; selectAll(); return true
      case 'cancel':
        if (dragActive.current) { resetDrag(); clear(); return true }
        if (layoutTask.current) { layoutTask.current.abort(); return true }
        if (!focus && !source && !target && !routing && !selected.length && !help && tool !== 'draw') return false
        clear(); setHelp(false); if (tool === 'draw') set({ tool: 'select' }); return true
    }
  }
  useShortcuts(shortcut, () => setTemporaryPan(false))

  const activeLink = board.connections.find(link => link.id === active?.id && link.kind === 'relation')
  const noteItem = dialog?.kind === 'notes'
    ? (dialog.item === 'node' ? board.nodes : board.connections).find(item => item.id === dialog.id) : undefined
  function saveNote(value: string) {
    if (dialog?.kind !== 'notes' || !noteItem) return
    if (value !== (noteItem.notes ?? '')) {
      if (dialog.item === 'edge') dispatchCommand({ type: 'updateConnection', id: dialog.id, changes: { notes: value } })
      else dispatchCommand({ type: 'updateNode', id: dialog.id, changes: { notes: value } })
    }
    closeDialog()
  }
  const colorNode = dialog?.kind === 'color' ? board.nodes.find(node => node.id === dialog.id) : undefined
  const childLabel = dialog?.kind === 'childLabel' ? board.connections.find(link => link.id === dialog.id) : undefined
  const closeDialog = () => { setDialog(null); section.current?.focus() }

  return <main className="workspace">
    <header className="topbar">
      <div className="brand"><span className="brand-icon"><Network size={17} /></span>Visual Workspace</div>
      <div className="board-name">
        <span className="breadcrumb">Workspace</span><span className="slash">/</span>
        <span>{metadata.title}</span>
        <button type="button" className="icon rename-board" aria-label="Rename board" title="Rename board"
          onClick={() => setDialog({ kind: 'boardTitle' })}><Pencil size={13} /></button>
      </div>
      <div className="top-actions"><span className="save" role="status" title={saveStatus}><i /><span>{saveStatus}</span></span>
        {saveStatus === 'Could not save locally' && <button className="icon" aria-label="Retry save" title="Retry save" onClick={retrySave}>↻</button>}
        {(initial.error || saveStatus === 'Conflict · draft backed up' || saveStatus === 'Could not save locally') &&
          <button className="icon" aria-label="Download recovery copy" title="Download recovery copy" onClick={() => void downloadRecovery()}>↓</button>}
        <button type="button" className="topbar-btn" onClick={() => setDialog({ kind: 'exchange', tab: 'export' })}>Import / Export</button>
        <button className="icon" aria-label="Help" onClick={() => setHelp(!help)}><CircleHelp size={18} /></button>
      </div>
    </header>
    <section className="canvas" aria-label="Visual board" ref={section} tabIndex={-1} data-detail={scene.detail}
      onPointerDownCapture={event => {
        if (event.button !== 0 || !(event.target instanceof Element)) return
        const element = event.target.closest('[data-relation], .react-flow__node, .scene-edge')
        const id = element?.getAttribute('data-relation') ?? element?.getAttribute('data-id')
        if (id) setHeld(id)
      }}
      onPointerMove={event => { cursor.current = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }) }}>
      <CanvasMenu actions={menuActions()} capture={captureMenu}>
      <ReactFlow<WorkspaceNode, Edge> className={target || (tool === 'connect' && source) ? 'picking-node' : undefined} nodes={scene.nodes} nodeTypes={nodeTypes}
        defaultViewport={initial.viewport} proOptions={{ hideAttribution: true }} onInit={() => { if (!initial.restored) fit() }}
        minZoom={0.2} maxZoom={2.5} onMoveEnd={(_event, next) => {
          const previous = editor.getState().viewport
          if (next.x !== previous.x || next.y !== previous.y || next.zoom !== previous.zoom) set({ viewport: next })
        }}
        colorMode="dark" nodesConnectable={false} deleteKeyCode={null} selectionKeyCode={null} panActivationKeyCode={null}
        nodesDraggable={!pan && tool === 'select'} panOnDrag={pan ? [0, 1] : [1]}
        onNodeDragStart={() => {
          ++layoutSerial.current
          layoutTask.current?.abort()
          dragActive.current = true
          beginInteraction('drag')
          setDragging(true)
          setNotice(current => current === 'Calculating layout…' ? 'Layout skipped because node dragging started' : current)
        }}
        onNodeDrag={trackDrag} onNodeDragStop={finishDrag}
        onPaneClick={() => { section.current?.focus(); clear() }}
        onNodeClick={(event, node) => {
          section.current?.focus()
          if (pan) return
          if (target && node.type === 'card') { finishTarget(node.id); return }
          if (tool === 'connect' && node.type === 'card') {
            if (source) {
              const linkId = crypto.randomUUID()
              dispatchCommand({ type: 'createConnection', id: linkId, kind: 'relation', source, target: node.id })
              set({ source: null }); selectEdge(linkId)
            } else set({ source: node.id })
            return
          }
          if (tool !== 'select') return
          if ((event.metaKey || event.ctrlKey) && node.type === 'card') focusNode(node.id)
          else set({ focus: null, routing: null, selected: event.shiftKey ? toggle(selected, node.id) : [node.id] })
        }}>
        <EdgeLayer edges={scene.edges} select={pickEdge} detail={scene.detail} active={held ?? active?.id}
          sparse={model.nodes.length < 40} />
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.15} color="#333845" />
        <Panel position="top-left" className="board-info">
          <span className="board-icon"><GitFork size={17} /></span>
          <div><strong>{metadata.title}</strong><div className="subtle">{board.nodes.length} nodes · {model.routes.size} visible {model.routes.size === 1 ? 'link' : 'links'}</div></div>
        </Panel>
        <Toolbar active={pan ? 'pan' : tool} choose={choose} create={() => newNode()} layout={() => openLayout()}
          focus={single ? () => focusNode(single.id) : undefined}
          notes={notesTarget ? () => openNotes(notesTarget.item, notesTarget.id) : undefined} />
        <Panel position="bottom-left" className="zoom-bar">
          <button aria-label="Zoom out" onClick={() => void flow.zoomOut()}><Minus size={16} /></button>
          <span>{Math.round(viewport.zoom * 100)}%</span>
          <button aria-label="Zoom in" onClick={() => void flow.zoomIn()}><Plus size={16} /></button>
          <button aria-label="Show minimap" aria-pressed={showMinimap} title="Toggle minimap" onClick={() => setShowMinimap(value => !value)}>⊡</button>
          <button aria-label="Fit board" onClick={fit}><Maximize size={15} /></button>
        </Panel>
        {showMinimap && <BoardMinimap items={mapItems} />}
        <Panel position="top-right" className="history">
          <button aria-label="Undo" title={hint('undo')} disabled={!history.past.length} onClick={back}><Undo2 size={16} /></button>
          <button aria-label="Redo" title={hint('redo')} disabled={!history.future.length} onClick={forward}><Redo2 size={16} /></button>
        </Panel>
        <Drawing active={tool === 'draw' && !pan} commit={stroke => { dispatchCommand({ type: 'createStroke', stroke }) }} />
      </ReactFlow>
      </CanvasMenu>
      {activeLink && inspector && <Inspector key={activeLink.id} link={activeLink} update={patch => editLink(activeLink.id, patch)}
        text={(patch, finish) => editText(activeLink.id, patch, finish)} close={() => set({ inspector: false })}
        routing={active?.proxy ? undefined : {
          active: routing === activeLink.id, toggle: () => editPath(activeLink.id),
          add: () => waypoint(activeLink.id, 'add'), reset: () => editLink(activeLink.id, { geometry: undefined }),
        }} />}
      {help && <aside className="help"><button className="icon" aria-label="Close help" onClick={() => setHelp(false)}><X size={16} /></button>
        <strong>Canvas shortcuts</strong><p>V Select · H Pan · C Connect · P Draw · N Node · L Layout · F Focus · M Notes</p>
        <p>Right-click to edit. Hold Space to pan. Ctrl / ⌘ + click focuses one hop.</p><button onClick={() => void downloadRecovery()}>Download board and recovery copies</button></aside>}
    </section>
    <footer><span role="status"><AudioLines size={14} />{notice || (routing ? 'Drag the path handles · right-click to edit waypoints' :
      focus ? 'Focus active · Esc to clear' : source ? 'Choose a target node' : tool === 'draw' ? 'Drag to draw a stroke' : 'Right-click for canvas actions')}</span>
      <span><i className="legend blue-dot" /> Hierarchy <i className="legend purple-dot" /> Relationship</span></footer>
    {dialog?.kind === 'notes' && noteItem && <NotesDialog title={noteItem.title || ('kind' in noteItem && noteItem.kind === 'hierarchy' ? 'Child' : 'Relationship')}
      value={noteItem.notes ?? ''} save={saveNote} close={closeDialog}
      preview={'kind' in noteItem && noteItem.kind === 'relation' ? {
        shown: board.openNotes.includes(noteItem.id),
        toggle: value => {
          const cmds: DocumentCommand[] = [
            ...(value !== (noteItem.notes ?? '')
              ? [{ type: 'updateConnection' as const, id: noteItem.id, changes: { notes: value } }]
              : []),
            { type: 'setNoteOpen', id: noteItem.id, open: !board.openNotes.includes(noteItem.id) },
          ]
          dispatchTransaction(cmds)
          closeDialog()
        },
      } : undefined} />}
    {dialog?.kind === 'exchange' && <ExchangeDialog
      initialTab={dialog.tab}
      snapshot={{ board, metadata, viewport }}
      editorRevision={editorRevision}
      selectedNodeIds={dialog.contextIds ?? selectedNodes}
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
    {dialog?.kind === 'name' && <Dialog title={dialog.id ? 'Rename node' : 'Add node'} close={closeDialog}>
      <form onSubmit={submitName}>
        <label>Node title<input autoFocus required name="title" defaultValue={board.nodes.find(node => node.id === dialog.id)?.title ?? ''} /></label>
        <button className="primary" type="submit">{dialog.id ? 'Save name' : 'Create node'}</button>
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
      oneNode={dialog.ids.length === 1} run={options => void runLayout(options)} close={closeDialog} />}
  </main>
}
