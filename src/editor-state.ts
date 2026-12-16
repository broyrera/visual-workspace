import { createStore } from 'zustand/vanilla'
import { record, undo, redo, type Board, type History, type Viewport } from './domain'

export type Tool = 'select' | 'pan' | 'connect' | 'draw'
export type Focus = { kind: 'node' | 'edge'; id: string }
export type Target = { kind: 'reparent' | 'source' | 'target'; id: string }
type Editor = {
  history: History; viewport: Viewport; tool: Tool; focus: Focus | null; selected: string[];
  source: string | null; target: Target | null; routing: string | null; inspector: boolean;
  change: (update: (board: Board) => Board) => void;
  back: () => void; forward: () => void;
}
export function createEditor(board: Board, viewport: Viewport) {
  return createStore<Editor>(set => ({
    history: { present: board, past: [], future: [] }, viewport, tool: 'select', focus: null,
    selected: [], source: null, target: null, routing: null, inspector: false,
    change: update => set(state => ({ history: record(state.history, update(state.history.present)) })),
    back: () => set(state => ({ history: undo(state.history) })),
    forward: () => set(state => ({ history: redo(state.history) })),
  }))
}
