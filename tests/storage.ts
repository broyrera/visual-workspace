import { expect, type Page } from '@playwright/test'
import type { Board, Viewport } from '../src/domain'

export async function savedBoard(page: Page) {
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  return page.evaluate(() => new Promise<{ board: Board; viewport: Viewport }>((resolve, reject) => {
    const open = indexedDB.open('visual-workspace')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const get = db.transaction('boards').objectStore('boards').get('local-board')
      get.onerror = () => { db.close(); reject(get.error) }
      get.onsuccess = () => { db.close(); resolve({ board: get.result.board, viewport: get.result.viewport }) }
    }
  }))
}
