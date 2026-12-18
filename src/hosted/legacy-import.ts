import {
  DEFAULT_BOARD_TITLE, createMetadata, decode, metadataSchema, validateBoard, viewportSchema,
  type DocumentSnapshot,
} from '../domain'

const legacyKey = 'visual-workspace:poc:v1'

async function readOldBoard(): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('visual-workspace')
    request.onupgradeneeded = () => request.transaction?.abort()
    request.onerror = () => {
      if (request.error?.name === 'AbortError') resolve(undefined)
      else reject(request.error ?? new Error('Could not read the old browser database.'))
    }
    request.onsuccess = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('boards')) { db.close(); resolve(undefined); return }
      const get = db.transaction('boards', 'readonly').objectStore('boards').get('local-board')
      get.onerror = () => { db.close(); reject(get.error ?? new Error('Could not read the old board.')) }
      get.onsuccess = () => { db.close(); resolve(get.result as unknown) }
    }
  })
}

export async function readLocalBoardForImport(): Promise<DocumentSnapshot> {
  const saved = await readOldBoard()
  if (saved) {
    if (typeof saved !== 'object' || !('board' in saved) || !('viewport' in saved)) {
      throw new Error('The old board has an invalid format.')
    }
    const record = saved as { board: unknown; viewport: unknown; metadata?: unknown }
    const checked = validateBoard(record.board, { allowV1: true })
    if (!checked.ok) throw new Error(checked.issues[0].message)
    const metadata = metadataSchema.safeParse(record.metadata)
    return { board: checked.board, viewport: viewportSchema.parse(record.viewport),
      metadata: metadata.success ? metadata.data : createMetadata(DEFAULT_BOARD_TITLE) }
  }
  const legacy = localStorage.getItem(legacyKey)
  if (!legacy) throw new Error('There is no saved local board on this browser origin. Use Import JSON for another origin.')
  return { ...decode(legacy), metadata: createMetadata(DEFAULT_BOARD_TITLE) }
}
