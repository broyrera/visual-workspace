import { Resvg } from '@resvg/resvg-js'
import { connectorRoutingCapabilities, customPortCapabilities } from '@visual-workspace/document-engine'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import {
  MAX_DOCUMENT_BYTES, MAX_PATCH_OPERATIONS, RenderScopeError, analyzeBoardVisualQuality, compileExchange, computeBoardFingerprint,
  computeCompositionLayout, computeHierarchyLayout, evaluatePatchTransaction, evaluateTransaction,
  exportContext, prepareImport, renderBoardSvg, semanticCapabilities, validateBoard, type CommandExecutionContext, type DocumentCommand,
  type DocumentState, type TransactionCandidate,
} from '@visual-workspace/document-engine'
import { createNodeElkLayoutProvider, createNodeElkRunner } from '@visual-workspace/document-engine/layout/elk-node'
import { operations, WORKER_BUILD, type Request } from './protocol.ts'

const CANDIDATE_FONTS = [
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf',
  '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
  '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
]
const FONT_FILES = CANDIDATE_FONTS.filter(path => existsSync(path))
const RESVG_FONT_OPTIONS = FONT_FILES.length
  ? { fontFiles: FONT_FILES, loadSystemFonts: true, defaultFontFamily: FONT_FILES[0].includes('DejaVu') ? 'DejaVu Sans' : 'Noto Sans' }
  : { loadSystemFonts: true, defaultFontFamily: 'sans-serif' }

function renderSvgToPng(svg: string): Uint8Array {
  return new Resvg(svg, { font: RESVG_FONT_OPTIONS }).render().asPng()
}

export class OperationError extends Error {
  readonly code: string
  readonly issues?: unknown[]

  constructor(code: string, message: string, issues?: unknown[]) {
    super(message)
    this.code = code
    this.issues = issues
  }
}

function withinDocumentLimit(value: unknown) {
  if (Buffer.byteLength(JSON.stringify(value) ?? '') > MAX_DOCUMENT_BYTES) {
    throw new OperationError('too_large', 'Document or exchange exceeds the engine size limit.')
  }
}

function executionContext(
  execution: { timestamp: string; idSeed: string },
  actor: CommandExecutionContext['actor'],
): CommandExecutionContext {
  let counter = 0
  return {
    actor,
    now: () => execution.timestamp,
    nextId: () => {
      if (++counter > MAX_PATCH_OPERATIONS * 10) throw new OperationError('too_large', 'Mutation allocated too many IDs.')
      const hex = createHash('sha256').update(JSON.stringify([execution.idSeed, counter])).digest('hex')
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
    },
  }
}

function checkedBoard(raw: unknown, allowLegacy: boolean) {
  withinDocumentLimit(raw)
  if (!allowLegacy && (!raw || typeof raw !== 'object' || !('version' in raw) || raw.version !== 4)) {
    throw new OperationError('invalid_document', 'Authoritative snapshots require Board v4.')
  }
  const result = validateBoard(raw, { allowLegacy, allowV1: allowLegacy, prefix: 'board' })
  if (!result.ok) throw new OperationError('invalid_document', 'Board validation failed.', result.issues)
  return result.board
}

function checkedCandidate(
  result: { ok: true; candidate: TransactionCandidate } | { ok: false; issues: unknown[] },
  snapshot: DocumentState,
  timestamp: string,
) {
  if (!result.ok) throw new OperationError('invalid_mutation', 'Transaction evaluation failed.', result.issues)
  const { candidate } = result
  if (candidate.metadata.id !== snapshot.metadata.id || candidate.metadata.createdAt !== snapshot.metadata.createdAt ||
      (!candidate.isNoOp && candidate.metadata.updatedAt !== timestamp)) {
    throw new OperationError('invalid_mutation', 'Mutation changed authoritative document metadata.', [{
      code: 'metadata_conflict', path: 'metadata', message: 'Use the current document identity, creation time, and supplied mutation timestamp.',
    }])
  }
  withinDocumentLimit(candidate.board)
  return candidate
}

export async function handle(request: Request): Promise<unknown> {
  if (request.operation === 'handshake') return { build: WORKER_BUILD, boardSchemaVersions: [4], operations }
  if (request.operation === 'capabilities') return {
    documentSchemaVersion: 4,
    semanticTypes: semanticCapabilities(),
    connectorRouting: connectorRoutingCapabilities,
    customPorts: customPortCapabilities,
    exchangeFormats: {
      fullDocument: { format: 'visual-workspace-document', versions: [1] },
      compactExchange: { format: 'visual-workspace', versions: [1, 2, 3] },
      patch: { format: 'visual-workspace-patch', versions: [1, 2] },
      context: { format: 'visual-workspace-context', versions: [1, 2] },
    },
    layoutAlgorithms: ['mindmap', 'composition'],
    compositionModes: ['free', 'hierarchy', 'layered', 'grid', 'linear-horizontal', 'linear-vertical'],
    visualInspection: { structuredDiagnostics: true, rendering: 'png' },
  }
  if (request.operation === 'validate_document') return { board: checkedBoard(request.board, true) }

  const metadata = request.snapshot.metadata
  if (metadata.id !== request.documentId) {
    throw new OperationError('document_mismatch', 'Snapshot metadata does not match the request document ID.')
  }
  const board = checkedBoard(request.snapshot.board, false)
  const snapshot = { board, metadata }

  switch (request.operation) {
    case 'fingerprint':
      return { fingerprint: await computeBoardFingerprint(board) }
    case 'evaluate_commands': {
      const candidate = await evaluateTransaction(snapshot, {
        actor: 'system',
        // The shared command executor validates each command and attaches its operation index on failure.
        commands: request.commands as DocumentCommand[],
        baseFingerprint: request.baseFingerprint,
        baseMetadataTitle: request.baseMetadataTitle,
      }, executionContext(request.execution, 'system'))
      return checkedCandidate(candidate, snapshot, request.execution.timestamp)
    }
    case 'evaluate_patch': {
      const candidate = await evaluatePatchTransaction(request.patch, snapshot, executionContext(request.execution, 'patch'))
      return checkedCandidate(candidate, snapshot, request.execution.timestamp)
    }
    case 'compile_exchange': {
      withinDocumentLimit(request.exchange)
      if (request.mode === 'replace' && request.exchange && typeof request.exchange === 'object' &&
          (!('format' in request.exchange) || request.exchange.format === 'visual-workspace-document')) {
        const imported = await prepareImport(JSON.stringify(request.exchange), {
          mode: 'replace', current: snapshot, baseEditorRevision: request.baseRevision,
        })
        if (!imported.ok) throw new OperationError('invalid_exchange', 'Document import failed.', imported.issues)
        const result = await evaluateTransaction(snapshot, {
          actor: 'import',
          commands: [{
            type: 'replaceDocument',
            state: {
              board: imported.prepared.nextState.board,
              metadata: {
                ...metadata,
                title: imported.prepared.sourceFormat === 'legacy-snapshot' ? metadata.title : imported.prepared.nextState.metadata.title,
                updatedAt: request.execution.timestamp,
              },
            },
          }],
          warnings: imported.prepared.warnings.map(warning => warning.message),
        }, executionContext(request.execution, 'import'))
        return checkedCandidate(result, snapshot, request.execution.timestamp)
      }
      const compiled = await compileExchange(request.exchange, {
        existingDocument: request.mode === 'append' ? board : undefined,
        mode: request.mode, direction: request.direction, layoutProvider: createNodeElkLayoutProvider(),
      })
      if (!compiled.ok) throw new OperationError('invalid_exchange', 'Compact exchange compilation failed.', compiled.issues)
      const command: DocumentCommand = request.mode === 'replace' ? {
        type: 'replaceDocument',
        state: {
          board: compiled.board,
          metadata: { ...metadata, title: compiled.title ?? metadata.title, updatedAt: request.execution.timestamp },
        },
      } : {
        type: 'appendDocument',
        additions: {
          entities: compiled.board.entities.slice(board.entities.length),
          connections: compiled.board.connections.slice(board.connections.length),
          collapsed: compiled.board.collapsed.slice(board.collapsed.length),
          openNotes: compiled.board.openNotes.slice(board.openNotes.length),
        },
      }
      const candidate = await evaluateTransaction(snapshot, {
        actor: 'import', commands: [command], warnings: compiled.warnings.map(warning => warning.message),
      }, executionContext(request.execution, 'import'))
      return {
        ...checkedCandidate(candidate, snapshot, request.execution.timestamp),
        idMapping: compiled.idMapping, usedFallbackLayout: compiled.usedFallbackLayout,
      }
    }
    case 'export_context':
      return exportContext(board, metadata, {
        scope: request.scope, focusIds: request.entityIds, includeNotes: request.includeNotes, includeGeometry: request.includeGeometry,
      })
    case 'layout': {
      const layout = request.layout
      if (layout.algorithm === 'composition' && layout.scope === 'container' &&
          !board.entities.some(entity => entity.id === layout.containerId && entity.kind === 'container')) {
        throw new OperationError('invalid_layout', 'Container scope requires a valid containerId.')
      }
      try {
        const runner = createNodeElkRunner()
        if (layout.algorithm === 'mindmap') {
          const positions = await computeHierarchyLayout(runner, board, layout.scope, layout.entityIds ?? [], new Map(),
            layout.direction ?? 'RIGHT', layout.spacing ?? 36, layout.levels ?? 96)
          return { moves: [...positions].map(([id, position]) => ({ id, position })) }
        }
        return await computeCompositionLayout(board, { ...layout, runner })
      } catch (error) {
        if (error instanceof Error && error.name === 'LayoutCollision') throw new OperationError('layout_blocked', error.message)
        throw error
      }
    }
    case 'visual_diagnostics':
      return analyzeBoardVisualQuality(board)
    case 'render_canvas': {
      try {
        let maxWidth = request.maxWidth ?? 1600
        let maxHeight = request.maxHeight ?? 1600
        let rendered = renderBoardSvg(board, {
          scope: request.scope ?? 'board',
          entityIds: request.entityIds,
          region: request.region,
          maxWidth,
          maxHeight,
          background: request.background,
        })
        let pngBytes = renderSvgToPng(rendered.svg)
        let png = Buffer.from(pngBytes).toString('base64')
        while (png.length > 1_400_000 && maxWidth > 256 && maxHeight > 256) {
          maxWidth = Math.max(256, Math.floor(maxWidth * 0.75))
          maxHeight = Math.max(256, Math.floor(maxHeight * 0.75))
          rendered = renderBoardSvg(board, {
            scope: request.scope ?? 'board',
            entityIds: request.entityIds,
            region: request.region,
            maxWidth,
            maxHeight,
            background: request.background,
          })
          pngBytes = renderSvgToPng(rendered.svg)
          png = Buffer.from(pngBytes).toString('base64')
        }
        return { png, metadata: rendered.metadata }
      } catch (error) {
        if (error instanceof RenderScopeError) throw new OperationError(error.code, error.message)
        throw error
      }
    }
  }
}
