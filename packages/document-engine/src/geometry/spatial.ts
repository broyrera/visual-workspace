import type { Box } from './routing.ts'

// Uniform cells are sufficient for card-sized obstacles. Large queries fall back to a scan.
export class BoxIndex {
  private readonly cellSize = 256
  private readonly cells = new Map<string, Box[]>()
  private readonly boxes: Box[] = []
  private readonly oversized: Box[] = []

  add(box: Box) {
    this.boxes.push(box)
    const [left, top, right, bottom] = this.bounds(box)
    if (![left, top, right, bottom].every(Number.isSafeInteger) || (right - left + 1) * (bottom - top + 1) > 64) {
      this.oversized.push(box)
      return
    }
    for (let x = left; x <= right; x++) for (let y = top; y <= bottom; y++) {
      const key = x + ',' + y
      const cell = this.cells.get(key)
      if (cell) cell.push(box)
      else this.cells.set(key, [box])
    }
  }

  intersects(box: Box, pad = 0, exclude?: (candidate: Box) => boolean) {
    const { x, y, width, height } = box
    const match = (candidate: Box) => x - pad < candidate.x + candidate.width &&
      x + width + pad > candidate.x && y - pad < candidate.y + candidate.height &&
      y + height + pad > candidate.y && !exclude?.(candidate)
    const [left, top, right, bottom] = this.bounds(box, pad)
    if (![left, top, right, bottom].every(Number.isSafeInteger) || (right - left + 1) * (bottom - top + 1) > 64) return this.boxes.some(match)
    if (this.oversized.some(match)) return true
    for (let cx = left; cx <= right; cx++) for (let cy = top; cy <= bottom; cy++) {
      if (this.cells.get(cx + ',' + cy)?.some(match)) return true
    }
    return false
  }

  query(box: Box, pad = 0): Box[] {
    const { x, y, width, height } = box
    const seen = new Set<Box>()
    const collect = (candidate: Box) => {
      if (seen.has(candidate)) return
      if (x - pad < candidate.x + candidate.width &&
        x + width + pad > candidate.x && y - pad < candidate.y + candidate.height &&
        y + height + pad > candidate.y) {
        seen.add(candidate)
      }
    }
    const [left, top, right, bottom] = this.bounds(box, pad)
    if (![left, top, right, bottom].every(Number.isSafeInteger) || (right - left + 1) * (bottom - top + 1) > 64) {
      for (const candidate of this.boxes) collect(candidate)
      return [...seen]
    }
    for (const candidate of this.oversized) collect(candidate)
    for (let cx = left; cx <= right; cx++) for (let cy = top; cy <= bottom; cy++) {
      const cell = this.cells.get(cx + ',' + cy)
      if (!cell) continue
      for (const candidate of cell) collect(candidate)
    }
    return [...seen]
  }

  private bounds(box: Box, pad = 0) {
    return [box.x - pad, box.y - pad, box.x + box.width + pad, box.y + box.height + pad]
      .map(value => Math.floor(value / this.cellSize))
  }
}
