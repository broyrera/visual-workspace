import { useEffect } from 'react'

const bindings = {
  v: 'select',
  h: 'pan',
  c: 'connect',
  p: 'draw',
  r: 'shape',
  t: 'text',
  s: 'sticky',
  a: 'line',
  g: 'container',
  n: 'create',
  l: 'layout',
  f: 'focus',
  m: 'notes',
  i: 'inspect',
  o: 'library',
  'mod+k': 'library',
  ContextMenu: 'menu',
  'Shift+F10': 'menu',
  Tab: 'child',
  Enter: 'sibling',
  F2: 'rename',
  Delete: 'delete',
  Backspace: 'delete',
  Escape: 'cancel',
  ' ': 'temporaryPan',
  'mod+z': 'undo',
  'mod+shift+z': 'redo',
  'mod+d': 'duplicate',
  'mod+c': 'copy',
  'mod+v': 'paste',
  'mod+a': 'selectAll',
} as const

export type Shortcut = typeof bindings[keyof typeof bindings]
export const hint = (action: Shortcut) => {
  const key = Object.entries(bindings).find(([, value]) => value === action)?.[0] ?? ''
  return key.length === 1 ? key.toUpperCase() : key.replace('mod+', 'Ctrl/⌘+').replace('shift+', 'Shift+')
}

export function useShortcuts(handle: (action: Shortcut) => boolean, release: () => void) {
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey) return
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="dialog"], [role="menu"]')) return
      if (event.target instanceof Element && event.target.closest('button, summary, a') &&
          [' ', 'Tab', 'Enter'].includes(event.key)) return
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
      const name = (event.metaKey || event.ctrlKey ? 'mod+' + (event.shiftKey ? 'shift+' : '') : event.shiftKey && key === 'F10' ? 'Shift+' : '') + key
      const action = bindings[name as keyof typeof bindings]
      if (action && (!event.repeat || action === 'temporaryPan') && handle(action)) event.preventDefault()
    }
    const keyup = (event: KeyboardEvent) => { if (event.code === 'Space') release() }
    window.addEventListener('keydown', keydown)
    window.addEventListener('keyup', keyup)
    window.addEventListener('blur', release)
    return () => {
      window.removeEventListener('keydown', keydown)
      window.removeEventListener('keyup', keyup)
      window.removeEventListener('blur', release)
    }
  }, [handle, release])
}
