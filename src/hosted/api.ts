import type { Board, DocumentMetadata } from '../domain.ts'
import type { DocumentCommand } from '../command-types.ts'

export type Role = 'owner' | 'editor' | 'viewer'
export type Account = { id: string; displayName: string; email: string }
export type HostedWorkspace = { id: string; name: string; description: string; personal: boolean; role: Role; shared: boolean }
export type DocumentSummary = { id: string; title: string; revision: string; updatedAt: string; archivedAt: string | null }
export type HostedDocument = Omit<DocumentSummary, 'title' | 'updatedAt'> & {
  board: Board
  metadata: DocumentMetadata
  workspaceId: string
  fingerprint: string
  role: Role
}
export type Mutation = { clientMutationId: string; expectedRevision: string; confirmDestructive?: boolean }
export type CommandMutation = Mutation & { commands: DocumentCommand[] }
export type MutationResult = { document: HostedDocument; isNoOp: boolean; warnings: string[] | null }

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch('/api/v1' + path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(35_000),
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok || !payload || !('data' in payload)) {
    const error = payload?.error
    throw new ApiError(response.status, error?.code ?? 'unavailable', error?.message ?? 'The hosted workspace is unavailable.')
  }
  return payload.data
}

export const documentPath = (id: string) => '/documents/' + encodeURIComponent(id)
export const workspacePath = (id: string) => '/workspaces/' + encodeURIComponent(id)

export function downloadJson(title: string, value: unknown) {
  const href = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = href
  link.download = title.replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 100) + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(href), 1_000)
}
