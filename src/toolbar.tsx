import { useState, type ReactElement } from 'react'
import { Panel } from '@xyflow/react'
import * as Tooltip from '@radix-ui/react-tooltip'
import {
  ChevronDown,
  Circle,
  Crosshair,
  Cylinder,
  Diamond,
  Frame,
  Hand,
  Link2,
  Minus,
  MousePointer2,
  Pencil,
  Plus,
  Sparkles,
  Square,
  StickyNote,
  Type,
  Workflow,
} from 'lucide-react'
import type { ShapeKind } from './domain'
import type { Tool } from './editor-state'
import { hint } from './shortcuts'

const tools = [
  { id: 'select', label: 'Select', icon: MousePointer2 },
  { id: 'pan', label: 'Pan', icon: Hand },
  { id: 'connect', label: 'Connect', icon: Link2 },
  { id: 'draw', label: 'Draw', icon: Pencil },
] as const

const shapeOptions: ReadonlyArray<{ kind: ShapeKind; label: string; icon: typeof Square }> = [
  { kind: 'rectangle', label: 'Rectangle', icon: Square },
  { kind: 'rounded-rectangle', label: 'Rounded', icon: Square },
  { kind: 'ellipse', label: 'Ellipse', icon: Circle },
  { kind: 'diamond', label: 'Diamond', icon: Diamond },
  { kind: 'cylinder', label: 'Cylinder', icon: Cylinder },
]

function Tip({ children, text }: { children: ReactElement; text: string }) {
  return <Tooltip.Root>
    <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
    <Tooltip.Portal><Tooltip.Content className="tool-tip" sideOffset={7}>{text}</Tooltip.Content></Tooltip.Portal>
  </Tooltip.Root>
}

export function Toolbar({
  active,
  shapeKind,
  choose,
  chooseShape,
  create,
  layout,
  focus,
  notes,
}: {
  active: Tool
  shapeKind: ShapeKind
  choose: (tool: Tool) => void
  chooseShape: (shape: ShapeKind) => void
  create: () => void
  layout: () => void
  focus?: () => void
  notes?: () => void
}) {
  const [shapeMenuOpen, setShapeMenuOpen] = useState(false)
  const currentShape = shapeOptions.find(s => s.kind === shapeKind) ?? shapeOptions[0]
  const CurrentShapeIcon = currentShape.icon

  return <Panel position="bottom-center" className="toolbar">
    <Tooltip.Provider delayDuration={300}>
      {tools.map(({ id, label, icon: Icon }) => <Tip key={id} text={`${label} (${hint(id)})`}>
        <button className={active === id ? 'chosen' : ''} aria-pressed={active === id}
          onClick={() => { setShapeMenuOpen(false); choose(id) }}><Icon size={16} />{label}</button>
      </Tip>)}
      <span className="divider" />
      <div className="shape-picker-group">
        <Tip text={`Shape: ${currentShape.label} (${hint('shape')})`}>
          <button
            className={active === 'shape' ? 'chosen' : ''}
            aria-pressed={active === 'shape'}
            aria-label={`Shape tool (${currentShape.label})`}
            onClick={() => choose('shape')}
          >
            <CurrentShapeIcon size={16} />Shape
          </button>
        </Tip>
        <Tip text="Choose shape kind">
          <button
            type="button"
            className="shape-menu-trigger"
            aria-label="Choose shape kind"
            aria-expanded={shapeMenuOpen}
            onClick={() => setShapeMenuOpen(open => !open)}
          >
            <ChevronDown size={13} />
          </button>
        </Tip>
        {shapeMenuOpen && (
          <div className="shape-popover" role="menu" aria-label="Shape palette">
            {shapeOptions.map(({ kind, label, icon: Icon }) => (
              <button
                key={kind}
                type="button"
                role="menuitem"
                className={shapeKind === kind ? 'chosen' : ''}
                onClick={() => {
                  chooseShape(kind)
                  choose('shape')
                  setShapeMenuOpen(false)
                }}
              >
                <Icon size={14} />{label}
              </button>
            ))}
          </div>
        )}
      </div>
      <Tip text={`Text (${hint('text')})`}>
        <button className={active === 'text' ? 'chosen' : ''} aria-pressed={active === 'text'}
          onClick={() => { setShapeMenuOpen(false); choose('text') }}><Type size={16} />Text</button>
      </Tip>
      <Tip text={`Sticky note (${hint('sticky')})`}>
        <button className={active === 'sticky' ? 'chosen' : ''} aria-pressed={active === 'sticky'}
          onClick={() => { setShapeMenuOpen(false); choose('sticky') }}><StickyNote size={16} />Sticky</button>
      </Tip>
      <Tip text={`Line / Arrow (${hint('line')})`}>
        <button className={active === 'line' ? 'chosen' : ''} aria-pressed={active === 'line'}
          onClick={() => { setShapeMenuOpen(false); choose('line') }}><Minus size={16} />Line</button>
      </Tip>
      <Tip text="Icon primitive">
        <button className={active === 'icon' ? 'chosen' : ''} aria-pressed={active === 'icon'}
          onClick={() => { setShapeMenuOpen(false); choose('icon') }}><Sparkles size={16} />Icon</button>
      </Tip>
      <Tip text="Visual container">
        <button className={active === 'container' ? 'chosen' : ''} aria-pressed={active === 'container'}
          onClick={() => { setShapeMenuOpen(false); choose('container') }}><Frame size={16} />Frame</button>
      </Tip>
      <span className="divider" />
      <Tip text={`Add node (${hint('create')})`}><button onClick={create}><Plus size={16} />Node</button></Tip>
      <Tip text={`Auto layout (${hint('layout')})`}><button onClick={layout}><Workflow size={16} />Layout</button></Tip>
      <Tip text={`Focus (${hint('focus')})`}><button aria-label="Focus selected node" disabled={!focus}
        onClick={focus}><Crosshair size={16} /></button></Tip>
      <Tip text={`Notes (${hint('notes')})`}><button aria-label="Notes" disabled={!notes} onClick={notes}>
        <StickyNote size={16} />Notes
      </button></Tip>
    </Tooltip.Provider>
  </Panel>
}
