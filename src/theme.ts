import { createContext, createElement, useContext, useSyncExternalStore } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
import { UI_THEME_TOKENS, type ResolvedTheme, type ThemePreference } from '@visual-workspace/document-engine/render/theme'

export type { ResolvedTheme, ThemePreference }

export const THEME_STORAGE_KEY = 'visual-workspace.theme'
export const DEFAULT_THEME_PREFERENCE: ThemePreference = 'light'

export function parseThemePreference(raw: string | null | undefined): ThemePreference {
  if (raw === 'light' || raw === 'dark' || raw === 'system') return raw
  return DEFAULT_THEME_PREFERENCE
}

export function resolveTheme(preference: ThemePreference, systemPrefersDark: boolean): ResolvedTheme {
  if (preference === 'system') return systemPrefersDark ? 'dark' : 'light'
  return preference
}

function readSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

function readStoredPreference(): ThemePreference {
  if (typeof window === 'undefined') return DEFAULT_THEME_PREFERENCE
  try {
    return parseThemePreference(window.localStorage.getItem(THEME_STORAGE_KEY))
  } catch {
    return DEFAULT_THEME_PREFERENCE
  }
}

export function applyThemeToDocument(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.dataset.theme = resolved
  root.style.colorScheme = resolved
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', UI_THEME_TOKENS[resolved].bgCanvas)
}

let currentPreference: ThemePreference = readStoredPreference()
let listenersInitialized = false
const listeners = new Set<() => void>()

function emitChange() {
  for (const listener of listeners) listener()
}

function ensureListeners() {
  if (listenersInitialized || typeof window === 'undefined') return
  listenersInitialized = true
  if (typeof window.matchMedia === 'function') {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    media.addEventListener?.('change', () => {
      if (currentPreference === 'system') {
        applyThemeToDocument(resolveTheme(currentPreference, media.matches))
        emitChange()
      }
    })
  }
  window.addEventListener('storage', event => {
    if (event.key !== THEME_STORAGE_KEY) return
    currentPreference = parseThemePreference(event.newValue)
    applyThemeToDocument(resolveTheme(currentPreference, readSystemPrefersDark()))
    emitChange()
  })
}

export function getThemePreference(): ThemePreference {
  return currentPreference
}

export function getResolvedTheme(): ResolvedTheme {
  return resolveTheme(currentPreference, readSystemPrefersDark())
}

export function setThemePreference(next: ThemePreference): void {
  currentPreference = next
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next)
    } catch {
      // Ignore storage quota / privacy mode errors; in-memory preference still applies.
    }
  }
  applyThemeToDocument(resolveTheme(next, readSystemPrefersDark()))
  emitChange()
}

function subscribe(listener: () => void): () => void {
  ensureListeners()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useTheme(): {
  preference: ThemePreference
  resolved: ResolvedTheme
  setPreference: (next: ThemePreference) => void
} {
  const preference = useSyncExternalStore(subscribe, getThemePreference, () => DEFAULT_THEME_PREFERENCE)
  const resolved = resolveTheme(preference, readSystemPrefersDark())
  return { preference, resolved, setPreference: setThemePreference }
}

export const ThemeContext = createContext<ResolvedTheme>('light')

export function useResolvedTheme(): ResolvedTheme {
  return useContext(ThemeContext)
}

const THEME_OPTIONS: ReadonlyArray<{
  value: ThemePreference
  label: string
  Icon: typeof Sun
}> = [
  { value: 'light', label: 'Light theme', Icon: Sun },
  { value: 'dark', label: 'Dark theme', Icon: Moon },
  { value: 'system', label: 'System theme', Icon: Monitor },
]

export function ThemeSwitch({ compact = false }: { compact?: boolean }) {
  const { preference, setPreference } = useTheme()
  return createElement(
    'div',
    {
      className: `theme-switch${compact ? ' is-compact' : ''}`,
      role: 'group',
      'aria-label': 'Theme mode',
    },
    THEME_OPTIONS.map(({ value, label, Icon }) =>
      createElement(
        'button',
        {
          key: value,
          type: 'button',
          className: preference === value ? 'chosen' : undefined,
          'aria-label': label,
          'aria-pressed': preference === value,
          title: label,
          onClick: () => setPreference(value),
        },
        createElement(Icon, { size: 13 }),
      ),
    ),
  )
}
