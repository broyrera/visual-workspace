import { createStore } from 'zustand/vanilla'
import {
  isConnectableEntity, record, undo, redo, validateBoard,
  type Board, type DocumentMetadata, type DocumentState, type EntityKind, type History, type ShapeKind, type Viewport,
} from './domain.ts'
import { executeCommand } from './commands.ts'
import {
  MAX_PATCH_OPERATIONS,
  defaultCommandContext,
  type CommandExecutionContext, type CommandIssue, type CommandResult,
  type DocumentCommand, type InteractionKind,
} from './command-types.ts'
import { canonicalDeepEqual } from './transactions.ts'

export type Tool =
  | 'select'
  | 'pan'
  | 'connect'
  | 'draw'
  | 'shape'
  | 'text'
  | 'sticky'
  | 'line'
  | 'icon'
  | 'container'
export type CreateKind = Exclude<EntityKind, 'mindmap' | 'freehand' | 'group' | 'semantic'>
export type Focus = { kind: 'node' | 'edge'; id: string }
export type Target = { kind: 'reparent' | 'source' | 'target'; id: string }
export type { DocumentState } from './domain.ts'

export type RouteSelection = { connectorId: string; kind: 'vertex' | 'segment'; index: number } | null

type Editor = {
  history: History<DocumentState>
  editorRevision: string
  activeInteraction: InteractionKind | null
  viewport: Viewport
  tool: Tool
  shapeKind: ShapeKind
  focus: Focus | null
  selected: string[]
  source: string | null
  target: Target | null
  routing: string | null
  routeSelection: RouteSelection
  inspector: boolean
  inspectorPinned: boolean
  activeGroupId: string | null
  beginInteraction: (kind: InteractionKind) => void
  endInteraction: () => void
  dispatchCommand: (
    command: DocumentCommand,
    options?: { coalesce?: boolean; context?: CommandExecutionContext },
  ) => CommandResult
  dispatchTransaction: (
    commands: DocumentCommand[],
    options?: { nextViewport?: Viewport; context?: CommandExecutionContext },
  ) => { ok: true; nextState: DocumentState; affectedIds: string[]; createdIds: string[] } | { ok: false; issues: CommandIssue[] }
  commitPreparedTransaction: (
    expectedDocumentId: string,
    expectedEditorRevision: string,
    next: DocumentState,
    viewport?: Viewport,
    options?: { allowDuringInteraction?: boolean; isNoOp?: boolean; clearSelection?: boolean },
  ) => { ok: true; editorRevision: string } | { ok: false; code: 'revision_conflict' | 'interaction_active' }
  back: () => void
  forward: () => void
}

function reconcileTransientState(
  state: Pick<Editor, 'focus' | 'selected' | 'source' | 'target' | 'routing' | 'inspector' | 'inspectorPinned' | 'activeGroupId'>,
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
      routeSelection: null,
      inspector: false,
      inspectorPinned: false,
      activeGroupId: null as string | null,
    }
  }
  const entityIds = new Set(next.board.entities.map(entity => entity.id))
  const lineIds = new Set(next.board.entities.filter(e => e.kind === 'line').map(e => e.id))
  const connectableIds = new Set(next.board.entities.filter(isConnectableEntity).map(entity => entity.id))
  const linkIds = new Set(next.board.connections.map(link => link.id))
  const prevLineIds = new Set(previous.board.entities.filter(e => e.kind === 'line').map(e => e.id))
  const prevLinkIds = new Set(previous.board.connections.map(link => link.id))

  let focus = state.focus
    ? (state.focus.kind === 'node'
        ? (entityIds.has(state.focus.id) ? state.focus : null)
        : (linkIds.has(state.focus.id) ? state.focus : null))
    : null
  let selected = state.selected.filter(id => entityIds.has(id))

  // Preserve selection identity seamlessly when a connector promotes (Line -> Connection)
  // or demotes (Connection -> Line) across the storage boundary.
  if (!focus && state.selected.length === 1) {
    const promotedId = state.selected[0]
    if (prevLineIds.has(promotedId) && !entityIds.has(promotedId) && linkIds.has(promotedId)) {
      focus = { kind: 'edge', id: promotedId }
      selected = []
    }
  } else if (state.focus?.kind === 'edge' && !linkIds.has(state.focus.id)) {
    const demotedId = state.focus.id
    if (prevLinkIds.has(demotedId) && lineIds.has(demotedId)) {
      focus = null
      selected = [demotedId]
    }
  }

  const source = state.source && connectableIds.has(state.source) ? state.source : null
  const target = state.target
    ? (state.target.kind === 'reparent'
        ? (entityIds.has(state.target.id) ? state.target : null)
        : (linkIds.has(state.target.id) ? state.target : null))
    : null
  const routing = state.routing && (linkIds.has(state.routing) || lineIds.has(state.routing)) ? state.routing : null
  const groupIds = new Set(next.board.entities.filter(e => e.kind === 'group' && !e.hidden).map(e => e.id))
  const inspector = (state.inspector || state.inspectorPinned) && (focus?.kind === 'edge' || (selected.length === 1 && entityIds.has(selected[0])))
  const activeGroupId = state.activeGroupId && groupIds.has(state.activeGroupId) ? state.activeGroupId : null

  return { focus, selected, source, target, routing, routeSelection: null, inspector, activeGroupId }
}

export function createEditor(board: Board, metadata: DocumentMetadata, viewport: Viewport) {
  let revisionCounter = 0
  const nextRevision = () => `rev-${++revisionCounter}`

  return createStore<Editor>(set => ({
    history: { present: { board, metadata }, past: [], future: [] },
    editorRevision: 'rev-0',
    activeInteraction: null,
    viewport,
    tool: 'select',
    shapeKind: 'rectangle',
    focus: null,
    selected: [],
    source: null,
    target: null,
    routing: null,
    routeSelection: null,
    inspector: false,
    inspectorPinned: false,
    activeGroupId: null,
    beginInteraction: kind => set(state => (
      state.activeInteraction === kind ? state : { activeInteraction: kind }
    )),
    endInteraction: () => set(state => (
      state.activeInteraction === null ? state : { activeInteraction: null }
    )),
    dispatchCommand: (command, options) => {
      if (command.type === 'replaceDocument') {
        return {
          ok: false,
          issues: [{
            code: 'invalid_precondition',
            path: 'type',
            message: 'replaceDocument requires prepareTransaction() and commitTransaction() with a recovery backup handler.',
          }],
        }
      }
      let outcome!: CommandResult
      set(state => {
        const current = state.history.present
        const result = executeCommand(current, command, options?.context ?? defaultCommandContext)
        outcome = result
        if (!result.ok || result.nextState === current) return state
        return {
          history: options?.coalesce
            ? { ...state.history, present: result.nextState }
            : record(state.history, result.nextState),
          editorRevision: nextRevision(),
          ...reconcileTransientState(state, current, result.nextState),
        }
      })
      return outcome
    },
    dispatchTransaction: (commands, options) => {
      if (commands.length > MAX_PATCH_OPERATIONS) {
        return {
          ok: false,
          issues: [{
            code: 'too_large',
            path: 'commands',
            message: `Transaction command count (${commands.length}) exceeds maximum allowed (${MAX_PATCH_OPERATIONS})`,
          }],
        }
      }
      if (commands.some(cmd => cmd.type === 'replaceDocument')) {
        return {
          ok: false,
          issues: [{
            code: 'invalid_precondition',
            path: 'commands',
            message: 'replaceDocument requires prepareTransaction() and commitTransaction() with a recovery backup handler.',
          }],
        }
      }
      let outcome!:
        | { ok: true; nextState: DocumentState; affectedIds: string[]; createdIds: string[] }
        | { ok: false; issues: CommandIssue[] }
      set(state => {
        const current = state.history.present
        let candidate = current
        const affected = new Set<string>()
        const created = new Set<string>()
        const ctx = options?.context ?? defaultCommandContext
        for (let i = 0; i < commands.length; i++) {
          const result = executeCommand(candidate, commands[i], ctx)
          if (!result.ok) {
            outcome = {
              ok: false,
              issues: result.issues.map(item => ({ ...item, operationIndex: i })),
            }
            return state
          }
          candidate = result.nextState
          for (const id of result.affectedIds) affected.add(id)
          for (const id of result.createdIds) created.add(id)
        }
        const validated = validateBoard(candidate.board)
        if (!validated.ok) {
          outcome = { ok: false, issues: validated.issues }
          return state
        }
        const isNoOp = candidate === current || (
          canonicalDeepEqual(current.board, validated.board) &&
          current.metadata.id === candidate.metadata.id &&
          current.metadata.title === candidate.metadata.title &&
          current.metadata.createdAt === candidate.metadata.createdAt
        )
        const finalState: DocumentState = isNoOp ? current : { board: validated.board, metadata: candidate.metadata }
        outcome = {
          ok: true,
          nextState: finalState,
          affectedIds: isNoOp ? [] : [...affected],
          createdIds: isNoOp ? [] : [...created],
        }
        if (isNoOp && !options?.nextViewport) return state
        return {
          history: isNoOp ? state.history : record(state.history, finalState),
          editorRevision: nextRevision(),
          ...(options?.nextViewport ? { viewport: options.nextViewport } : {}),
          ...reconcileTransientState(state, current, finalState),
        }
      })
      return outcome
    },
    commitPreparedTransaction: (expectedDocumentId, expectedEditorRevision, next, nextViewport, options) => {
      let result: { ok: true; editorRevision: string } | { ok: false; code: 'revision_conflict' | 'interaction_active' } = {
        ok: false,
        code: 'revision_conflict',
      }
      set(state => {
        if (state.activeInteraction && !options?.allowDuringInteraction) {
          result = { ok: false, code: 'interaction_active' }
          return state
        }
        if (state.history.present.metadata.id !== expectedDocumentId ||
            state.editorRevision !== expectedEditorRevision) {
          result = { ok: false, code: 'revision_conflict' }
          return state
        }
        if (options?.isNoOp && !nextViewport) {
          result = { ok: true, editorRevision: state.editorRevision }
          return state
        }
        const nextRev = nextRevision()
        result = { ok: true, editorRevision: nextRev }
        return {
          history: record(state.history, next),
          editorRevision: nextRev,
          ...(nextViewport ? { viewport: nextViewport } : {}),
          ...(options?.clearSelection
            ? { focus: null, selected: [], source: null, target: null, routing: null, routeSelection: null, inspector: false }
            : reconcileTransientState(state, state.history.present, next)),
        }
      })
      return result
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
