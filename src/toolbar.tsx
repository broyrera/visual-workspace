import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Panel } from '@xyflow/react'
import * as Tooltip from '@radix-ui/react-tooltip'
import {
  Boxes,
  ChevronRight,
  Code2,
  FileText,
  Frame,
  GitFork,
  Hand,
  Layers,
  Link2,
  Minus,
  MousePointer2,
  Pencil,
  Shapes,
  Sparkles,
  StickyNote,
  Table2,
  Type,
  Workflow,
  X,
} from 'lucide-react'
import type { ShapeKind } from './domain'
import type { Tool } from './editor-state'
import { hint } from './shortcuts'
import { semanticDefinitions, semanticTypes, type CustomTemplate, type SemanticType } from './semantic/registry'

type PaletteItem = {
  id: string
  label: string
  tool: Tool
  shape?: ShapeKind
  shortcut?: string
  category: 'shapes' | 'structure'
}

const PALETTE_ITEMS: readonly PaletteItem[] = [
  { id: 'shape:rectangle', label: 'Rectangle', tool: 'shape', shape: 'rectangle', category: 'shapes' },
  { id: 'shape:rounded-rectangle', label: 'Rounded', tool: 'shape', shape: 'rounded-rectangle', category: 'shapes' },
  { id: 'shape:ellipse', label: 'Ellipse', tool: 'shape', shape: 'ellipse', category: 'shapes' },
  { id: 'shape:diamond', label: 'Diamond', tool: 'shape', shape: 'diamond', category: 'shapes' },
  { id: 'shape:cylinder', label: 'Cylinder', tool: 'shape', shape: 'cylinder', category: 'shapes' },
  { id: 'tool:text', label: 'Text', tool: 'text', shortcut: hint('text'), category: 'structure' },
  { id: 'tool:sticky', label: 'Sticky', tool: 'sticky', shortcut: hint('sticky'), category: 'structure' },
  { id: 'tool:container', label: 'Frame', tool: 'container', shortcut: hint('container'), category: 'structure' },
  { id: 'tool:icon', label: 'Icon', tool: 'icon', category: 'structure' },
]

function ShapePreviewSvg({ item }: { item: PaletteItem }) {
  if (item.shape === 'rectangle') {
    return (
      <svg viewBox="0 0 48 34" className="palette-svg" aria-hidden="true">
        <rect x="6" y="5" width="36" height="24" rx="2" fill="#1e2531" stroke="#7da5d4" strokeWidth="1.7" />
      </svg>
    )
  }
  if (item.shape === 'rounded-rectangle') {
    return (
      <svg viewBox="0 0 48 34" className="palette-svg" aria-hidden="true">
        <rect x="6" y="5" width="36" height="24" rx="8" fill="#1e2531" stroke="#7da5d4" strokeWidth="1.7" />
      </svg>
    )
  }
  if (item.shape === 'ellipse') {
    return (
      <svg viewBox="0 0 48 34" className="palette-svg" aria-hidden="true">
        <ellipse cx="24" cy="17" rx="18" ry="12" fill="#1e2531" stroke="#7da5d4" strokeWidth="1.7" />
      </svg>
    )
  }
  if (item.shape === 'diamond') {
    return (
      <svg viewBox="0 0 48 34" className="palette-svg" aria-hidden="true">
        <polygon points="24,4 42,17 24,30 6,17" fill="#1e2531" stroke="#7da5d4" strokeWidth="1.7" strokeLinejoin="round" />
      </svg>
    )
  }
  if (item.shape === 'cylinder') {
    return (
      <svg viewBox="0 0 48 34" className="palette-svg" aria-hidden="true">
        <path d="M 10 9 V 25 A 14 4 0 0 0 38 25 V 9 Z" fill="#1e2531" stroke="#7da5d4" strokeWidth="1.7" />
        <ellipse cx="24" cy="9" rx="14" ry="4" fill="#253042" stroke="#7da5d4" strokeWidth="1.7" />
      </svg>
    )
  }
  if (item.tool === 'text') {
    return (
      <svg viewBox="0 0 48 34" className="palette-svg" aria-hidden="true">
        <text x="24" y="23" textAnchor="middle" fontSize="18" fontWeight="600" fill="#adb5c4">Aa</text>
      </svg>
    )
  }
  if (item.tool === 'sticky') {
    return (
      <svg viewBox="0 0 48 34" className="palette-svg" aria-hidden="true">
        <path d="M 11 5 H 37 V 23 L 31 29 H 11 Z" fill="#2d281f" stroke="#d0b078" strokeWidth="1.6" strokeLinejoin="round" />
        <path d="M 31 29 V 23 H 37" fill="none" stroke="#d0b078" strokeWidth="1.4" />
      </svg>
    )
  }
  if (item.tool === 'container') {
    return (
      <svg viewBox="0 0 48 34" className="palette-svg" aria-hidden="true">
        <rect x="7" y="5" width="34" height="24" rx="4" fill="#171b23" stroke="#7da5d4" strokeWidth="1.6" strokeDasharray="4 3" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 48 34" className="palette-svg" aria-hidden="true">
      <circle cx="24" cy="17" r="10" fill="#1e2531" stroke="#86b5a0" strokeWidth="1.6" />
      <path d="M 24 11 L 25.8 15 L 30 15.5 L 26.8 18.4 L 27.6 22.5 L 24 20.5 L 20.4 22.5 L 21.2 18.4 L 18 15.5 L 22.2 15 Z" fill="#86b5a0" />
    </svg>
  )
}

function Tip({ children, text }: { children: ReactElement; text: string }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="tool-tip" side="right" sideOffset={8}>{text}</Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

export type LibraryDragPayload =
  | { kind: 'primitive'; tool: Tool; shape?: ShapeKind }
  | { kind: 'mindmap' }
  | { kind: 'semantic'; semanticType: SemanticType; template?: CustomTemplate }

export const LIBRARY_DRAG_MIME = 'application/x-visual-workspace-item'

function SemanticIcon({ type }: { type: SemanticType }) {
  switch (type) {
    case 'erd-table': return <Table2 size={16} />
    case 'document': return <FileText size={16} />
    case 'code': return <Code2 size={16} />
    case 'custom': return <Sparkles size={16} />
    default: return <Layers size={16} />
  }
}

type LibraryCategory = 'All' | 'Shapes' | 'Product' | 'Documentation' | 'Database' | 'Custom'
const LIBRARY_CATEGORIES: readonly LibraryCategory[] = ['All', 'Shapes', 'Product', 'Documentation', 'Database', 'Custom']

export function Toolbar({
  active,
  shapeKind,
  libraryOpen,
  onToggleLibrary,
  choose,
  chooseShape,
  create,
  layout,
  createSemantic,
  customTemplates,
}: {
  active: Tool
  shapeKind: ShapeKind
  libraryOpen: boolean
  onToggleLibrary: (open?: boolean) => void
  choose: (tool: Tool) => void
  chooseShape: (shape: ShapeKind) => void
  create: () => void
  layout: () => void
  createSemantic: (type: SemanticType, template?: CustomTemplate) => void
  customTemplates: CustomTemplate[]
}) {
  const [query, setQuery] = useState('')
  const [libraryQuery, setLibraryQuery] = useState('')
  const [libraryCategory, setLibraryCategory] = useState<LibraryCategory>('All')
  const [paletteOpen, setPaletteOpen] = useState(false)
  const paletteRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!paletteOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (paletteRef.current && event.target instanceof Node && !paletteRef.current.contains(event.target)) {
        setPaletteOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setPaletteOpen(false)
      }
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [paletteOpen])

  useEffect(() => {
    if (active === 'connect' || active === 'draw' || active === 'pan' || active === 'line') {
      setPaletteOpen(false)
    }
  }, [active])

  const shapeLabel = PALETTE_ITEMS.find(i => i.shape === shapeKind)?.label ?? 'Rectangle'
  const selectPaletteItem = (item: PaletteItem) => {
    if (item.shape) chooseShape(item.shape)
    choose(item.tool)
    setPaletteOpen(false)
    setQuery('')
  }

  const startDrag = (event: React.DragEvent, payload: LibraryDragPayload) => {
    event.dataTransfer.setData(LIBRARY_DRAG_MIME, JSON.stringify(payload))
    event.dataTransfer.effectAllowed = 'copy'
  }
  const normalizedLibQuery = libraryQuery.trim().toLowerCase()

  return (
    <Panel position="top-left" className="creation-rail" aria-label="Creation tools">
      <Tooltip.Provider delayDuration={250}>
        <Tip text={`Select (${hint('select')})`}>
          <button
            type="button"
            aria-label="Select"
            className={active === 'select' ? 'chosen' : ''}
            aria-pressed={active === 'select'}
            onClick={() => { setPaletteOpen(false); choose('select') }}
          >
            <MousePointer2 size={16} />
          </button>
        </Tip>
        <Tip text={`Pan (${hint('pan')})`}>
          <button
            type="button"
            aria-label="Pan"
            className={active === 'pan' ? 'chosen' : ''}
            aria-pressed={active === 'pan'}
            onClick={() => { setPaletteOpen(false); choose('pan') }}
          >
            <Hand size={16} />
          </button>
        </Tip>

        <span className="rail-divider" />

        <div className="shape-palette-anchor" ref={paletteRef}>
          <Tip text={`Shape: ${shapeLabel} (${hint('shape')})`}>
            <button
              type="button"
              className={active === 'shape' || active === 'icon' ? 'chosen' : ''}
              aria-pressed={active === 'shape'}
              aria-label={`Shape tool (${shapeLabel})`}
              onClick={() => { setPaletteOpen(false); choose('shape') }}
            >
              <Shapes size={16} />
            </button>
          </Tip>
          <button
            type="button"
            className={`rail-sub-trigger ${paletteOpen ? 'chosen' : ''}`}
            aria-label="Choose shape kind"
            title="Visual primitives palette"
            aria-expanded={paletteOpen}
            aria-haspopup="menu"
            onClick={() => setPaletteOpen(open => !open)}
          >
            <ChevronRight size={10} />
          </button>

          {paletteOpen && (
            <div className="visual-palette" role="menu" aria-label="Shape palette">
              <input className="semantic-palette-search" aria-label="Search objects" placeholder="Search objects"
                value={query} onChange={event => setQuery(event.target.value)} />
              {['shapes', 'structure'].map(category => {
                const items = PALETTE_ITEMS.filter(item => item.category === category && item.label.toLowerCase().includes(query.trim().toLowerCase()))
                const showMindmap = category === 'structure' && 'mind map'.includes(query.trim().toLowerCase())
                if (!items.length && !showMindmap) return null
                return <div className="palette-section" key={category}>
                  <div className="palette-heading">{category === 'shapes' ? 'Basic shapes' : 'Annotation & structure'}</div>
                  <div className="palette-grid">
                    {items.map(item => {
                      const selected = active === item.tool && (!item.shape || item.shape === shapeKind)
                      return <button key={item.id} type="button" role="menuitem" aria-current={selected ? 'true' : undefined}
                        className={`palette-card ${selected ? 'selected' : ''}`} onClick={() => selectPaletteItem(item)}>
                        <ShapePreviewSvg item={item} />
                        <span>{item.label}</span>
                      </button>
                    })}
                    {showMindmap && <button type="button" role="menuitem" className="palette-card"
                      onClick={() => { setPaletteOpen(false); setQuery(''); create() }}>
                      <span>Mind map</span>
                    </button>}
                  </div>
                </div>
              })}
              {['Product', 'Documentation', 'Database', 'Custom'].map(category => {
                const matches = semanticTypes.filter(type => {
                  const definition = semanticDefinitions[type]
                  return definition.category === category && definition.name.toLowerCase().includes(query.trim().toLowerCase())
                })
                const templates = category === 'Custom'
                  ? customTemplates.filter(template => template.name.toLowerCase().includes(query.trim().toLowerCase()))
                  : []
                if (!matches.length && !templates.length) return null
                return <div className="palette-section" key={category}>
                  <div className="palette-heading">{category}</div>
                  <div className="semantic-palette-grid">
                    {matches.map(type => <button key={type} type="button" role="menuitem" className="palette-card"
                      onClick={() => { createSemantic(type); setPaletteOpen(false); setQuery('') }}>
                      {type === 'custom' ? 'New template' : semanticDefinitions[type].name}
                    </button>)}
                    {templates.map(template => <button key={JSON.stringify(template)} type="button" role="menuitem" className="palette-card"
                      onClick={() => { createSemantic('custom', template); setPaletteOpen(false); setQuery('') }}>
                      {template.name} · v{template.version}
                    </button>)}
                  </div>
                </div>
              })}
            </div>
          )}
        </div>

        <Tip text={`Text (${hint('text')})`}>
          <button
            type="button"
            aria-label="Text"
            className={active === 'text' ? 'chosen' : ''}
            aria-pressed={active === 'text'}
            onClick={() => { setPaletteOpen(false); choose('text') }}
          >
            <Type size={16} />
          </button>
        </Tip>
        <Tip text={`Sticky note (${hint('sticky')})`}>
          <button
            type="button"
            aria-label="Sticky"
            className={active === 'sticky' ? 'chosen' : ''}
            aria-pressed={active === 'sticky'}
            onClick={() => { setPaletteOpen(false); choose('sticky') }}
          >
            <StickyNote size={16} />
          </button>
        </Tip>
        <Tip text={`Frame / container (${hint('container')})`}>
          <button
            type="button"
            aria-label="Frame"
            className={active === 'container' ? 'chosen' : ''}
            aria-pressed={active === 'container'}
            onClick={() => { setPaletteOpen(false); choose('container') }}
          >
            <Frame size={16} />
          </button>
        </Tip>
        <Tip text={`Mindmap node (${hint('create')})`}>
          <button
            type="button"
            aria-label="Node"
            onClick={() => { setPaletteOpen(false); create() }}
          >
            <GitFork size={16} />
          </button>
        </Tip>

        <span className="rail-divider" />

        <Tip text={`Connect (${hint('connect')})`}>
          <button
            type="button"
            aria-label="Connect"
            className={active === 'connect' ? 'chosen' : ''}
            aria-pressed={active === 'connect'}
            onClick={() => { setPaletteOpen(false); choose('connect') }}
          >
            <Link2 size={16} />
          </button>
        </Tip>
        <Tip text={`Line / Arrow (${hint('line')})`}>
          <button
            type="button"
            aria-label="Line"
            className={active === 'line' ? 'chosen' : ''}
            aria-pressed={active === 'line'}
            onClick={() => { setPaletteOpen(false); choose('line') }}
          >
            <Minus size={16} />
          </button>
        </Tip>
        <Tip text={`Freehand draw (${hint('draw')})`}>
          <button
            type="button"
            aria-label="Draw"
            className={active === 'draw' ? 'chosen' : ''}
            aria-pressed={active === 'draw'}
            onClick={() => { setPaletteOpen(false); choose('draw') }}
          >
            <Pencil size={16} />
          </button>
        </Tip>

        <span className="rail-divider" />

        <Tip text={`Auto layout (${hint('layout')})`}>
          <button
            type="button"
            aria-label="Layout"
            onClick={() => { setPaletteOpen(false); layout() }}
          >
            <Workflow size={16} />
          </button>
        </Tip>
        <Tip text={`Object library (${hint('library')})`}>
          <button
            type="button"
            aria-label="Object library"
            className={libraryOpen ? 'chosen' : ''}
            aria-pressed={libraryOpen}
            onClick={() => { setPaletteOpen(false); onToggleLibrary() }}
          >
            <Boxes size={16} />
          </button>
        </Tip>
      </Tooltip.Provider>

      {libraryOpen && (
        <div className="object-library" role="region" aria-label="Object library">
          <div className="library-header">
            <span>Objects</span>
            <button type="button" className="icon" aria-label="Close object library" onClick={() => onToggleLibrary(false)}>
              <X size={14} />
            </button>
          </div>
          <input
            className="semantic-palette-search"
            aria-label="Filter library"
            placeholder="Search shapes, ERD, docs…"
            value={libraryQuery}
            onChange={event => setLibraryQuery(event.target.value)}
          />
          <div className="library-tabs" role="tablist" aria-label="Object categories">
            {LIBRARY_CATEGORIES.map(category => (
              <button
                key={category}
                type="button"
                role="tab"
                aria-selected={libraryCategory === category}
                className={libraryCategory === category ? 'active' : ''}
                onClick={() => setLibraryCategory(category)}
              >
                {category === 'Documentation' ? 'Docs' : category}
              </button>
            ))}
          </div>
          <div className="library-scroll">
            {(libraryCategory === 'All' || libraryCategory === 'Shapes') && ['shapes', 'structure'].map(category => {
              const items = PALETTE_ITEMS.filter(item =>
                item.category === category && item.label.toLowerCase().includes(normalizedLibQuery))
              const showMindmap = category === 'structure' && 'mind map'.includes(normalizedLibQuery)
              if (!items.length && !showMindmap) return null
              return (
                <div className="palette-section" key={category}>
                  <div className="palette-heading">{category === 'shapes' ? 'Basic shapes' : 'Annotation & structure'}</div>
                  <div className="palette-grid">
                    {items.map(item => {
                      const selected = active === item.tool && (!item.shape || item.shape === shapeKind)
                      return (
                        <button
                          key={item.id}
                          type="button"
                          draggable
                          onDragStart={event => startDrag(event, { kind: 'primitive', tool: item.tool, shape: item.shape })}
                          className={`palette-card ${selected ? 'selected' : ''}`}
                          onClick={() => selectPaletteItem(item)}
                        >
                          <ShapePreviewSvg item={item} />
                          <span>{item.label}</span>
                        </button>
                      )
                    })}
                    {showMindmap && (
                      <button
                        type="button"
                        draggable
                        onDragStart={event => startDrag(event, { kind: 'mindmap' })}
                        className="palette-card"
                        onClick={() => create()}
                      >
                        <GitFork size={16} />
                        <span>Mind map</span>
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
            {(['Product', 'Documentation', 'Database', 'Custom'] as const).map(category => {
              if (libraryCategory !== 'All' && libraryCategory !== category) return null
              const matches = semanticTypes.filter(type => {
                const definition = semanticDefinitions[type]
                return definition.category === category && definition.name.toLowerCase().includes(normalizedLibQuery)
              })
              const templates = category === 'Custom'
                ? customTemplates.filter(template => template.name.toLowerCase().includes(normalizedLibQuery))
                : []
              if (!matches.length && !templates.length) return null
              return (
                <div className="palette-section" key={category}>
                  <div className="palette-heading">{category}</div>
                  <div className="library-semantic-grid">
                    {matches.map(type => (
                      <button
                        key={type}
                        type="button"
                        draggable
                        onDragStart={event => startDrag(event, { kind: 'semantic', semanticType: type })}
                        className="library-semantic-card"
                        onClick={() => createSemantic(type)}
                      >
                        <SemanticIcon type={type} />
                        <span>{type === 'custom' ? 'New template' : semanticDefinitions[type].name}</span>
                      </button>
                    ))}
                    {templates.map(template => (
                      <button
                        key={JSON.stringify(template)}
                        type="button"
                        draggable
                        onDragStart={event => startDrag(event, { kind: 'semantic', semanticType: 'custom', template })}
                        className="library-semantic-card"
                        onClick={() => createSemantic('custom', template)}
                      >
                        <SemanticIcon type="custom" />
                        <span>{template.name} · v{template.version}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
          <div className="library-hint">Drag onto canvas or click to place</div>
        </div>
      )}
    </Panel>
  )
}
