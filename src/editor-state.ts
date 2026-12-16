import { createStore } from 'zustand/vanilla'
import {
  record, undo, redo,
  type Board, type DocumentMetadata, type History, type Viewport,
} from './domain.ts'

export type Tool = 'select' | 'pan' | 'connect' | 'draw'
export type Focus = { kind: 'node' | 'edge'; id: string }
export type Target = { kind: 'reparent' | 'source' | 'target'; id: string }
export type DocumentState = { board: Board; metadata: DocumentMetadata }

type Editor = {
  history: History<DocumentState>
  editorRevision: string
  viewport: Viewport
  tool: Tool
  focus: Focus | null
  selected: string[]
  source: string | null
  target: Target | null
  routing: string | null
  inspector: boolean
  change: (update: (board: Board) => Board) => void
  editPresent: (update: (board: Board) => Board, coalesce: boolean) => void
  renameDocument: (title: string) => void
  commitImport: (
    expectedDocumentId: string,
    expectedEditorRevision: string,
    next: DocumentState,
    viewport?: Viewport,
  ) => boolean
  back: () => void
  forward: () => void
}

function reconcileTransientState(
  state: Pick<Editor, 'focus' | 'selected' | 'source' | 'target' | 'routing' | 'inspector'>,
  previous: DocumentState,
  next: DocumentState,
) {
  if (next.metadata.id !== previous.metadata.id) {
    return {
      focus: null,
      selected: [] as string[],
      source: null,
      target: null,
      routing: null,
      inspector: false,
    }
  }
  const entityIds = new Set([
    ...next.board.nodes.map(node => node.id),
    ...next.board.strokes.map(stroke => stroke.id),
  ])
  const nodeIds = new Set(next.board.nodes.map(node => node.id))
  const linkIds = new Set(next.board.connections.map(link => link.id))

  const focus = state.focus
    ? (state.focus.kind === 'node'
        ? (nodeIds.has(state.focus.id) ? state.focus : null)
        : (linkIds.has(state.focus.id) ? state.focus : null))
    : null
  const selected = state.selected.filter(id => entityIds.has(id))
  const source = state.source && nodeIds.has(state.source) ? state.source : null
  const target = state.target
    ? (state.target.kind === 'reparent'
        ? (nodeIds.has(state.target.id) ? state.target : null)
        : (linkIds.has(state.target.id) ? state.target : null))
    : null
  const routing = state.routing && linkIds.has(state.routing) ? state.routing : null
  const inspector = state.inspector && focus?.kind === 'edge'

  return { focus, selected, source, target, routing, inspector }
}

export function createEditor(board: Board, metadata: DocumentMetadata, viewport: Viewport) {
  let revisionCounter = 0
  const nextRevision = () => `rev-${++revisionCounter}`

  return createStore<Editor>(set => ({
    history: { present: { board, metadata }, past: [], future: [] },
    editorRevision: 'rev-0',
    viewport,
    tool: 'select',
    focus: null,
    selected: [],
    source: null,
    target: null,
    routing: null,
    inspector: false,
    change: update => set(state => {
      const current = state.history.present
      const nextBoard = update(current.board)
      if (nextBoard === current.board) return state
      const nextState: DocumentState = {
        board: nextBoard,
        metadata: { ...current.metadata, updatedAt: new Date().toISOString() },
      }
      return {
        history: record(state.history, nextState),
        editorRevision: nextRevision(),
      }
    }),
    editPresent: (update, coalesce) => set(state => {
      const current = state.history.present
      const nextBoard = update(current.board)
      if (nextBoard === current.board) return state
      const nextState: DocumentState = {
        board: nextBoard,
        metadata: { ...current.metadata, updatedAt: new Date().toISOString() },
      }
      return {
        history: coalesce
          ? { ...state.history, present: nextState }
          : record(state.history, nextState),
        editorRevision: nextRevision(),
      }
    }),
    renameDocument: title => set(state => {
      const trimmed = title.trim()
      const current = state.history.present
      if (!trimmed || trimmed === current.metadata.title) return state
      const nextState: DocumentState = {
        board: current.board,
        metadata: { ...current.metadata, title: trimmed, updatedAt: new Date().toISOString() },
      }
      return {
        history: record(state.history, nextState),
        editorRevision: nextRevision(),
      }
    }),
    commitImport: (expectedDocumentId, expectedEditorRevision, next, nextViewport) => {
      let committed = false
      set(state => {
        if (state.history.present.metadata.id !== expectedDocumentId ||
            state.editorRevision !== expectedEditorRevision) {
          return state
        }
        committed = true
        return {
          history: record(state.history, next),
          editorRevision: nextRevision(),
          ...(nextViewport ? { viewport: nextViewport } : {}),
          focus: null,
          selected: [],
          source: null,
          target: null,
          routing: null,
          inspector: false,
        }
      })
      return committed
    },
    back: () => set(state => {
      const nextHistory = undo(state.history)
      if (nextHistory === state.history) return state
      return {
        history: nextHistory,
        editorRevision: nextRevision(),
        ...reconcileTransientState(state, state.history.present, nextHistory.present),
      }
    }),
    forward: () => set(state => {
      const nextHistory = redo(state.history)
      if (nextHistory === state.history) return state
      return {
        history: nextHistory,
        editorRevision: nextRevision(),
        ...reconcileTransientState(state, state.history.present, nextHistory.present),
      }
    }),
  }))
}
