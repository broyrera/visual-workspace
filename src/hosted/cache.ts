import Dexie, { type Table } from 'dexie'
import type { DocumentSnapshot } from '../domain'
import type { CommandMutation, HostedDocument } from './api'

type CachedDocument = { scope: string; accountId: string; documentId: string; document: HostedDocument }
export type Draft = {
  id: string
  scope: string
  baseRevision: string
  snapshot: DocumentSnapshot
  pending: (Omit<CommandMutation, 'expectedRevision'> & { expectedRevision?: string })[]
  updatedAt: number
}

const db = new Dexie('visual-workspace-hosted')
db.version(1).stores({ snapshots: 'scope,[accountId+documentId]', drafts: 'id,scope' })
const snapshots: Table<CachedDocument, string> = db.table('snapshots')
const drafts: Table<Draft, string> = db.table('drafts')

export const documentScope = (accountId: string, doc: HostedDocument) => [accountId, doc.workspaceId, doc.id].join('/')
export const saveDraft = (draft: Draft) => drafts.put(draft)
export const clearDraft = (id: string) => drafts.delete(id)
export const getDrafts = (scope: string) => drafts.where('scope').equals(scope).reverse().sortBy('updatedAt')
export const getDocumentDrafts = (accountId: string, documentId: string) =>
  drafts.where('scope').startsWith(accountId + '/')
    .filter(draft => draft.scope.endsWith('/' + documentId)).reverse().sortBy('updatedAt')

export async function cacheDocument(accountId: string, document: HostedDocument) {
  const scope = documentScope(accountId, document)
  await db.transaction('rw', snapshots, async () => {
    const existing = await snapshots.get(scope)
    if (!existing || BigInt(existing.document.revision) <= BigInt(document.revision)) {
      await snapshots.put({ scope, accountId, documentId: document.id, document })
    }
  })
}

export async function getCachedDocument(accountId: string, documentId: string) {
  return (await snapshots.where('[accountId+documentId]').equals([accountId, documentId]).first())?.document
}

export function forgetCachedDocument(accountId: string, document: HostedDocument) {
  return snapshots.delete(documentScope(accountId, document))
}
