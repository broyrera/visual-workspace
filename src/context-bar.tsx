import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AlignHorizontalJustifyCenter,
  AlignLeft,
  AlignStartVertical,
  ArrowLeftRight,
  Copy,
  Crosshair,
  FolderOpen,
  GitBranchPlus,
  Group,
  Link2,
  Lock,
  Maximize2,
  MoreHorizontal,
  Palette,
  Route,
  Shapes,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  Trash2,
  Ungroup,
  Unlock,
  Workflow,
} from 'lucide-react'
import type {
  EndpointMarker,
  IconName,
  Link,
  ShapeKind,
  StrokePattern,
  Tone,
  Viewport,
  VisualEntity,
} from './domain'
import { ICON_NAMES, getConnectionPreset, getEntityCapabilities } from './domain'
import { connectorRoutingModes, type ConnectorRoutingMode, type EntityPatch } from './command-types'
import { routingLabels } from './routing-controls'
import { getEntityBounds } from './geometry'
import { ICONS } from './icons'
import type { Box } from './routing'

const TONES: Array<{ tone: Tone; label: string; color: string }> = [
  { tone: 'blue', label: 'Slate Blue', color: '#7da5d4' },
  { tone: 'purple', label: 'Muted Plum', color: '#b4a0ce' },
  { tone: 'green', label: 'Sage Green', color: '#86b5a0' },
  { tone: 'amber', label: 'Warm Ochre', color: '#d0b078' },
]

const QUICK_PALETTE = ['#1e2633', '#252a32', '#2d281f', '#1b2822', '#271f2d', '#2d1f22']
const QUICK_STROKES = ['#7da5d4', '#b4a0ce', '#86b5a0', '#d0b078', '#cd8c8c', '#9aa3b2']

const SHAPE_OPTIONS: Array<{ kind: ShapeKind; label: string }> = [
  { kind: 'rectangle', label: 'Rectangle' },
  { kind: 'rounded-rectangle', label: 'Rounded' },
  { kind: 'ellipse', label: 'Ellipse' },
  { kind: 'circle', label: 'Circle' },
  { kind: 'diamond', label: 'Diamond' },
  { kind: 'cylinder', label: 'Cylinder' },
]

const PATTERNS: Array<{ pattern: StrokePattern; label: string }> = [
  { pattern: 'solid', label: 'Solid' },
  { pattern: 'dashed', label: 'Dashed' },
  { pattern: 'dotted', label: 'Dotted' },
  { pattern: 'dash-dot', label: 'Dash-dot' },
]

const APPEARANCE_MARKERS: Array<{ id: string; label: string; startMarker: EndpointMarker; endMarker: EndpointMarker }> = [
  { id: 'none', label: 'No markers', startMarker: 'none', endMarker: 'none' },
  { id: 'forward', label: 'End filled arrow', startMarker: 'none', endMarker: 'filled-arrow' },
  { id: 'open', label: 'End open arrow', startMarker: 'none', endMarker: 'arrow' },
  { id: 'both', label: 'Both filled arrows', startMarker: 'filled-arrow', endMarker: 'filled-arrow' },
  { id: 'start-diamond', label: 'Start filled diamond', startMarker: 'filled-diamond', endMarker: 'none' },
]

const QUICK_SEMANTIC_PRESETS = ['directed-flow', 'bidirectional', 'composition'] as const

type PopoverKind = 'color' | 'shape' | 'icon' | 'pattern' | 'routing' | 'markers' | 'more' | null

function unionBoxes(boxes: Box[]): Box | undefined {
  if (!boxes.length) return undefined
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const b of boxes) {
    minX = Math.min(minX, b.x)
    minY = Math.min(minY, b.y)
    maxX = Math.max(maxX, b.x + b.width)
    maxY = Math.max(maxY, b.y + b.height)
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

function segmentHitsBox(a: { x: number; y: number }, b: { x: number; y: number }, box: Box): boolean {
  let t0 = 0
  let t1 = 1
  const dx = b.x - a.x
  const dy = b.y - a.y
  const checks: Array<[number, number]> = [
    [-dx, a.x - box.x],
    [dx, box.x + box.width - a.x],
    [-dy, a.y - box.y],
    [dy, box.y + box.height - a.y],
  ]
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false
    } else {
      const r = q / p
      if (p < 0) {
        if (r > t1) return false
        if (r > t0) t0 = r
      } else {
        if (r < t0) return false
        if (r < t1) t1 = r
      }
    }
  }
  return t0 <= t1
}

export function ContextBar({
  selectedEntities,
  activeLink,
  edgePoint,
  routeBounds,
  avoidRoutePoints,
  resolveEntityBox,
  viewport,
  canvasSize,
  sizes,
  inspectorOpen,
  hidden,
  onAddChild,
  onAddSibling,
  onUpdateNodeTone,
  onUpdateEntity,
  onUpdateLink,
  onRouting,
  onClearBends,
  onReverseLink,
  onStartConnect,
  onFocusEntity,
  onLayoutSubtree,
  onDuplicate,
  onDelete,
  onOpenNotes,
  onToggleInspector,
  onEditPath,
  onGroup,
  onUngroup,
  onEnterGroup,
  onAlign,
  onDistribute,
  onFitContainer,
  onLayoutContainer,
  onToggleLock,
}: {
  selectedEntities: VisualEntity[]
  activeLink?: Link
  routeBounds?: Box
  avoidRoutePoints?: ReadonlyArray<{ x: number; y: number }>
  edgePoint?: { x: number; y: number }
  resolveEntityBox?: (entityId: string) => Box | undefined
  viewport: Viewport
  canvasSize: { width: number; height: number }
  sizes: Map<string, { width: number; height: number }>
  inspectorOpen: boolean
  hidden: boolean
  onAddChild: (id: string) => void
  onAddSibling: (id: string) => void
  onUpdateNodeTone: (id: string, tone: Tone, color?: string | null) => void
  onUpdateEntity: (id: string, changes: EntityPatch) => void
  onUpdateLink: (id: string, patch: { style?: Partial<Link['style']>; semantics?: Partial<Link['semantics']> }) => void
  onRouting: (id: string, mode: ConnectorRoutingMode) => void
  onClearBends: (id: string) => void
  onReverseLink: (id: string, representationOnly?: boolean) => void
  onStartConnect: (id: string) => void
  onFocusEntity: (id: string) => void
  onLayoutSubtree: (id: string) => void
  onDuplicate: (ids: string[], subtree: boolean) => void
  onDelete: (ids: string[]) => void
  onOpenNotes: (kind: 'node' | 'edge', id: string) => void
  onToggleInspector: () => void
  onEditPath?: (id: string) => void
  onGroup?: (ids: string[]) => void
  onUngroup?: (id: string) => void
  onEnterGroup?: (id: string) => void
  onAlign?: (ids: string[], alignment: 'left' | 'top') => void
  onDistribute?: (ids: string[], axis: 'horizontal' | 'vertical') => void
  onFitContainer?: (id: string) => void
  onLayoutContainer?: (id: string) => void
  onToggleLock?: (ids: string[], locked: boolean) => void
}) {
  const [popover, setPopover] = useState<PopoverKind>(null)
  const [barDims, setBarDims] = useState({ width: 240, height: 38 })
  const [popDims, setPopDims] = useState({ width: 176, height: 180 })
  const barRef = useRef<HTMLDivElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)

  const selectionKey = activeLink
    ? `edge:${activeLink.id}`
    : selectedEntities.map(e => e.id).join(',')

  useEffect(() => {
    setPopover(null)
  }, [selectionKey, hidden])

  useLayoutEffect(() => {
    if (hidden || (!activeLink && !selectedEntities.length)) return
    const barEl = barRef.current
    if (barEl) {
      const rect = barEl.getBoundingClientRect()
      const nextW = Math.max(120, Math.ceil(rect.width))
      const nextH = Math.max(32, Math.ceil(rect.height))
      setBarDims(prev =>
        Math.abs(prev.width - nextW) >= 1 || Math.abs(prev.height - nextH) >= 1
          ? { width: nextW, height: nextH }
          : prev,
      )
    }
    const popEl = popoverRef.current
    if (popover && popEl) {
      const pRect = popEl.getBoundingClientRect()
      const nextPW = Math.max(120, Math.ceil(pRect.width))
      const nextPH = Math.max(60, Math.ceil(pRect.height))
      setPopDims(prev =>
        Math.abs(prev.width - nextPW) >= 1 || Math.abs(prev.height - nextPH) >= 1
          ? { width: nextPW, height: nextPH }
          : prev,
      )
    }
  }, [
    hidden,
    selectionKey,
    popover,
    inspectorOpen,
    canvasSize.width,
    canvasSize.height,
    activeLink,
    selectedEntities.length,
  ])

  useEffect(() => {
    if (!popover) return
    const onPointerDown = (event: PointerEvent) => {
      if (barRef.current && event.target instanceof Node && !barRef.current.contains(event.target)) {
        setPopover(null)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setPopover(null)
      }
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [popover])

  if (hidden || canvasSize.width < 120 || canvasSize.height < 120) return null
  if (!activeLink && !selectedEntities.length) return null

  const worldTarget: Box | undefined = routeBounds ?? ((activeLink || selectedEntities.length === 1 && selectedEntities[0].kind === 'line') && edgePoint
    ? { x: edgePoint.x - 42, y: edgePoint.y - 16, width: 84, height: 32 }
    : unionBoxes(selectedEntities.map(e => getEntityBounds(e, sizes.get(e.id), resolveEntityBox))))
  if (!worldTarget) return null

  const sx = worldTarget.x * viewport.zoom + viewport.x
  const sy = worldTarget.y * viewport.zoom + viewport.y
  const sw = worldTarget.width * viewport.zoom
  const sh = worldTarget.height * viewport.zoom

  const leftMin = 74
  const rightMargin = inspectorOpen ? 306 : 16
  const safeMaxRight = Math.max(leftMin + barDims.width, canvasSize.width - rightMargin)
  const minCenter = leftMin + barDims.width / 2
  const maxCenter = Math.max(minCenter, safeMaxRight - barDims.width / 2)
  let centerX = Math.max(minCenter, Math.min(maxCenter, sx + sw / 2))

  // Place above selection with grip clearance; flip below or beside if constrained or overlapping connector segments.
  const minTop = 12
  const bottomSafe = canvasSize.height - 62
  const maxTop = Math.max(minTop, bottomSafe - barDims.height)
  let top = sy - barDims.height - 16
  if (top < minTop) {
    top = sy + sh + 16
  }
  if (routeBounds) {
    const screenRoute = (avoidRoutePoints ?? []).map(p => ({
      x: p.x * viewport.zoom + viewport.x,
      y: p.y * viewport.zoom + viewport.y,
    }))
    const pad = 14
    const overlapCost = (cx: number, t: number) => {
      const padded: Box = {
        x: cx - barDims.width / 2 - pad,
        y: t - pad,
        width: barDims.width + pad * 2,
        height: barDims.height + pad * 2,
      }
      if (!screenRoute.length) {
        const ix = Math.max(0, Math.min(padded.x + padded.width, sx + sw) - Math.max(padded.x, sx))
        const iy = Math.max(0, Math.min(padded.y + padded.height, sy + sh) - Math.max(padded.y, sy))
        return ix * iy > 0 ? 10 : 0
      }
      let hits = 0
      for (let i = 0; i < screenRoute.length; i++) {
        const p = screenRoute[i]
        if (p.x >= padded.x && p.x <= padded.x + padded.width && p.y >= padded.y && p.y <= padded.y + padded.height) {
          hits += 2
        }
        if (i > 0 && segmentHitsBox(screenRoute[i - 1], p, padded)) {
          hits += 3
        }
      }
      return hits
    }

    const midY = sy + sh / 2 - barDims.height / 2
    const candidates: Array<{ cx: number; t: number }> = [
      { cx: sx + sw / 2, t: sy - barDims.height - 18 },
      { cx: sx + sw / 2, t: sy + sh + 18 },
      { cx: sx + sw + barDims.width / 2 + 22, t: midY },
      { cx: sx - barDims.width / 2 - 22, t: midY },
      { cx: sx + sw + barDims.width / 2 + 22, t: minTop },
      { cx: sx - barDims.width / 2 - 22, t: minTop },
      { cx: sx + sw + barDims.width / 2 + 22, t: maxTop },
      { cx: sx - barDims.width / 2 - 22, t: maxTop },
      { cx: minCenter, t: minTop },
      { cx: maxCenter, t: minTop },
    ]

    let bestCx = centerX
    let bestTop = Math.max(minTop, Math.min(maxTop, top))
    let bestScore = Infinity
    for (const cand of candidates) {
      const clampedCx = Math.max(minCenter, Math.min(maxCenter, cand.cx))
      const clampedTop = Math.max(minTop, Math.min(maxTop, cand.t))
      const offTarget = (Math.abs(clampedCx - cand.cx) > 2 || Math.abs(clampedTop - cand.t) > 2) ? 0.5 : 0
      const cost = overlapCost(clampedCx, clampedTop) + offTarget
      if (cost < bestScore) {
        bestScore = cost
        bestCx = clampedCx
        bestTop = clampedTop
        if (cost === 0) break
      }
    }
    centerX = bestCx
    top = bestTop
  } else {
    top = Math.max(minTop, Math.min(maxTop, top))
  }

  const spaceBelow = bottomSafe - (top + barDims.height + 6)
  const spaceAbove = top - 6 - minTop
  const popUp = spaceBelow < popDims.height && spaceAbove > spaceBelow
  const popMaxLeft = Math.max(leftMin, safeMaxRight - popDims.width)
  const idealPopLeft = centerX - popDims.width / 2
  const clampedPopLeft = Math.max(leftMin, Math.min(popMaxLeft, idealPopLeft))
  const popShiftX = Math.round(clampedPopLeft - idealPopLeft)
  const popoverStyle = {
    transform: `translateX(calc(-50% + ${popShiftX}px))`,
    maxHeight: `${Math.max(120, Math.floor(popUp ? spaceAbove : spaceBelow))}px`,
  }
  const popoverClass = `ctx-popover ${popUp ? 'pop-up' : ''}`

  const toggle = (kind: Exclude<PopoverKind, null>) => setPopover(curr => (curr === kind ? null : kind))

  const single = selectedEntities.length === 1 ? selectedEntities[0] : undefined
  const multi = selectedEntities.length > 1
  const caps = single ? getEntityCapabilities(single.kind) : undefined

  return (
    <div
      ref={barRef}
      className="context-bar nodrag nopan nowheel"
      role="toolbar"
      aria-label="Selection actions"
      style={{ left: `${centerX}px`, top: `${top}px` }}
      onPointerDown={event => event.stopPropagation()}
    >
      {activeLink && (
        <>
          <button
            type="button"
            className="ctx-action"
            aria-label="Reverse relationship"
            title="Reverse relationship"
            onClick={() => { setPopover(null); onReverseLink(activeLink.id, false) }}
          >
            <ArrowLeftRight size={14} />
          </button>
          <button
            type="button"
            className={`ctx-action ${popover === 'routing' ? 'chosen' : ''}`}
            aria-label="Line routing"
            title="Line routing"
            aria-expanded={popover === 'routing'}
            onClick={() => toggle('routing')}
          >
            <Route size={14} /><span>{routingLabels[activeLink.style.routing]}</span>
          </button>
          <button
            type="button"
            className={`ctx-action ${popover === 'pattern' ? 'chosen' : ''}`}
            aria-label="Quick stroke pattern"
            title="Stroke pattern"
            aria-expanded={popover === 'pattern'}
            onClick={() => toggle('pattern')}
          >
            <span>{activeLink.style.pattern === 'solid' ? 'Solid' : activeLink.style.pattern}</span>
          </button>
          <button
            type="button"
            className={`ctx-action ${popover === 'markers' ? 'chosen' : ''}`}
            aria-label="Endpoint markers"
            title="Endpoint markers"
            aria-expanded={popover === 'markers'}
            onClick={() => toggle('markers')}
          >
            <span>Markers</span>
          </button>
          <button
            type="button"
            className="ctx-action"
            aria-label="Notes"
            title="Notes"
            onClick={() => { setPopover(null); onOpenNotes('edge', activeLink.id) }}
          >
            <StickyNote size={14} />
          </button>
          <button
            type="button"
            className={`ctx-action ${inspectorOpen ? 'chosen' : ''}`}
            aria-label="Inspect properties"
            title="Inspector (I)"
            onClick={() => { setPopover(null); onToggleInspector() }}
          >
            <SlidersHorizontal size={14} />
          </button>
          <button
            type="button"
            className={`ctx-action ${popover === 'more' ? 'chosen' : ''}`}
            aria-label="More actions"
            title="More actions"
            aria-expanded={popover === 'more'}
            onClick={() => toggle('more')}
          >
            <MoreHorizontal size={14} />
          </button>

          {popover === 'routing' && (
            <div ref={popoverRef} className={popoverClass} style={popoverStyle} role="menu" aria-label="Line routing options">
              {connectorRoutingModes.map(mode => (
                <button
                  key={mode}
                  type="button"
                  role="menuitem"
                  className={activeLink.style.routing === mode ? 'chosen' : ''}
                  onClick={() => {
                    onRouting(activeLink.id, mode)
                    setPopover(null)
                  }}
                >
                  {routingLabels[mode]}
                </button>
              ))}
              <button type="button" role="menuitem" onClick={() => { onRouting(activeLink.id, 'orthogonal'); setPopover(null) }}>Reset to automatic</button>
              <button type="button" role="menuitem" onClick={() => { onRouting(activeLink.id, 'straight'); setPopover(null) }}>Reset to straight</button>
              <button type="button" role="menuitem" onClick={() => { onClearBends(activeLink.id); setPopover(null) }}>Remove all manual bends</button>
            </div>
          )}

          {popover === 'pattern' && (
            <div ref={popoverRef} className={popoverClass} style={popoverStyle} role="menu" aria-label="Stroke pattern options">
              {PATTERNS.map(p => (
                <button
                  key={p.pattern}
                  type="button"
                  role="menuitem"
                  className={activeLink.style.pattern === p.pattern ? 'chosen' : ''}
                  onClick={() => {
                    onUpdateLink(activeLink.id, { style: { pattern: p.pattern } })
                    setPopover(null)
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}

          {popover === 'markers' && (
            <div ref={popoverRef} className={popoverClass} style={popoverStyle} role="menu" aria-label="Quick marker options">
              <div className="ctx-section-label">Markers (visual only)</div>
              {APPEARANCE_MARKERS.map(m => (
                <button
                  key={m.id}
                  type="button"
                  role="menuitem"
                  className={activeLink.style.startMarker === m.startMarker && activeLink.style.endMarker === m.endMarker ? 'chosen' : ''}
                  onClick={() => {
                    onUpdateLink(activeLink.id, {
                      style: { startMarker: m.startMarker, endMarker: m.endMarker },
                    })
                    setPopover(null)
                  }}
                >
                  {m.label}
                </button>
              ))}
              <div className="context-sep" role="separator" />
              <div className="ctx-section-label">Apply semantic preset</div>
              {QUICK_SEMANTIC_PRESETS.map(id => {
                const preset = getConnectionPreset(id)
                if (!preset) return null
                const isSelected =
                  activeLink.semantics.type === preset.semantics.type &&
                  activeLink.semantics.direction === preset.semantics.direction &&
                  activeLink.style.startMarker === preset.style.startMarker &&
                  activeLink.style.endMarker === preset.style.endMarker
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="menuitem"
                    className={isSelected ? 'chosen' : ''}
                    onClick={() => {
                      onUpdateLink(activeLink.id, {
                        semantics: { ...preset.semantics },
                        style: { ...preset.style },
                      })
                      setPopover(null)
                    }}
                  >
                    {preset.name}
                  </button>
                )
              })}
            </div>
          )}

          {popover === 'more' && (
            <div ref={popoverRef} className={popoverClass} style={popoverStyle} role="menu" aria-label="Connection actions">
              {onEditPath && (
                <button type="button" role="menuitem" onClick={() => { onEditPath(activeLink.id); setPopover(null) }}>
                  <Route size={13} /> Edit path
                </button>
              )}
              <button type="button" role="menuitem" onClick={() => { onReverseLink(activeLink.id, true); setPopover(null) }}>
                <ArrowLeftRight size={13} /> Swap endpoints only
              </button>
              <button type="button" role="menuitem" className="danger" onClick={() => { onDelete([activeLink.id]); setPopover(null) }}>
                <Trash2 size={13} /> Delete
              </button>
            </div>
          )}
        </>
      )}

      {!activeLink && single && single.kind === 'mindmap' && (
        <>
          <button
            type="button"
            className="ctx-action"
            aria-label="Add child"
            title="Add child (Tab)"
            onClick={() => { setPopover(null); onAddChild(single.id) }}
          >
            <GitBranchPlus size={14} /><span>Child</span>
          </button>
          <button
            type="button"
            className="ctx-action"
            aria-label="Add sibling"
            title="Add sibling (Enter)"
            onClick={() => { setPopover(null); onAddSibling(single.id) }}
          >
            <span>Sibling</span>
          </button>
          <button
            type="button"
            className={`ctx-action ${popover === 'color' ? 'chosen' : ''}`}
            aria-label="Tone and color"
            title="Tone and color"
            aria-expanded={popover === 'color'}
            onClick={() => toggle('color')}
          >
            <Palette size={14} />
          </button>
          <button
            type="button"
            className="ctx-action"
            aria-label="Notes"
            title="Notes (M)"
            onClick={() => { setPopover(null); onOpenNotes('node', single.id) }}
          >
            <StickyNote size={14} />
          </button>
          <button
            type="button"
            className={`ctx-action ${popover === 'more' ? 'chosen' : ''}`}
            aria-label="More actions"
            title="More actions"
            aria-expanded={popover === 'more'}
            onClick={() => toggle('more')}
          >
            <MoreHorizontal size={14} />
          </button>

          {popover === 'color' && (
            <div ref={popoverRef} className={popoverClass} style={popoverStyle} role="menu" aria-label="Node tones">
              {TONES.map(t => (
                <button
                  key={t.tone}
                  type="button"
                  role="menuitem"
                  className={single.tone === t.tone && !single.color ? 'chosen' : ''}
                  onClick={() => { onUpdateNodeTone(single.id, t.tone, null); setPopover(null) }}
                >
                  <span className="swatch-dot" style={{ background: t.color }} /> {t.label}
                </button>
              ))}
            </div>
          )}

          {popover === 'more' && (
            <div ref={popoverRef} className={popoverClass} style={popoverStyle} role="menu" aria-label="Node actions">
              {(single.body || single.notes) && (
                <button type="button" role="menuitem" onClick={() => {
                  const cur = single.presentation ?? 'standard'
                  const next = cur === 'compact' ? 'standard' : cur === 'standard' ? 'expanded' : 'compact'
                  onUpdateEntity(single.id, { kind: 'mindmap', presentation: next })
                  setPopover(null)
                }}>
                  <SlidersHorizontal size={13} /> View: {single.presentation ?? 'standard'}
                </button>
              )}
              <button type="button" role="menuitem" onClick={() => { onStartConnect(single.id); setPopover(null) }}>
                <Link2 size={13} /> Connect
              </button>
              <button type="button" role="menuitem" onClick={() => { onFocusEntity(single.id); setPopover(null) }}>
                <Crosshair size={13} /> Focus neighbors
              </button>
              <button type="button" role="menuitem" onClick={() => { onLayoutSubtree(single.id); setPopover(null) }}>
                <Workflow size={13} /> Layout subtree
              </button>
              <button type="button" role="menuitem" onClick={() => { onDuplicate([single.id], true); setPopover(null) }}>
                <Copy size={13} /> Duplicate subtree
              </button>
              <button type="button" role="menuitem" className="danger" onClick={() => { onDelete([single.id]); setPopover(null) }}>
                <Trash2 size={13} /> Delete
              </button>
            </div>
          )}
        </>
      )}

      {!activeLink && single && single.kind !== 'mindmap' && (
        <>
          {single.kind === 'shape' && (
            <button
              type="button"
              className={`ctx-action ${popover === 'shape' ? 'chosen' : ''}`}
              aria-label="Change shape kind"
              title="Change shape kind"
              aria-expanded={popover === 'shape'}
              onClick={() => toggle('shape')}
            >
              <Shapes size={14} />
            </button>
          )}
          {single.kind === 'icon' && (
            <button
              type="button"
              className={`ctx-action ${popover === 'icon' ? 'chosen' : ''}`}
              aria-label="Change icon"
              title="Change icon"
              aria-expanded={popover === 'icon'}
              onClick={() => toggle('icon')}
            >
              <Sparkles size={14} />
            </button>
          )}
          {caps?.styleEditable && (
            <button
              type="button"
              className={`ctx-action ${popover === 'color' ? 'chosen' : ''}`}
              aria-label="Quick style"
              title="Quick style"
              aria-expanded={popover === 'color'}
              onClick={() => toggle('color')}
            >
              <Palette size={14} />
            </button>
          )}
          {caps?.connectable && (
            <button
              type="button"
              className="ctx-action"
              aria-label="Connect from selection"
              title="Connect from selection"
              onClick={() => { setPopover(null); onStartConnect(single.id) }}
            >
              <Link2 size={14} />
            </button>
          )}
          {single.kind === 'line' && (
            <>
              <button
                type="button"
                className={`ctx-action ${popover === 'routing' ? 'chosen' : ''}`}
                aria-label="Line routing"
                title="Line routing"
                aria-expanded={popover === 'routing'}
                onClick={() => toggle('routing')}
              >
                <Route size={14} /><span>{routingLabels[single.style.routing]}</span>
              </button>
              <button
                type="button"
                className={`ctx-action ${popover === 'pattern' ? 'chosen' : ''}`}
                aria-label="Line style"
                title="Line style"
                aria-expanded={popover === 'pattern'}
                onClick={() => toggle('pattern')}
              >
                <span>{single.style.pattern}</span>
              </button>
            </>
          )}
          {single.kind === 'group' && onEnterGroup && (
            <button
              type="button"
              className="ctx-action"
              aria-label="Enter group"
              title="Enter group"
              onClick={() => { setPopover(null); onEnterGroup(single.id) }}
            >
              <FolderOpen size={14} /><span>Enter</span>
            </button>
          )}
          {single.kind === 'group' && onUngroup && (
            <button
              type="button"
              className="ctx-action"
              aria-label="Ungroup"
              title="Ungroup"
              onClick={() => { setPopover(null); onUngroup(single.id) }}
            >
              <Ungroup size={14} /><span>Ungroup</span>
            </button>
          )}
          {single.kind === 'container' && onLayoutContainer && (
            <button
              type="button"
              className="ctx-action"
              aria-label="Auto layout container"
              title="Auto layout container"
              onClick={() => { setPopover(null); onLayoutContainer(single.id) }}
            >
              <Workflow size={14} />
            </button>
          )}
          {single.kind === 'container' && onFitContainer && (
            <button
              type="button"
              className="ctx-action"
              aria-label="Fit container to children"
              title="Fit to children"
              onClick={() => { setPopover(null); onFitContainer(single.id) }}
            >
              <Maximize2 size={14} />
            </button>
          )}
          {single.kind !== 'freehand' && (
            <button
              type="button"
              className={`ctx-action ${inspectorOpen ? 'chosen' : ''}`}
              aria-label="Inspect properties"
              title="Inspector (I)"
              onClick={() => { setPopover(null); onToggleInspector() }}
            >
              <SlidersHorizontal size={14} />
            </button>
          )}
          {single.kind === 'freehand' && (
            <button
              type="button"
              className="ctx-action"
              aria-label="Duplicate"
              title="Duplicate"
              onClick={() => onDuplicate([single.id], false)}
            >
              <Copy size={14} />
            </button>
          )}
          <button
            type="button"
            className={`ctx-action ${popover === 'more' ? 'chosen' : ''}`}
            aria-label="More actions"
            title="More actions"
            aria-expanded={popover === 'more'}
            onClick={() => toggle('more')}
          >
            <MoreHorizontal size={14} />
          </button>

          {popover === 'shape' && single.kind === 'shape' && (
            <div ref={popoverRef} className={popoverClass} style={popoverStyle} role="menu" aria-label="Shape options">
              {SHAPE_OPTIONS.map(opt => (
                <button
                  key={opt.kind}
                  type="button"
                  role="menuitem"
                  className={single.shape === opt.kind ? 'chosen' : ''}
                  onClick={() => {
                    onUpdateEntity(single.id, { kind: 'shape', shape: opt.kind })
                    setPopover(null)
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {popover === 'icon' && single.kind === 'icon' && (
            <div ref={popoverRef} className={`${popoverClass} ctx-icon-grid`} style={popoverStyle} role="menu" aria-label="Quick icon options">
              {ICON_NAMES.slice(0, 12).map((name: IconName) => {
                const IconComp = ICONS[name]
                return (
                  <button
                    key={name}
                    type="button"
                    role="menuitem"
                    aria-label={name}
                    className={single.icon === name ? 'chosen' : ''}
                    onClick={() => {
                      onUpdateEntity(single.id, { kind: 'icon', icon: name })
                      setPopover(null)
                    }}
                  >
                    <IconComp size={15} />
                  </button>
                )
              })}
            </div>
          )}

          {popover === 'color' && (
            <div ref={popoverRef} className={`${popoverClass} ctx-swatches`} style={popoverStyle} role="menu" aria-label="Quick color options">
              {(single.kind === 'shape' || single.kind === 'container' || single.kind === 'sticky') && (
                <div className="swatch-row">
                  {QUICK_PALETTE.map(hex => (
                    <button
                      key={`fill-${hex}`}
                      type="button"
                      className="swatch-btn"
                      aria-label={`Fill ${hex}`}
                      style={{ background: hex }}
                      onClick={() => {
                        if (single.kind === 'sticky') {
                          onUpdateEntity(single.id, { kind: 'sticky', style: { backgroundColor: hex } })
                        } else if (single.kind === 'shape') {
                          onUpdateEntity(single.id, { kind: 'shape', style: { fill: hex } })
                        } else if (single.kind === 'container') {
                          onUpdateEntity(single.id, { kind: 'container', style: { fill: hex } })
                        }
                        setPopover(null)
                      }}
                    />
                  ))}
                </div>
              )}
              <div className="swatch-row">
                {QUICK_STROKES.map(hex => (
                  <button
                    key={`accent-${hex}`}
                    type="button"
                    className="swatch-btn"
                    aria-label={`Accent ${hex}`}
                    style={{ background: hex }}
                    onClick={() => {
                      if (single.kind === 'shape') {
                        onUpdateEntity(single.id, { kind: 'shape', style: { borderColor: hex } })
                      } else if (single.kind === 'container') {
                        onUpdateEntity(single.id, { kind: 'container', style: { borderColor: hex } })
                      } else if (single.kind === 'text') {
                        onUpdateEntity(single.id, { kind: 'text', style: { textColor: hex } })
                      } else if (single.kind === 'sticky') {
                        onUpdateEntity(single.id, { kind: 'sticky', style: { textColor: hex } })
                      } else if (single.kind === 'icon') {
                        onUpdateEntity(single.id, { kind: 'icon', color: hex })
                      } else if (single.kind === 'line') {
                        onUpdateEntity(single.id, { kind: 'line', style: { color: hex } })
                      }
                      setPopover(null)
                    }}
                  />
                ))}
              </div>
            </div>
          )}

          {popover === 'routing' && single.kind === 'line' && (
            <div ref={popoverRef} className={popoverClass} style={popoverStyle} role="menu" aria-label="Line routing options">
              {connectorRoutingModes.map(mode => (
                <button
                  key={mode}
                  type="button"
                  role="menuitem"
                  className={single.style.routing === mode ? 'chosen' : ''}
                  onClick={() => {
                    onRouting(single.id, mode)
                    setPopover(null)
                  }}
                >
                  {routingLabels[mode]}
                </button>
              ))}
              <button type="button" role="menuitem" onClick={() => { onRouting(single.id, 'orthogonal'); setPopover(null) }}>Reset to automatic</button>
              <button type="button" role="menuitem" onClick={() => { onRouting(single.id, 'straight'); setPopover(null) }}>Reset to straight</button>
              <button type="button" role="menuitem" onClick={() => { onClearBends(single.id); setPopover(null) }}>Remove all manual bends</button>
            </div>
          )}

          {popover === 'pattern' && single.kind === 'line' && (
            <div ref={popoverRef} className={popoverClass} style={popoverStyle} role="menu" aria-label="Line pattern options">
              {PATTERNS.map(p => (
                <button
                  key={p.pattern}
                  type="button"
                  role="menuitem"
                  className={single.style.pattern === p.pattern ? 'chosen' : ''}
                  onClick={() => {
                    onUpdateEntity(single.id, { kind: 'line', style: { pattern: p.pattern } })
                    setPopover(null)
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}

          {popover === 'more' && (
            <div ref={popoverRef} className={popoverClass} style={popoverStyle} role="menu" aria-label="Selection secondary actions">
              {(single.kind === 'shape' || single.kind === 'sticky' || single.kind === 'container') && (single.body || single.notes) && (
                <button type="button" role="menuitem" onClick={() => {
                  const cur = single.presentation ?? 'standard'
                  const next = cur === 'compact' ? 'standard' : cur === 'standard' ? 'expanded' : 'compact'
                  onUpdateEntity(single.id, { kind: single.kind, presentation: next })
                  setPopover(null)
                }}>
                  <SlidersHorizontal size={13} /> View: {single.presentation ?? 'standard'}
                </button>
              )}
              {(single.kind === 'shape' || single.kind === 'sticky' || single.kind === 'icon' || single.kind === 'container' || single.kind === 'group' || single.kind === 'line') && (
                <button type="button" role="menuitem" onClick={() => { onOpenNotes('node', single.id); setPopover(null) }}>
                  <StickyNote size={13} /> Notes
                </button>
              )}
              {onToggleLock && (
                <button type="button" role="menuitem" onClick={() => { onToggleLock([single.id], !single.locked); setPopover(null) }}>
                  {single.locked ? <Unlock size={13} /> : <Lock size={13} />} {single.locked ? 'Unlock' : 'Lock'}
                </button>
              )}
              {caps?.connectable && (
                <button type="button" role="menuitem" onClick={() => { onFocusEntity(single.id); setPopover(null) }}>
                  <Crosshair size={13} /> Focus neighbors
                </button>
              )}
              {single.kind === 'group' && onEnterGroup && (
            <button
              type="button"
              className="ctx-action"
              aria-label="Enter group"
              title="Enter group"
              onClick={() => { setPopover(null); onEnterGroup(single.id) }}
            >
              <FolderOpen size={14} /><span>Enter</span>
            </button>
          )}
          {single.kind === 'group' && onUngroup && (
            <button
              type="button"
              className="ctx-action"
              aria-label="Ungroup"
              title="Ungroup"
              onClick={() => { setPopover(null); onUngroup(single.id) }}
            >
              <Ungroup size={14} /><span>Ungroup</span>
            </button>
          )}
          {single.kind === 'container' && onLayoutContainer && (
            <button
              type="button"
              className="ctx-action"
              aria-label="Auto layout container"
              title="Auto layout container"
              onClick={() => { setPopover(null); onLayoutContainer(single.id) }}
            >
              <Workflow size={14} />
            </button>
          )}
          {single.kind === 'container' && onFitContainer && (
            <button
              type="button"
              className="ctx-action"
              aria-label="Fit container to children"
              title="Fit to children"
              onClick={() => { setPopover(null); onFitContainer(single.id) }}
            >
              <Maximize2 size={14} />
            </button>
          )}
          {single.kind !== 'freehand' && (
                <button type="button" role="menuitem" onClick={() => { onDuplicate([single.id], false); setPopover(null) }}>
                  <Copy size={13} /> Duplicate
                </button>
              )}
              <button type="button" role="menuitem" className="danger" onClick={() => { onDelete([single.id]); setPopover(null) }}>
                <Trash2 size={13} /> Delete
              </button>
            </div>
          )}
        </>
      )}

      {!activeLink && multi && (
        <>
          <span className="ctx-count">{selectedEntities.length}</span>
          <span className="divider" />
          {onGroup && (
            <button
              type="button"
              className="ctx-action"
              aria-label="Group selection"
              title="Group selection"
              onClick={() => onGroup(selectedEntities.map(e => e.id))}
            >
              <Group size={14} /><span>Group</span>
            </button>
          )}
          {onAlign && (
            <>
              <button
                type="button"
                className="ctx-action"
                aria-label="Align left"
                title="Align left"
                onClick={() => onAlign(selectedEntities.map(e => e.id), 'left')}
              >
                <AlignLeft size={14} />
              </button>
              <button
                type="button"
                className="ctx-action"
                aria-label="Align top"
                title="Align top"
                onClick={() => onAlign(selectedEntities.map(e => e.id), 'top')}
              >
                <AlignStartVertical size={14} />
              </button>
            </>
          )}
          {selectedEntities.length >= 3 && onDistribute && (
            <button
              type="button"
              className="ctx-action"
              aria-label="Distribute horizontally"
              title="Distribute horizontally"
              onClick={() => onDistribute(selectedEntities.map(e => e.id), 'horizontal')}
            >
              <AlignHorizontalJustifyCenter size={14} />
            </button>
          )}
          <button
            type="button"
            className="ctx-action"
            aria-label="Duplicate selection"
            title="Duplicate (Ctrl/⌘+D)"
            onClick={() => onDuplicate(selectedEntities.map(e => e.id), true)}
          >
            <Copy size={14} />
          </button>
          <button
            type="button"
            className="ctx-action danger"
            aria-label="Delete selection"
            title="Delete"
            onClick={() => onDelete(selectedEntities.map(e => e.id))}
          >
            <Trash2 size={14} />
          </button>
        </>
      )}
    </div>
  )
}
