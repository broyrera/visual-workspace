import type { Board, Point } from '../domain/domain.ts'

export const cardSize = { width: 178, height: 48 }
export type LayoutScope = 'all' | 'root' | 'subtree' | 'selection'
export type Direction = 'RIGHT' | 'LEFT' | 'DOWN' | 'UP'

export interface LayoutRequest {
  scope: LayoutScope
  entityIds?: string[]
  direction: Direction
  spacing: number
  levels: number
}

export interface LayoutPlan {
  positions: Map<string, Point>
  warnings: string[]
  fallbackUsed: boolean
  reason?: string
}

export interface LayoutProvider {
  compute(
    board: Board,
    request: LayoutRequest,
    dimensions?: Map<string, typeof cardSize>,
    signal?: AbortSignal,
  ): Promise<LayoutPlan>
}
