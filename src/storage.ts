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
export type StoredSnapshot = {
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

export interface BoardStoreAdapter {
  get: () => Promise<StoredSnapshot | undefined>
  add: (record: StoredSnapshot) => Promise<void>
  put: (record: StoredSnapshot) => Promise<void>
  runMigration: <T>(fn: () => Promise<T>) => Promise<T>
  isConstraintError: (error: unknown) => boolean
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

async function resolveSavedSnapshot(store: BoardStoreAdapter, initial: StoredSnapshot) {
  const initialNorm = normalizeStored(initial)
  const initialVersion = (initial.board as { version?: number }).version
  if (initialNorm.metadata && initialVersion === initialNorm.board.version) {
    return {
      metadata: initialNorm.metadata,
      board: initialNorm.board,
      viewport: initialNorm.viewport,
      revision: initial.revision ?? 0,
      restored: true,
      error: false,
    }
  }
  const migrated = await store.runMigration(async () => {
    const current = await store.get()
    if (!current) {
      return {
        metadata: createMetadata(DEFAULT_BOARD_TITLE),
        board: initialNorm.board,
        viewport: initialNorm.viewport,
        revision: initial.revision ?? 0,
      }
    }
    const currentNorm = normalizeStored(current)
    const currentVersion = (current.board as { version?: number }).version
    if (currentNorm.metadata && currentVersion === currentNorm.board.version) {
      return {
        metadata: currentNorm.metadata,
        board: currentNorm.board,
        viewport: currentNorm.viewport,
        revision: current.revision ?? 0,
      }
    }
    const metadata = currentNorm.metadata ?? createMetadata(DEFAULT_BOARD_TITLE)
    await store.put({
      ...current,
      board: currentNorm.board,
      viewport: currentNorm.viewport,
      metadata,
    })
    return {
      metadata,
      board: currentNorm.board,
      viewport: currentNorm.viewport,
      revision: current.revision ?? 0,
    }
  })
  return { ...migrated, restored: true, error: false }
}

export async function openBoardWithStore(
  store: BoardStoreAdapter,
  readLegacy: () => string | null,
) {
  const saved = await store.get()
  if (saved) return resolveSavedSnapshot(store, saved)

  const legacy = readLegacy()
  const snapshot = legacy ? decode(legacy) : { board: seed, viewport: initialViewport }
  const metadata = createMetadata(DEFAULT_BOARD_TITLE)
  try {
    await store.add({ id: storageKey, metadata, ...snapshot, revision: 0 })
  } catch (error) {
    if (!store.isConstraintError(error)) throw error
    const concurrent = await store.get()
    if (!concurrent) throw error
    return resolveSavedSnapshot(store, concurrent)
  }
  return { metadata, ...snapshot, revision: 0, restored: !!legacy, error: false }
}

const dexieBoardStore: BoardStoreAdapter = {
  get: () => boards.get(storageKey),
  add: async record => { await boards.add(record) },
  put: async record => { await boards.put(record) },
  runMigration: fn => db.transaction('rw', boards, fn),
  isConstraintError: error => error instanceof Dexie.ConstraintError,
}

export function openBoard() {
  return openBoardWithStore(dexieBoardStore, () => localStorage.getItem(legacyKey))
}

export async function readLocalBoardForImport(): Promise<DocumentSnapshot> {
  const saved = await boards.get(storageKey)
  const legacy = saved ? null : localStorage.getItem(legacyKey)
  const snapshot: Snapshot | null = saved ? normalizeStored(saved) : legacy ? decode(legacy) : null
  if (!snapshot) throw new Error('There is no saved local board on this browser origin.')
  return { ...snapshot, metadata: snapshot.metadata ?? createMetadata(DEFAULT_BOARD_TITLE) }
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
