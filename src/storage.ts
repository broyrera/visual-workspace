import Dexie, { type Table } from 'dexie'
import { decode, type Board, type Viewport } from './domain.ts'
import { seed } from './seed.ts'

export const legacyKey = 'visual-workspace:poc:v1'
export const initialViewport = { x: 0, y: 0, zoom: 1 }
export type Snapshot = { board: Board; viewport: Viewport }
type StoredSnapshot = Snapshot & { id: string; revision?: number }
type Recovery = Snapshot & { id: string; baseRevision: number; savedAt: number }
const db = new Dexie('visual-workspace')
db.version(1).stores({ boards: 'id' })
db.version(2).stores({ boards: 'id', recovery: 'id' })
const boards: Table<StoredSnapshot, string> = db.table('boards')
const recovery: Table<Recovery, string> = db.table('recovery')
const id = 'local-board'

export async function openBoard() {
  const saved = await boards.get(id)
  if (saved) return { ...decode(JSON.stringify(saved)), revision: saved.revision ?? 0, restored: true, error: false }
  const legacy = localStorage.getItem(legacyKey)
  const snapshot = legacy ? decode(legacy) : { board: seed, viewport: initialViewport }
  try {
    await boards.add({ id, ...snapshot, revision: 0 })
  } catch (error) {
    if (!(error instanceof Dexie.ConstraintError)) throw error
    const concurrent = await boards.get(id)
    if (!concurrent) throw error
    return { ...decode(JSON.stringify(concurrent)), revision: concurrent.revision ?? 0, restored: true, error: false }
  }
  return { ...snapshot, revision: 0, restored: !!legacy, error: false }
}

// The read and conditional write share a transaction across tabs.
export function saveBoard(snapshot: Snapshot, expectedRevision = 0, recoveryId = crypto.randomUUID()) {
  return db.transaction('rw', boards, recovery, async () => {
    const previous = await boards.get(id)
    if (!previous) throw new Error('The saved board no longer exists')
    const revision = previous.revision ?? 0
    if (revision !== expectedRevision) {
      await recovery.put({ id: recoveryId, ...snapshot, baseRevision: expectedRevision, savedAt: Date.now() })
      return { revision: expectedRevision, conflict: true }
    }
    await boards.put({ id, ...snapshot, revision: revision + 1 })
    return { revision: revision + 1, conflict: false }
  })
}

export async function exportRecovery(current?: Snapshot) {
  const [copies, saved] = await Promise.all([recovery.toArray(), boards.get(id)])
  return { current, saved, copies }
}
