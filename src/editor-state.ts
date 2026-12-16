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
      return nextHistory === state.history
        ? state
        : { history: nextHistory, editorRevision: nextRevision() }
    }),
    forward: () => set(state => {
      const nextHistory = redo(state.history)
      return nextHistory === state.history
        ? state
        : { history: nextHistory, editorRevision: nextRevision() }
    }),
  }))
}
