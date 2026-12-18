import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  computeWheelZoomDelta,
  detailAt, estimateEdgeLabelSize, estimateMarkerOverhang,
  overlaps, padBox, pathBounds, pathEndpoints, worldView, VisibilityGrid, zoomViewportAtPoint,
} from './viewport.ts'

const viewport = { x: 0, y: 0, width: 100, height: 100 }

test('curve hull covers geometry entering the viewport when both endpoints are offscreen', () => {
  assert.ok(pathBounds('M-300,0 C300 50 300 100 -300 100').some(box => overlaps(box, viewport)))
  assert.ok(pathBounds('M -400 10 Q 800 40 -400 70').some(box => overlaps(box, viewport)))
  assert.ok(pathBounds('M -600 -600 L -601 -400 L 80 40 L -600 550').some(box => overlaps(box, viewport)))
  assert.ok(pathBounds('M -600 10 C-590 20 -500 50 -600 10').every(box => !overlaps(box, viewport)))
  assert.ok(pathBounds('M -3.1e2 2e1 L 55 -4e-2').some(box => overlaps(box, viewport)))
})

test('viewport supports negative world coordinates and detail has a deadband', () => {
  assert.deepEqual(worldView({ x: 80, y: 30, zoom: .25 }, 500, 300), { x: -320, y: -120, width: 2000, height: 1200 })
  assert.equal(detailAt(.4, 'navigation'), 'navigation')
  assert.equal(detailAt(.4, 'overview'), 'overview')
  assert.equal(detailAt(.35, 'navigation'), 'overview')
  assert.equal(detailAt(.85, 'navigation'), 'editing')
  assert.equal(detailAt(.78, 'editing'), 'editing')
  assert.equal(detailAt(.74, 'editing'), 'navigation')
})

test('viewport index combines independent label/note bounds, oversized drawings and updates', () => {
  const grid = new VisibilityGrid()
  grid.set('edge', [...pathBounds('M -600 10 L -500 10'), { x: 25, y: 25, width: 40, height: 16 }])
  grid.set('note', [{ x: -400, y: 5, width: 10, height: 10 }, { x: 95, y: 40, width: 235, height: 180 }])
  grid.set('drawing', [{ x: -50000, y: -100, width: 100000, height: 120 }])
  assert.deepEqual(grid.query(viewport), new Set(['drawing', 'edge', 'note']))
  grid.set('edge', pathBounds('M -600 10 L -500 10'))
  grid.delete('note')
  assert.deepEqual(grid.query(viewport), new Set(['drawing']))
})

test('conservative edge label and marker bounds keep offscreen-endpoint attachments inside viewport culling', () => {
  const grid = new VisibilityGrid()
  // Long wrapping label sits larger than short fixed width
  const wrapped = estimateEdgeLabelSize('Verify signature & refresh token expiry window across regions', 'extra')
  assert.ok(wrapped.height > 28)
  assert.ok(wrapped.width <= 228)

  // Endpoint is at x = -8 (outside x >= 0 viewport), but 14px marker overhang crosses into viewport [0, 100]
  const path = 'M -120 50 L -8 50'
  const overhang = estimateMarkerOverhang({ width: 3, startMarker: 'none', endMarker: 'filled-arrow' })
  const ends = pathEndpoints(path)
  assert.ok(overhang.endPad >= 14)
  assert.ok(ends.end)
  grid.set('marker-edge', [
    padBox({ x: ends.end.x, y: ends.end.y, width: 0, height: 0 }, overhang.endPad),
  ])
  assert.deepEqual(grid.query(viewport), new Set(['marker-edge']))

  // Explicit multiline text, wide Unicode, and long endpoint extra labels produce conservative non-DOM bounds
  const multiline = estimateEdgeLabelSize('Line 1\nLine 2\nLine 3', 'primary')
  const singleLine = estimateEdgeLabelSize('Line 1', 'primary')
  assert.ok(multiline.height >= singleLine.height + 24)

  const wideUnicode = estimateEdgeLabelSize('認証トークン検証フロー', 'extra')
  const latinShort = estimateEdgeLabelSize('auth', 'extra')
  assert.ok(wideUnicode.width > latinShort.width * 2)

  const longExtra = estimateEdgeLabelSize('Authenticated Service Endpoint With Long Description', 'extra')
  assert.ok(longExtra.width <= 228 && longExtra.height >= 40)
})

test('trackpad pinch zoom delta is responsive and keeps the world point under cursor anchored', () => {
  // Small ctrlKey pixel deltas match trackpad pinch-to-zoom on Linux/Windows without macOS 10x factor
  const pinchIn = computeWheelZoomDelta(-8, 0, true)
  const regularWheel = computeWheelZoomDelta(-8, 0, false)
  assert.ok(pinchIn > regularWheel * 5)

  const before = { x: 120, y: -40, zoom: 1 }
  const anchor = { x: 420, y: 260 }
  const worldBefore = { x: (anchor.x - before.x) / before.zoom, y: (anchor.y - before.y) / before.zoom }
  const after = zoomViewportAtPoint(before, anchor, pinchIn, 0.2, 2.5)
  assert.ok(after.zoom > 1.07 && after.zoom < 1.12)
  const worldAfter = { x: (anchor.x - after.x) / after.zoom, y: (anchor.y - after.y) / after.zoom }
  assert.ok(Math.abs(worldAfter.x - worldBefore.x) < 1e-9)
  assert.ok(Math.abs(worldAfter.y - worldBefore.y) < 1e-9)

  // Large discrete Ctrl+Wheel deltas remain bounded and respect min/max zoom limits
  assert.equal(zoomViewportAtPoint({ x: 0, y: 0, zoom: 2.4 }, anchor, computeWheelZoomDelta(-120, 0, true), 0.2, 2.5).zoom, 2.5)
  assert.equal(zoomViewportAtPoint({ x: 0, y: 0, zoom: 0.25 }, anchor, computeWheelZoomDelta(120, 0, true), 0.2, 2.5).zoom, 0.2)
})
