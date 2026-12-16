import { useEffect, useRef, useState, type ReactNode } from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'
import { hint, type Shortcut } from './shortcuts'
import type { CompositionLayoutMode } from './domain'
import type { CompositionLayoutScope } from './composition-layout'
import type { Direction, LayoutScope } from './layout'

export type MenuAction = { label: string; run: () => void; shortcut?: Shortcut; dividerBefore?: boolean }

export function CanvasMenu({ children, actions, capture }: {
  children: ReactNode; actions: MenuAction[]; capture: (target: Element, x: number, y: number) => void
}) {
  const surface = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const element = surface.current
    function open(event: MouseEvent) {
      if (!(event.target instanceof Element)) return
      // React Flow portals can stop synthetic bubbling. Forward from the DOM capture boundary.
      event.preventDefault()
      const rect = event.target.getBoundingClientRect()
      const x = event.clientX || rect.left + rect.width / 2
      const y = event.clientY || rect.top + rect.height / 2
      capture(event.target, x, y)
      trigger.current?.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2,
      }))
    }
    element?.addEventListener('contextmenu', open, true)
    return () => element?.removeEventListener('contextmenu', open, true)
  }, [capture])
  return <ContextMenu.Root>
    <div className="context-surface" ref={surface}>{children}</div>
    <ContextMenu.Trigger ref={trigger} aria-hidden hidden />
    <ContextMenu.Portal>
      <ContextMenu.Content className="context-menu" collisionPadding={8} aria-label="Canvas actions">
        {actions.map(({ label, run, shortcut, dividerBefore }) => (
          <div key={label}>
            {dividerBefore && <ContextMenu.Separator className="context-sep" />}
            <ContextMenu.Item className="context-item" onSelect={run}>
              {label}{shortcut && <kbd>{hint(shortcut)}</kbd>}
            </ContextMenu.Item>
          </div>
        ))}
      </ContextMenu.Content>
    </ContextMenu.Portal>
  </ContextMenu.Root>
}

export function Dialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog className="editor-dialog" ref={dialog} aria-label={title} onCancel={event => { event.preventDefault(); close() }}>
    <header><strong>{title}</strong><button aria-label="Close dialog" onClick={close}>×</button></header>
    {children}
  </dialog>
}

export type LayoutOptions = {
  mode: CompositionLayoutMode
  scope: LayoutScope | CompositionLayoutScope
  direction: Direction
  spacing: number
  levels: number
}

export function LayoutDialog({
  scope,
  selectionCount,
  oneNode,
  hasContainer = false,
  initialMode = 'hierarchy',
  run,
  close,
}: {
  scope: LayoutScope | CompositionLayoutScope
  selectionCount: number
  oneNode: boolean
  hasContainer?: boolean
  initialMode?: CompositionLayoutMode
  run: (options: LayoutOptions) => void
  close: () => void
}) {
  const [options, setOptions] = useState<LayoutOptions>({
    mode: initialMode,
    scope,
    direction: 'RIGHT',
    spacing: 45,
    levels: 125,
  })
  return <Dialog title="Auto layout" close={close}>
    <form onSubmit={event => { event.preventDefault(); run(options) }}>
      <label>Mode<select aria-label="Layout mode" value={options.mode} onChange={event => setOptions({ ...options, mode: event.target.value as CompositionLayoutMode })}>
        <option value="hierarchy">Mindmap hierarchy</option>
        <option value="layered">Directed flow (layered)</option>
        <option value="grid">Grid</option>
        <option value="linear-horizontal">Linear horizontal row</option>
        <option value="linear-vertical">Linear vertical column</option>
      </select></label>
      <label>Scope<select value={options.scope} onChange={event => setOptions({ ...options, scope: event.target.value as LayoutOptions['scope'] })}>
        <option value="all">Entire canvas</option>
        {hasContainer && <option value="container">Selected container</option>}
        {oneNode && <><option value="root">Selected root</option><option value="subtree">Selected subtree</option></>}
        {!!selectionCount && <option value="selection">Selected nodes</option>}
      </select></label>
      <label>Direction<select value={options.direction} onChange={event => setOptions({ ...options, direction: event.target.value as Direction })}>
        <option value="RIGHT">Left to right</option><option value="LEFT">Right to left</option>
        <option value="DOWN">Top to bottom</option><option value="UP">Bottom to top</option>
      </select></label>
      <div className="fields">
        <label>Node spacing<input required type="number" min="16" max="500" value={options.spacing}
          onChange={event => setOptions({ ...options, spacing: event.target.valueAsNumber || 0 })} /></label>
        <label>Level spacing<input required type="number" min="65" max="600" value={options.levels}
          onChange={event => setOptions({ ...options, levels: event.target.valueAsNumber || 0 })} /></label>
      </div>
      <button className="primary" type="submit">Apply layout</button>
    </form>
  </Dialog>
}
