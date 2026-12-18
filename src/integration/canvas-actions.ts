import { connectorRoutingCapabilities, customPortCapabilities } from '../command-types.ts'
import { semanticCapabilities } from '../semantic/registry.ts'
import {
  CONNECTION_PRESETS,
  type Board,
  type CompositionLayoutMode,
  type DocumentSnapshot,
  type EntityKind,
  type Point,
} from '../domain.ts'
import type { createEditor } from '../editor-state.ts'
import {
  computeBoardFingerprint,
  executeImportCommit,
  exportContext,
  prepareImport,
  type ContextScope,
} from '../exchange.ts'
import type { LayoutProvider } from '../layout.ts'
import { preparePatchTransaction } from '../patch.ts'
import { commitTransaction, prepareTransaction } from '../transactions.ts'
import type { DocumentCommand } from '../command-types.ts'
import { analyzeBoardVisualQuality } from '../diagnostics.ts'
import {
  CanvasRenderError,
  canvasRenderCapabilities,
  canvasRenderRequestSchema,
  canvasRenderScope,
  type BridgeActionName,
  type BridgeError,
  type CanvasRenderRequest,
  type CanvasRenderResponse,
  type CanvasSessionSummary,
} from './bridge-protocol.ts'

export type EditorStore = ReturnType<typeof createEditor>
export type LayoutDirection = 'RIGHT' | 'LEFT' | 'DOWN' | 'UP'

export interface ViewportController {
  fitBoard: () => void
  fitEntities: (ids: string[]) => void
  focusEntity: (id: string) => void
  selectEntities: (ids: string[]) => void
}

export interface CanvasLayoutRunners {
  layoutProvider?: LayoutProvider
  runHierarchyLayout?: (
    board: Board,
    scope: 'all' | 'selection' | 'subtree',
    ids: string[],
    direction: LayoutDirection,
    spacing: number,
    levels: number,
  ) => Promise<Map<string, Point>>
  runCompositionLayout?: (
    board: Board,
    request: {
      mode: CompositionLayoutMode
      scope: 'all' | 'selection' | 'container'
      containerId?: string
      entityIds?: string[]
      direction: LayoutDirection
      spacing: number
      levels: number
      columns?: number
    },
  ) => Promise<{
    commands: DocumentCommand[]
    warnings: string[]
    skippedLockedIds: string[]
  }>
}

export type CanvasRenderAction = (request: CanvasRenderRequest, state: {
  board: Board
  documentId: string
  editorRevision: string
  selected: string[]
  focus: ReturnType<EditorStore['getState']>['focus']
}) => Promise<CanvasRenderResponse>

export interface CanvasActionAdapterDeps extends CanvasLayoutRunners {
  editor: EditorStore
  backupBeforeReplace: (snapshot: DocumentSnapshot) => Promise<void>
  viewportController?: ViewportController
  renderCanvas?: CanvasRenderAction
  onNotice?: (message: string) => void
}

export type CanvasActionResult =
  | { ok: true; result: unknown }
  | { ok: false; error: BridgeError }

const AVAILABLE_ENTITY_TYPES: EntityKind[] = [
  'mindmap',
  'shape',
  'text',
  'sticky',
  'line',
  'freehand',
  'icon',
  'container',
  'group',
  'semantic',
]

function summarizeEditor(editor: EditorStore): CanvasSessionSummary {
  const state = editor.getState()
  const { board, metadata } = state.history.present
  return {
    documentId: metadata.id,
    title: metadata.title,
    editorRevision: state.editorRevision,
    entityCount: board.entities.length,
    connectionCount: board.connections.length,
    selectedIds: [...state.selected],
    activeInteraction: state.activeInteraction,
    updatedAt: metadata.updatedAt,
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function makeError(
  code: string,
  message: string,
  extra?: Partial<Omit<BridgeError, 'code' | 'message'>>,
): CanvasActionResult {
  return {
    ok: false,
    error: { code, message, ...extra },
  }
}

export class CanvasActionAdapter {
  private readonly editor: EditorStore
  private readonly backupBeforeReplace: (snapshot: DocumentSnapshot) => Promise<void>
  private readonly layoutProvider?: LayoutProvider
  private readonly runHierarchyLayout?: CanvasLayoutRunners['runHierarchyLayout']
  private readonly runCompositionLayout?: CanvasLayoutRunners['runCompositionLayout']
  private readonly viewportController?: ViewportController
  private readonly renderCanvas?: CanvasRenderAction
  private rendering = false
  private readonly onNotice?: (message: string) => void

  constructor(deps: CanvasActionAdapterDeps) {
    this.editor = deps.editor
    this.backupBeforeReplace = deps.backupBeforeReplace
    this.layoutProvider = deps.layoutProvider
    this.runHierarchyLayout = deps.runHierarchyLayout
    this.runCompositionLayout = deps.runCompositionLayout
    this.viewportController = deps.viewportController
    this.renderCanvas = deps.renderCanvas
    this.onNotice = deps.onNotice
  }

  getSessionSummary(): CanvasSessionSummary {
    return summarizeEditor(this.editor)
  }

  private getCurrentSnapshot() {
    const state = this.editor.getState()
    return {
      documentId: state.history.present.metadata.id,
      editorRevision: state.editorRevision,
      activeInteraction: state.activeInteraction,
      snapshot: {
        metadata: state.history.present.metadata,
        board: state.history.present.board,
        viewport: state.viewport,
      } satisfies DocumentSnapshot,
    }
  }

  async execute(action: BridgeActionName, rawParams?: unknown): Promise<CanvasActionResult> {
    const params = asRecord(rawParams)
    switch (action) {
      case 'get_canvas_state':
        return this.getCanvasState()
      case 'get_canvas_context':
        return this.getCanvasContext(params)
      case 'get_canvas_render':
        return this.getCanvasRender(params)
      case 'import_diagram':
        return this.importDiagram(params)
      case 'apply_canvas_patch':
        return this.applyCanvasPatch(params)
      case 'layout_canvas':
        return this.layoutCanvas(params)
      case 'focus_canvas':
        return this.focusCanvas(params)
      case 'check_canvas':
        return this.checkCanvas(params)
      case 'get_canvas_capabilities':
        return this.getCanvasCapabilities()
    }
  }

  private async getCanvasRender(params: Record<string, unknown>): Promise<CanvasActionResult> {
    if (params.scope !== undefined && !canvasRenderScope.safeParse(params.scope).success) {
      return makeError('unsupported_scope', 'Use viewport, board, selection, or region.')
    }
    const parsed = canvasRenderRequestSchema.safeParse(params)
    if (!parsed.success) {
      return makeError('invalid_render_request', 'Invalid canvas render options.', { issues: parsed.error.issues })
    }
    const request = parsed.data
    if ((request.scope === 'region') !== !!request.region || (request.entityIds && request.scope !== 'selection')) {
      return makeError('invalid_render_request', 'Provide region bounds only for region scope and entity IDs only for selection scope.')
    }
    if (!this.renderCanvas) return makeError('render_unavailable', 'This browser session cannot render images.')
    if (this.rendering) return makeError('render_busy', 'A canvas capture is already running. Try again after it finishes.')
    const { selected, focus, history, editorRevision } = this.editor.getState()
    const { board, metadata } = history.present
    this.rendering = true
    try {
      return { ok: true, result: await this.renderCanvas(request, {
        board, documentId: metadata.id, editorRevision, selected, focus,
      }) }
    } catch (error) {
      return error instanceof CanvasRenderError
        ? makeError(error.code, error.message)
        : makeError('capture_failed', 'The browser could not rasterize the canvas.')
    } finally {
      this.rendering = false
    }
  }

  private async getCanvasState(): Promise<CanvasActionResult> {
    const state = this.editor.getState()
    const { board, metadata } = state.history.present
    const fingerprint = await computeBoardFingerprint(board)
    return {
      ok: true,
      result: {
        connected: true,
        documentId: metadata.id,
        title: metadata.title,
        editorRevision: state.editorRevision,
        contentFingerprint: fingerprint,
        entityCount: board.entities.length,
        connectionCount: board.connections.length,
        selectedIds: [...state.selected],
        focus: state.focus,
        activeInteraction: state.activeInteraction,
        availableEntityTypes: AVAILABLE_ENTITY_TYPES,
        canUndo: state.history.past.length > 0,
        canRedo: state.history.future.length > 0,
        updatedAt: metadata.updatedAt,
      },
    }
  }

  private async getCanvasContext(params: Record<string, unknown>): Promise<CanvasActionResult> {
    const state = this.editor.getState()
    const { board, metadata } = state.history.present
    const scopeParam = typeof params.scope === 'string' ? params.scope : 'board'
    const scope: ContextScope =
      scopeParam === 'selection' || scopeParam === 'subtree' || scopeParam === 'neighborhood'
        ? scopeParam
        : 'board'
    const includeNotes = params.includeNotes !== false
    const includeGeometry = params.includeGeometry === true

    let nodeIds: string[] | undefined
    if (Array.isArray(params.entityIds)) {
      nodeIds = params.entityIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    } else if (typeof params.entityId === 'string' && params.entityId.length > 0) {
      nodeIds = [params.entityId]
    } else if (scope === 'selection') {
      nodeIds = [...state.selected]
    }

    const context = await exportContext(board, metadata, {
      scope,
      focusIds: nodeIds,
      includeNotes,
      includeGeometry,
    })

    return {
      ok: true,
      result: {
        editorRevision: state.editorRevision,
        selectedIds: [...state.selected],
        context,
      },
    }
  }

  private async importDiagram(params: Record<string, unknown>): Promise<CanvasActionResult> {
    const current = this.getCurrentSnapshot()
    if (current.activeInteraction) {
      return makeError(
        'interaction_active',
        `Cannot import diagram while a ${current.activeInteraction} interaction is in progress. Retry after the user finishes.`,
        { currentRevision: current.editorRevision, currentDocumentId: current.documentId },
      )
    }

    const expectedRevision = typeof params.expectedRevision === 'string' ? params.expectedRevision : undefined
    if (expectedRevision && expectedRevision !== current.editorRevision) {
      return makeError(
        'revision_conflict',
        `Expected editor revision "${expectedRevision}", but active revision is "${current.editorRevision}". Read fresh canvas state and retry.`,
        { currentRevision: current.editorRevision, currentDocumentId: current.documentId },
      )
    }

    const diagram = params.diagram
    if (diagram === undefined || diagram === null) {
      return makeError('invalid_params', 'Missing required "diagram" payload (compact exchange or full document).')
    }

    const boardIsEmpty = current.snapshot.board.entities.length === 0
    const requestedMode = params.mode === 'replace' || params.mode === 'append'
      ? params.mode
      : (boardIsEmpty ? 'replace' : 'append')

    if (requestedMode === 'replace' && !boardIsEmpty && params.confirmReplace !== true) {
      return makeError(
        'confirmation_required',
        'Replacing a non-empty board requires explicit authorization: pass confirmReplace: true (a recovery backup will be created automatically).',
        { currentRevision: current.editorRevision, currentDocumentId: current.documentId },
      )
    }

    const rawDiagram = typeof diagram === 'string' ? diagram : JSON.stringify(diagram)
    const prepared = await prepareImport(rawDiagram, {
      mode: requestedMode,
      current: { board: current.snapshot.board, metadata: current.snapshot.metadata },
      baseEditorRevision: current.editorRevision,
      layoutProvider: this.layoutProvider,
    })

    if (!prepared.ok) {
      return makeError('validation_failed', 'Diagram failed validation.', {
        issues: prepared.issues,
        currentRevision: current.editorRevision,
        currentDocumentId: current.documentId,
      })
    }

    const commitRes = await executeImportCommit(prepared.prepared, {
      getCurrent: () => this.getCurrentSnapshot(),
      backupBeforeReplace: this.backupBeforeReplace,
      commit: (docId, rev, next, vp, opts) =>
        this.editor.getState().commitPreparedTransaction(docId, rev, next, vp, opts),
    })

    if (!commitRes.ok) {
      const latest = this.getCurrentSnapshot()
      return makeError(commitRes.issue.code, commitRes.issue.message, {
        issues: [commitRes.issue],
        currentRevision: latest.editorRevision,
        currentDocumentId: latest.documentId,
      })
    }

    const latest = this.getCurrentSnapshot()
    const createdIds = [...prepared.prepared.transaction.createdIds]
    const affectedIds = [...prepared.prepared.transaction.affectedIds]

    if (params.fitView !== false && this.viewportController) {
      if (requestedMode === 'replace') {
        this.viewportController.fitBoard()
      } else if (createdIds.length > 0) {
        this.viewportController.fitEntities(createdIds)
      }
    }

    this.onNotice?.(`AI agent imported ${prepared.prepared.summary.addedNodes} items (${requestedMode})`)

    return {
      ok: true,
      result: {
        mode: requestedMode,
        documentId: latest.documentId,
        previousEditorRevision: current.editorRevision,
        editorRevision: latest.editorRevision,
        contentFingerprint: await computeBoardFingerprint(latest.snapshot.board),
        createdIds,
        affectedIds,
        summary: prepared.prepared.summary,
        warnings: prepared.prepared.warnings,
      },
    }
  }

  private async applyCanvasPatch(params: Record<string, unknown>): Promise<CanvasActionResult> {
    const current = this.getCurrentSnapshot()
    if (current.activeInteraction) {
      return makeError(
        'interaction_active',
        `Cannot apply patch while a ${current.activeInteraction} interaction is in progress. Retry after the user finishes.`,
        { currentRevision: current.editorRevision, currentDocumentId: current.documentId },
      )
    }

    const expectedRevision = typeof params.expectedRevision === 'string' ? params.expectedRevision : undefined
    if (expectedRevision && expectedRevision !== current.editorRevision) {
      return makeError(
        'revision_conflict',
        `Expected editor revision "${expectedRevision}", but active revision is "${current.editorRevision}". Read fresh canvas state and retry.`,
        { currentRevision: current.editorRevision, currentDocumentId: current.documentId },
      )
    }

    const rawPatch = params.patch
    if (rawPatch === undefined || rawPatch === null) {
      return makeError('invalid_params', 'Missing required "patch" payload (visual-workspace-patch v1 or v2).')
    }

    const prepared = await preparePatchTransaction(
      rawPatch,
      { ...current.snapshot, editorRevision: current.editorRevision },
    )

    if (!prepared.ok) {
      const firstCode = prepared.issues[0]?.code ?? 'validation_failed'
      return makeError(firstCode, prepared.issues[0]?.message ?? 'Patch validation failed.', {
        issues: prepared.issues,
        currentRevision: current.editorRevision,
        currentDocumentId: current.documentId,
      })
    }

    const existingCount = current.snapshot.board.entities.length
    const deletedCount = prepared.prepared.diff.deletedEntities.length
    const isBroadDestructive =
      prepared.prepared.requiresBackup ||
      (existingCount >= 4 && deletedCount > existingCount / 2) ||
      (existingCount > 0 && deletedCount >= existingCount)

    if (isBroadDestructive && params.confirmDestructive !== true) {
      return makeError(
        'confirmation_required',
        `This patch performs a broad destructive change (deleting ${deletedCount} of ${existingCount} entities${prepared.prepared.requiresBackup ? ' or replacing the document' : ''}). Pass confirmDestructive: true after confirming with the user.`,
        { currentRevision: current.editorRevision, currentDocumentId: current.documentId },
      )
    }

    const committed = await commitTransaction(prepared.prepared, {
      getCurrent: () => this.getCurrentSnapshot(),
      backupBeforeReplace: this.backupBeforeReplace,
      commit: (docId, rev, next, vp, opts) =>
        this.editor.getState().commitPreparedTransaction(docId, rev, next, vp, opts),
    })

    if (!committed.ok) {
      const latest = this.getCurrentSnapshot()
      const first = committed.issues[0]
      return makeError(first?.code ?? 'commit_failed', first?.message ?? 'Failed to commit patch.', {
        issues: committed.issues,
        currentRevision: latest.editorRevision,
        currentDocumentId: latest.documentId,
      })
    }

    const latest = this.getCurrentSnapshot()
    this.onNotice?.(
      committed.diff.isNoOp
        ? 'AI agent patch resulted in no changes'
        : `AI agent updated canvas (${committed.affectedIds.length} affected)`,
    )

    return {
      ok: true,
      result: {
        transactionId: committed.transactionId,
        documentId: committed.documentId,
        previousEditorRevision: committed.previousEditorRevision,
        editorRevision: committed.editorRevision,
        contentFingerprint: await computeBoardFingerprint(latest.snapshot.board),
        affectedIds: committed.affectedIds,
        createdIds: committed.createdIds,
        diff: committed.diff,
      },
    }
  }

  private async layoutCanvas(params: Record<string, unknown>): Promise<CanvasActionResult> {
    const current = this.getCurrentSnapshot()
    if (current.activeInteraction) {
      return makeError(
        'interaction_active',
        `Cannot run layout while a ${current.activeInteraction} interaction is in progress.`,
        { currentRevision: current.editorRevision, currentDocumentId: current.documentId },
      )
    }

    const expectedRevision = typeof params.expectedRevision === 'string' ? params.expectedRevision : undefined
    if (expectedRevision && expectedRevision !== current.editorRevision) {
      return makeError(
        'revision_conflict',
        `Expected editor revision "${expectedRevision}", but active revision is "${current.editorRevision}".`,
        { currentRevision: current.editorRevision, currentDocumentId: current.documentId },
      )
    }

    const algorithm = typeof params.algorithm === 'string' ? params.algorithm : 'layered'
    const scopeParam = typeof params.scope === 'string' ? params.scope : 'board'
    const directionParam = typeof params.direction === 'string' ? params.direction : 'RIGHT'
    const direction: LayoutDirection =
      directionParam === 'LEFT' || directionParam === 'DOWN' || directionParam === 'UP'
        ? directionParam
        : 'RIGHT'
    const spacing = typeof params.spacing === 'number' && Number.isFinite(params.spacing)
      ? Math.max(16, Math.min(240, Math.round(params.spacing)))
      : 48
    const levels = typeof params.levels === 'number' && Number.isFinite(params.levels)
      ? Math.max(24, Math.min(320, Math.round(params.levels)))
      : 84
    const columns = typeof params.columns === 'number' && Number.isFinite(params.columns)
      ? Math.max(1, Math.min(12, Math.round(params.columns)))
      : undefined
    const entityIds = Array.isArray(params.entityIds)
      ? params.entityIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : undefined
    const containerId = typeof params.containerId === 'string' && params.containerId.length > 0
      ? params.containerId
      : undefined

    const board: Board = current.snapshot.board
    let commands: Parameters<typeof prepareTransaction>[1]['commands'] = []
    let warnings: string[] = []
    let skippedLockedIds: string[] = []

    if (algorithm === 'hierarchy') {
      if (!this.runHierarchyLayout) {
        return makeError('layout_unavailable', 'Hierarchy layout runner is not configured in this environment.')
      }
      const hScope: 'all' | 'selection' | 'subtree' =
        scopeParam === 'selection' || scopeParam === 'subtree' ? scopeParam : 'all'
      const ids = entityIds ?? (hScope === 'selection' ? [...this.editor.getState().selected] : [])
      const positions = await this.runHierarchyLayout(board, hScope, ids, direction, spacing, levels)
      if (positions.size > 0) {
        commands = [{
          type: 'applyLayoutPositions',
          positions: [...positions.entries()].map(([id, position]) => ({ id, position })),
        }]
      }
    } else {
      if (!this.runCompositionLayout) {
        return makeError('layout_unavailable', 'Composition layout runner is not configured in this environment.')
      }
      const mode: CompositionLayoutMode =
        algorithm === 'grid' || algorithm === 'linear-horizontal' || algorithm === 'linear-vertical'
          ? algorithm
          : 'layered'
      const cScope: 'all' | 'selection' | 'container' =
        scopeParam === 'container' || scopeParam === 'selection'
          ? scopeParam
          : 'all'
      if (cScope === 'container' && !containerId) {
        return makeError('invalid_params', 'layout_canvas with scope "container" requires containerId.')
      }
      const layoutRes = await this.runCompositionLayout(board, {
        mode,
        scope: cScope,
        containerId,
        entityIds: entityIds ?? (cScope === 'selection' ? [...this.editor.getState().selected] : undefined),
        direction,
        spacing,
        levels,
        columns,
      })
      commands = layoutRes.commands
      warnings = layoutRes.warnings
      skippedLockedIds = layoutRes.skippedLockedIds
    }

    if (commands.length === 0) {
      return {
        ok: true,
        result: {
          documentId: current.documentId,
          editorRevision: current.editorRevision,
          movedCount: 0,
          affectedIds: [],
          warnings: warnings.length ? warnings : ['No movable entities matched the layout scope.'],
          skippedLockedIds,
        },
      }
    }

    const prepared = await prepareTransaction(
      { ...current.snapshot, editorRevision: current.editorRevision },
      { actor: 'system', commands, warnings },
    )
    if (!prepared.ok) {
      return makeError(prepared.issues[0]?.code ?? 'layout_failed', prepared.issues[0]?.message ?? 'Layout failed.', {
        issues: prepared.issues,
        currentRevision: current.editorRevision,
        currentDocumentId: current.documentId,
      })
    }

    const committed = await commitTransaction(prepared.prepared, {
      getCurrent: () => this.getCurrentSnapshot(),
      backupBeforeReplace: this.backupBeforeReplace,
      commit: (docId, rev, next, vp, opts) =>
        this.editor.getState().commitPreparedTransaction(docId, rev, next, vp, opts),
    })

    if (!committed.ok) {
      const latest = this.getCurrentSnapshot()
      return makeError(committed.issues[0]?.code ?? 'commit_failed', committed.issues[0]?.message ?? 'Layout commit failed.', {
        issues: committed.issues,
        currentRevision: latest.editorRevision,
        currentDocumentId: latest.documentId,
      })
    }

    const latest = this.getCurrentSnapshot()
    this.onNotice?.(`AI agent arranged canvas (${algorithm})`)

    return {
      ok: true,
      result: {
        documentId: committed.documentId,
        previousEditorRevision: committed.previousEditorRevision,
        editorRevision: committed.editorRevision,
        contentFingerprint: await computeBoardFingerprint(latest.snapshot.board),
        affectedIds: committed.affectedIds,
        warnings,
        skippedLockedIds,
      },
    }
  }

  private async focusCanvas(params: Record<string, unknown>): Promise<CanvasActionResult> {
    const state = this.editor.getState()
    const board = state.history.present.board
    const entityIds = Array.isArray(params.entityIds)
      ? params.entityIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : typeof params.entityId === 'string' && params.entityId.length > 0
        ? [params.entityId]
        : []
    const fitAll = params.fitBoard === true || entityIds.length === 0
    const select = params.select !== false

    const validEntityIds = entityIds.filter(id => board.entities.some(e => e.id === id))
    const missingIds = entityIds.filter(id => !validEntityIds.includes(id))

    if (entityIds.length > 0 && validEntityIds.length === 0) {
      return makeError('not_found', `None of the requested entity IDs exist on the active board: ${missingIds.join(', ')}`)
    }

    if (select && validEntityIds.length > 0) {
      if (this.viewportController) {
        this.viewportController.selectEntities(validEntityIds)
      } else {
        this.editor.setState({ selected: validEntityIds, focus: { kind: 'node', id: validEntityIds[0] } })
      }
    }

    if (this.viewportController) {
      if (fitAll) {
        this.viewportController.fitBoard()
      } else if (validEntityIds.length === 1 && params.fitSelection !== true) {
        this.viewportController.focusEntity(validEntityIds[0])
      } else {
        this.viewportController.fitEntities(validEntityIds)
      }
    }

    return {
      ok: true,
      result: {
        focusedIds: validEntityIds,
        missingIds,
        fitBoard: fitAll,
        selected: select ? validEntityIds : state.selected,
      },
    }
  }

  private async checkCanvas(params: Record<string, unknown>): Promise<CanvasActionResult> {
    const state = this.editor.getState()
    const board = state.history.present.board
    const maxFindings = typeof params.maxFindings === 'number' && Number.isFinite(params.maxFindings)
      ? Math.max(1, Math.min(200, Math.round(params.maxFindings)))
      : 50
    const report = analyzeBoardVisualQuality(board, { maxFindings })
    return {
      ok: true,
      result: {
        documentId: state.history.present.metadata.id,
        editorRevision: state.editorRevision,
        ...report,
      },
    }
  }

  private async getCanvasCapabilities(): Promise<CanvasActionResult> {
    return {
      ok: true,
      result: {
        documentSchemaVersion: 4,
        exchangeFormats: {
          fullDocument: { format: 'visual-workspace-document', versions: [1, 2, 3, 4] },
          compactExchange: { format: 'visual-workspace-compact', versions: [1, 2, 3] },
          patch: { format: 'visual-workspace-patch', versions: [1, 2] },
          context: { format: 'visual-workspace-context', versions: [1, 2] },
        },
        entityTypes: AVAILABLE_ENTITY_TYPES,
        semanticTypes: semanticCapabilities(),
        connectorRouting: connectorRoutingCapabilities,
        customPorts: customPortCapabilities,
        ...(this.renderCanvas ? { visualInspection: canvasRenderCapabilities } : {}),
        shapeKinds: ['rectangle', 'rounded-rectangle', 'ellipse', 'circle', 'diamond', 'cylinder'],
        layoutAlgorithms: ['hierarchy', 'layered', 'grid', 'linear-horizontal', 'linear-vertical'],
        layoutScopes: ['board', 'selection', 'container', 'subtree'],
        layoutDirections: ['RIGHT', 'LEFT', 'DOWN', 'UP'],
        contentCapabilities: {
          formats: ['plain', 'markdown'],
          sizingModes: ['auto', 'fixed-width', 'manual'],
          presentationModes: ['compact', 'standard', 'expanded'],
          bodySupportedOn: ['mindmap', 'shape', 'container'],
          markdownSupported: true,
        },
        connectionCapabilities: {
          directions: ['undirected', 'forward', 'reverse', 'bidirectional'],
          routingKinds: ['straight', 'curved', 'elbow'],
          strokePatterns: ['solid', 'dashed', 'dotted', 'dash-dot'],
          markers: [
            'none', 'arrow', 'filled-arrow', 'triangle',
            'diamond', 'filled-diamond', 'circle',
            'filled-circle', 'bar', 'crow-foot',
          ],
          presets: CONNECTION_PRESETS.map(p => ({
            id: p.id,
            name: p.name,
            category: p.category,
            semantics: p.semantics,
            style: p.style,
          })),
        },
        schemaResources: [
          'visual-workspace://schemas/document',
          'visual-workspace://schemas/compact-exchange',
          'visual-workspace://schemas/patch',
          'visual-workspace://schemas/context',
        ],
      },
    }
  }
}
