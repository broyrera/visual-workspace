import { connectorRoutingCapabilities, customPortCapabilities } from '../src/command-types.ts'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { semanticCapabilities } from '../src/semantic/registry.ts'
import { BridgeRequestError, type CanvasBridge } from './canvas-bridge.ts'

import {
  canvasRenderCapabilities,
  canvasRenderRequestSchema,
  canvasRenderResponseSchema,
} from '../src/integration/bridge-protocol.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SCHEMAS_DIR = path.resolve(__dirname, '../schemas')

const SCHEMA_RESOURCES = [
  {
    name: 'document-schema',
    uri: 'visual-workspace://schemas/document',
    file: 'document.schema.json',
    description: 'Canonical Visual Workspace document schema (v4).',
  },
  {
    name: 'compact-exchange-schema',
    uri: 'visual-workspace://schemas/compact-exchange',
    file: 'exchange.schema.json',
    description: 'Compact AI exchange schema for creating or importing diagrams (v1–v3).',
  },
  {
    name: 'patch-schema',
    uri: 'visual-workspace://schemas/patch',
    file: 'patch.schema.json',
    description: 'Incremental atomic DocumentPatch schema (v1–v2).',
  },
  {
    name: 'context-schema',
    uri: 'visual-workspace://schemas/context',
    file: 'context.schema.json',
    description: 'Scoped canvas context export schema.',
  },
] as const

function okJson(payload: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
  }
}

function errJson(error: unknown) {
  if (error instanceof BridgeRequestError) {
    return {
      isError: true as const,
      content: [{
        type: 'text' as const,
        text: JSON.stringify({
          error: {
            code: error.code,
            message: error.message,
            ...(error.issues ? { issues: error.issues } : {}),
            ...(error.currentRevision ? { currentRevision: error.currentRevision } : {}),
            ...(error.currentDocumentId ? { currentDocumentId: error.currentDocumentId } : {}),
          },
        }, null, 2),
      }],
    }
  }
  return {
    isError: true as const,
    content: [{
      type: 'text' as const,
      text: JSON.stringify({
        error: {
          code: 'unexpected_error',
          message: error instanceof Error ? error.message : String(error),
        },
      }, null, 2),
    }],
  }
}

export function registerVisualWorkspaceTools(server: McpServer, bridge: CanvasBridge): void {
  // Register JSON Schema resources so agents can inspect exact contracts
  for (const res of SCHEMA_RESOURCES) {
    server.registerResource(
      res.name,
      res.uri,
      {
        title: res.name,
        description: res.description,
        mimeType: 'application/json',
      },
      async () => {
        const text = await fs.readFile(path.join(SCHEMAS_DIR, res.file), 'utf8')
        return {
          contents: [{
            uri: res.uri,
            mimeType: 'application/json',
            text,
          }],
        }
      },
    )
  }

  server.registerTool(
    'get_canvas_state',
    {
      title: 'Get Canvas State',
      description:
        'Return the active Visual Workspace connection status, document ID, title, editorRevision, contentFingerprint, entity/connection counts, selected entity IDs, and active interaction state without dumping the entire board.',
      inputSchema: {
        sessionId: z.string().optional().describe('Optional browser session ID when multiple tabs are paired.'),
      },
    },
    async ({ sessionId }) => {
      if (bridge.sessions.size() === 0) {
        return okJson({
          connected: false,
          bridgeUrl: bridge.url,
          sessionCount: 0,
          message: 'No browser canvas is paired yet. Open Visual Workspace and pair using the bridge token.',
        })
      }
      try {
        const result = await bridge.request('get_canvas_state', {}, { sessionId })
        return okJson({
          ...(result as Record<string, unknown>),
          sessionCount: bridge.sessions.size(),
          activeSessionId: bridge.getActiveSession(sessionId).sessionId,
        })
      } catch (error) {
        return errJson(error)
      }
    },
  )

  server.registerTool(
    'get_canvas_context',
    {
      title: 'Get Canvas Context',
      description:
        'Read structured context from the active canvas (board, selection, subtree, or neighborhood) including stable entity/connection IDs, visible body content, semantics, and optional notes or geometry.',
      inputSchema: {
        scope: z.enum(['board', 'selection', 'subtree', 'neighborhood']).default('board')
          .describe('Scope of entities to export.'),
        entityIds: z.array(z.string().min(1)).optional()
          .describe('Target entity IDs for subtree or neighborhood scopes.'),
        depth: z.number().int().min(1).max(6).optional()
          .describe('Traversal depth for neighborhood scope (default 1).'),
        includeNotes: z.boolean().optional()
          .describe('Include supplementary notes (default true).'),
        includeGeometry: z.boolean().optional()
          .describe('Include entity positions and resolved sizes (default false).'),
        sessionId: z.string().optional(),
      },
    },
    async ({ sessionId, ...params }) => {
      try {
        const result = await bridge.request('get_canvas_context', params, { sessionId })
        return okJson(result)
      } catch (error) {
        return errJson(error)
      }
    },
  )

  server.registerTool(
    'import_diagram',
    {
      title: 'Import Diagram',
      description:
        'Create a new diagram or append a visual explanation onto the live canvas using the compact exchange format (format: "visual-workspace", version: 3) or full document format. Defaults to append on non-empty boards. Replace requires confirmReplace: true and creates a mandatory recovery backup.',
      inputSchema: {
        diagram: z.union([z.record(z.string(), z.unknown()), z.string()])
          .describe('Compact exchange JSON object (format: "visual-workspace", version: 3) or JSON string.'),
        mode: z.enum(['append', 'replace']).optional()
          .describe('Append onto existing canvas (default on non-empty boards) or replace the document.'),
        confirmReplace: z.boolean().optional()
          .describe('Must be true when replacing a non-empty board after user authorization.'),
        expectedRevision: z.string().optional()
          .describe('Optional editorRevision from get_canvas_state to guard against concurrent edits.'),
        fitView: z.boolean().optional()
          .describe('Fit the newly imported diagram into the viewport (default true).'),
        sessionId: z.string().optional(),
      },
    },
    async ({ sessionId, ...params }) => {
      try {
        const result = await bridge.request('import_diagram', params, { sessionId })
        return okJson(result)
      } catch (error) {
        return errJson(error)
      }
    },
  )

  server.registerTool(
    'apply_canvas_patch',
    {
      title: 'Apply Canvas Patch',
      description:
        'Apply an atomic versioned DocumentPatch (format: "visual-workspace-patch", version: 2) to incrementally create, update, move, resize, style, group, connect, or delete entities while preserving stable IDs and creating one undoable history entry.',
      inputSchema: {
        patch: z.union([z.record(z.string(), z.unknown()), z.string()])
          .describe('DocumentPatch v2 object or JSON string with documentId, baseFingerprint, and operations.'),
        expectedRevision: z.string().optional()
          .describe('Optional editorRevision from get_canvas_state to guard against concurrent edits.'),
        confirmDestructive: z.boolean().optional()
          .describe('Must be true when deleting more than half of the board or replacing the document.'),
        sessionId: z.string().optional(),
      },
    },
    async ({ sessionId, ...params }) => {
      try {
        const result = await bridge.request('apply_canvas_patch', params, { sessionId })
        return okJson(result)
      } catch (error) {
        return errJson(error)
      }
    },
  )

  server.registerTool(
    'layout_canvas',
    {
      title: 'Layout Canvas',
      description:
        'Arrange entities on the canvas using hierarchy, layered, grid, linear-horizontal, or linear-vertical layout within board, selection, container, or subtree scope.',
      inputSchema: {
        algorithm: z.enum(['hierarchy', 'layered', 'grid', 'linear-horizontal', 'linear-vertical']).default('layered'),
        scope: z.enum(['board', 'selection', 'container', 'subtree']).default('board'),
        direction: z.enum(['RIGHT', 'LEFT', 'DOWN', 'UP']).default('RIGHT'),
        containerId: z.string().min(1).optional().describe('Required when scope is "container".'),
        entityIds: z.array(z.string().min(1)).optional().describe('Optional target IDs for selection/subtree scope.'),
        spacing: z.number().min(16).max(240).optional(),
        levels: z.number().min(24).max(320).optional(),
        columns: z.number().int().min(1).max(12).optional(),
        expectedRevision: z.string().optional(),
        sessionId: z.string().optional(),
      },
    },
    async ({ sessionId, ...params }) => {
      try {
        const result = await bridge.request('layout_canvas', params, { sessionId })
        return okJson(result)
      } catch (error) {
        return errJson(error)
      }
    },
  )

  server.registerTool(
    'focus_canvas',
    {
      title: 'Focus Canvas',
      description:
        'Select and focus specific entities on the canvas, or fit the entire board into view. Use sparingly when directing the user’s attention to a newly created or updated region.',
      inputSchema: {
        entityIds: z.array(z.string().min(1)).optional().describe('Entity IDs to select and focus.'),
        fitBoard: z.boolean().optional().describe('Fit the entire board into view.'),
        fitSelection: z.boolean().optional().describe('Fit the specified entityIds into view even for a single entity.'),
        select: z.boolean().optional().describe('Whether to update canvas selection (default true).'),
        sessionId: z.string().optional(),
      },
    },
    async ({ sessionId, ...params }) => {
      try {
        const result = await bridge.request('focus_canvas', params, { sessionId })
        return okJson(result)
      } catch (error) {
        return errJson(error)
      }
    },
  )

  server.registerTool(
    'check_canvas',
    {
      title: 'Check Canvas Diagnostics',
      description:
        'Run visual quality diagnostics on the active board to detect overlapping entities, clipped container children, content overflow, unlabeled connectors, and excessive density.',
      inputSchema: {
        maxFindings: z.number().int().min(1).max(200).optional(),
        sessionId: z.string().optional(),
      },
    },
    async ({ sessionId, ...params }) => {
      try {
        const result = await bridge.request('check_canvas', params, { sessionId })
        return okJson(result)
      } catch (error) {
        return errJson(error)
      }
    },
  )

  server.registerTool(
    'get_canvas_render',
    {
      title: 'Render Canvas as PNG',
      description:
        'Capture a read-only PNG of the viewport, board, selection, or region. Region coordinates are in canvas world units.',
      inputSchema: canvasRenderRequestSchema.extend({
        scope: z.string().optional().describe('viewport (default), board, selection, or region'),
        sessionId: z.string().optional(),
      }),
    },
    async ({ sessionId, ...params }) => {
      try {
        const reply = await bridge.request('get_canvas_render', params, { sessionId })
        const result = canvasRenderResponseSchema.safeParse(reply)
        if (!result.success) {
          return errJson(new BridgeRequestError({ code: 'capture_failed', message: 'The browser returned an invalid PNG response.' }))
        }
        const { png, metadata } = result.data
        return {
          content: [
            { type: 'text' as const, text: JSON.stringify(metadata) },
            { type: 'image' as const, mimeType: 'image/png', data: png },
          ],
        }
      } catch (error) {
        return errJson(error)
      }
    },
  )

  server.registerTool(
    'get_canvas_capabilities',
    {
      title: 'Get Canvas Capabilities',
      description:
        'Return supported schema versions, entity types, shape kinds, layout algorithms, content sizing/presentation modes, connection presets/markers, and JSON Schema resource URIs.',
      inputSchema: {
        includeSchemas: z.boolean().optional()
          .describe('Optionally embed the compact-exchange and patch JSON schemas directly in the response.'),
        sessionId: z.string().optional(),
      },
    },
    async ({ includeSchemas, sessionId }) => {
      try {
        const base = bridge.sessions.size() > 0
          ? (await bridge.request<Record<string, unknown>>('get_canvas_capabilities', {}, { sessionId }))
          : {
              connected: false,
              documentSchemaVersion: 4,
              semanticTypes: semanticCapabilities(),
              connectorRouting: connectorRoutingCapabilities,
              customPorts: customPortCapabilities,
              visualInspection: canvasRenderCapabilities,
              exchangeFormats: {
                fullDocument: { format: 'visual-workspace-document', versions: [1, 2, 3, 4] },
                compactExchange: { format: 'visual-workspace-compact', versions: [1, 2, 3] },
                patch: { format: 'visual-workspace-patch', versions: [1, 2] },
                context: { format: 'visual-workspace-context', versions: [1, 2] },
              },
              schemaResources: SCHEMA_RESOURCES.map(r => r.uri),
            }
        if (includeSchemas) {
          const [compactSchema, patchSchema] = await Promise.all([
            fs.readFile(path.join(SCHEMAS_DIR, 'exchange.schema.json'), 'utf8').then(s => JSON.parse(s)),
            fs.readFile(path.join(SCHEMAS_DIR, 'patch.schema.json'), 'utf8').then(s => JSON.parse(s)),
          ])
          return okJson({ ...base, schemas: { compactExchange: compactSchema, patch: patchSchema } })
        }
        return okJson(base)
      } catch (error) {
        return errJson(error)
      }
    },
  )
}
