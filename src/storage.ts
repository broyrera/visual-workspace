import Dexie, { type Table } from 'dexie'
import {
  DEFAULT_BOARD_TITLE, createMetadata, decode, metadataSchema, validateBoard, viewportSchema,
  type Board, type DocumentMetadata, type DocumentSnapshot, type Viewport,
} from './domain.ts'
import { seed } from './seed.ts'

export const legacyKey = 'visual-workspace:poc:v1'
export const storageKey = 'local-board'
export const initialViewport: Viewport = { x: 0, y: 0, zoom: 1 }
export type Snapshot = { board: Board; viewport: Viewport; metadata?: DocumentMetadata }
type StoredSnapshot = {
  id: string
  metadata?: DocumentMetadata
  board: Board
  viewport: Viewport
  revision?: number
}
type Recovery = {
  id: string
  metadata?: DocumentMetadata
  board: Board
  viewport: Viewport
  baseRevision: number
  reason?: 'conflict' | 'pre-replace-backup'
  savedAt: number
}

const db = new Dexie('visual-workspace')
db.version(1).stores({ boards: 'id' })
db.version(2).stores({ boards: 'id', recovery: 'id' })
const boards: Table<StoredSnapshot, string> = db.table('boards')
const recovery: Table<Recovery, string> = db.table('recovery')

function normalizeStored(saved: StoredSnapshot): { board: Board; viewport: Viewport; metadata?: DocumentMetadata } {
  const validated = validateBoard(saved.board, { allowV1: true })
  if (!validated.ok) throw new Error(validated.issues[0].message)
  const viewport = viewportSchema.parse(saved.viewport)
  const meta = metadataSchema.safeParse(saved.metadata)
  return { board: validated.board, viewport, metadata: meta.success ? meta.data : undefined }
}

export async function openBoard() {
  const saved = await boards.get(storageKey)
  if (saved) {
    const normalized = normalizeStored(saved)
    let metadata = normalized.metadata
    if (!metadata) {
      const migrated = createMetadata(DEFAULT_BOARD_TITLE)
      metadata = await db.transaction('rw', boards, async () => {
        const current = await boards.get(storageKey)
        if (!current) return migrated
        const currentMeta = metadataSchema.safeParse(current.metadata)
        if (currentMeta.success) return currentMeta.data
        await boards.put({ ...current, board: normalized.board, viewport: normalized.viewport, metadata: migrated })
        return migrated
      })
    }
    return {
      metadata,
      board: normalized.board,
      viewport: normalized.viewport,
      revision: saved.revision ?? 0,
      restored: true,
      error: false,
    }
  }
  const legacy = localStorage.getItem(legacyKey)
  const snapshot = legacy ? decode(legacy) : { board: seed, viewport: initialViewport }
  const metadata = createMetadata(DEFAULT_BOARD_TITLE)
  try {
    await boards.add({ id: storageKey, metadata, ...snapshot, revision: 0 })
  } catch (error) {
    if (!(error instanceof Dexie.ConstraintError)) throw error
    const concurrent = await boards.get(storageKey)
    if (!concurrent) throw error
    const normalized = normalizeStored(concurrent)
    return {
      metadata: normalized.metadata ?? createMetadata(DEFAULT_BOARD_TITLE),
      board: normalized.board,
      viewport: normalized.viewport,
      revision: concurrent.revision ?? 0,
      restored: true,
      error: false,
    }
  }
  return { metadata, ...snapshot, revision: 0, restored: !!legacy, error: false }
}

// The read and conditional write share a transaction across tabs.
export function saveBoard(snapshot: DocumentSnapshot, expectedRevision = 0, recoveryId = crypto.randomUUID()) {
  return db.transaction('rw', boards, recovery, async () => {
    const previous = await boards.get(storageKey)
    if (!previous) throw new Error('The saved board no longer exists')
    const revision = previous.revision ?? 0
    if (revision !== expectedRevision) {
      await recovery.put({
        id: recoveryId,
        ...snapshot,
        baseRevision: expectedRevision,
        reason: 'conflict',
        savedAt: Date.now(),
      })
      return { revision: expectedRevision, conflict: true }
    }
    await boards.put({ id: storageKey, ...snapshot, revision: revision + 1 })
    return { revision: revision + 1, conflict: false }
  })
}

export function saveRecoveryBackup(snapshot: DocumentSnapshot, baseRevision: number, backupId = 'replace-' + crypto.randomUUID()) {
  return db.transaction('rw', recovery, async () => {
    await recovery.put({
      id: backupId,
      ...snapshot,
      baseRevision,
      reason: 'pre-replace-backup',
      savedAt: Date.now(),
    })
    return backupId
  })
}

export async function exportRecovery(current?: DocumentSnapshot) {
  const [copies, saved] = await Promise.all([recovery.toArray(), boards.get(storageKey)])
  return { current, saved, copies }
}
