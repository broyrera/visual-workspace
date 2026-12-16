import type { ReactElement } from 'react'
import { Panel } from '@xyflow/react'
import * as Tooltip from '@radix-ui/react-tooltip'
import { Crosshair, Hand, Link2, MousePointer2, Pencil, Plus, Workflow, StickyNote } from 'lucide-react'
import type { Tool } from './editor-state'
import { hint } from './shortcuts'

const tools = [
  { id: 'select', label: 'Select', icon: MousePointer2 },
  { id: 'pan', label: 'Pan', icon: Hand },
  { id: 'connect', label: 'Connect', icon: Link2 },
  { id: 'draw', label: 'Draw', icon: Pencil },
] as const

function Tip({ children, text }: { children: ReactElement; text: string }) {
  return <Tooltip.Root>
    <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
    <Tooltip.Portal><Tooltip.Content className="tool-tip" sideOffset={7}>{text}</Tooltip.Content></Tooltip.Portal>
  </Tooltip.Root>
}

export function Toolbar({ active, choose, create, layout, focus, notes }: {
  active: Tool; choose: (tool: Tool) => void; create: () => void; layout: () => void; focus?: () => void; notes?: () => void
}) {
  return <Panel position="bottom-center" className="toolbar">
    <Tooltip.Provider delayDuration={300}>
      {tools.map(({ id, label, icon: Icon }) => <Tip key={id} text={`${label} (${hint(id)})`}>
        <button className={active === id ? 'chosen' : ''} aria-pressed={active === id}
          onClick={() => choose(id)}><Icon size={17} />{label}</button>
      </Tip>)}
      <span className="divider" />
      <Tip text={`Add node (${hint('create')})`}><button onClick={create}><Plus size={17} />Node</button></Tip>
      <Tip text={`Auto layout (${hint('layout')})`}><button onClick={layout}><Workflow size={17} />Layout</button></Tip>
      <Tip text={`Focus (${hint('focus')})`}><button aria-label="Focus selected node" disabled={!focus}
        onClick={focus}><Crosshair size={17} /></button></Tip>
      <Tip text={`Notes (${hint('notes')})`}><button aria-label="Notes" disabled={!notes} onClick={notes}>
        <StickyNote size={17} />Notes
      </button></Tip>
    </Tooltip.Provider>
  </Panel>
}
