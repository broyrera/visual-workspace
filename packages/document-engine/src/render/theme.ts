import type { Tone } from '../domain/domain.ts'

export type ResolvedTheme = 'light' | 'dark'
export type ThemePreference = ResolvedTheme | 'system'

export interface ToneStyleTokens {
  label: string
  surface: string
  border: string
  accent: string
}

export const TONE_STYLE_TOKENS: Record<ResolvedTheme, Record<Tone, ToneStyleTokens>> = {
  light: {
    blue: { label: 'Slate Blue', surface: '#c8daf5', border: '#3565a8', accent: '#1f4e8c' },
    purple: { label: 'Muted Plum', surface: '#ddd0f4', border: '#6e50a1', accent: '#523780' },
    green: { label: 'Sage Green', surface: '#c3e3d3', border: '#2b7556', accent: '#1b593f' },
    amber: { label: 'Warm Ochre', surface: '#f2dc9f', border: '#9e6918', accent: '#7a4f0c' },
  },
  dark: {
    blue: { label: 'Slate Blue', surface: '#222a36', border: '#4b668a', accent: '#7da5d4' },
    purple: { label: 'Muted Plum', surface: '#292335', border: '#6d5b8c', accent: '#b4a0ce' },
    green: { label: 'Sage Green', surface: '#1e2c26', border: '#4b7864', accent: '#86b5a0' },
    amber: { label: 'Warm Ochre', surface: '#2d261a', border: '#7f6740', accent: '#d0b078' },
  },
}

export interface UiThemeTokens {
  bgCanvas: string
  gridDot: string
  surfaceHeader: string
  surfacePanel: string
  surfaceElevated: string
  surfaceHover: string
  surfaceInput: string
  backdrop: string
  borderSubtle: string
  borderStrong: string
  divider: string
  textPrimary: string
  textSecondary: string
  textMuted: string
  accent: string
  accentSurface: string
  accentBorder: string
  accentText: string
  relationAccent: string
  success: string
  successSurface: string
  successBorder: string
  successText: string
  warning: string
  warningSurface: string
  warningBorder: string
  warningText: string
  danger: string
  dangerSurface: string
  dangerBorder: string
  dangerText: string
  info: string
  minimapContainerFill: string
  minimapContainerStroke: string
  minimapNodeFill: string
  minimapInk: string
  minimapViewportFill: string
  minimapViewportStroke: string
  shadowPanel: string
  shadowPopover: string
}

export const UI_THEME_TOKENS: Record<ResolvedTheme, UiThemeTokens> = {
  light: {
    bgCanvas: '#dbe2eb',
    gridDot: '#a3afc2',
    surfaceHeader: '#eef2f7',
    surfacePanel: '#eef2f7',
    surfaceElevated: '#e3e8f0',
    surfaceHover: '#d6dde8',
    surfaceInput: '#e6ebf2',
    backdrop: 'rgba(15, 23, 42, 0.38)',
    borderSubtle: '#bcc6d6',
    borderStrong: '#8594ab',
    divider: '#c5cedc',
    textPrimary: '#111827',
    textSecondary: '#334054',
    textMuted: '#536075',
    accent: '#2b5fa3',
    accentSurface: '#cddff7',
    accentBorder: '#5783bf',
    accentText: '#143766',
    relationAccent: '#5d418f',
    success: '#246b4e',
    successSurface: '#cde7da',
    successBorder: '#569c7f',
    successText: '#164532',
    warning: '#8c5a0f',
    warningSurface: '#f2e1b6',
    warningBorder: '#b88b3d',
    warningText: '#573605',
    danger: '#9e3333',
    dangerSurface: '#f5d6d6',
    dangerBorder: '#c47676',
    dangerText: '#6b1b1b',
    info: '#195d68',
    minimapContainerFill: 'rgba(83, 96, 117, 0.18)',
    minimapContainerStroke: '#66758c',
    minimapNodeFill: '#4b586e',
    minimapInk: '#5d418f',
    minimapViewportFill: 'rgba(43, 95, 163, 0.1)',
    minimapViewportStroke: '#2b5fa3',
    shadowPanel: '0 2px 10px rgba(15, 23, 42, 0.1), 0 1px 2px rgba(15, 23, 42, 0.06)',
    shadowPopover: '0 8px 22px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.08)',
  },
  dark: {
    bgCanvas: '#0f1217',
    gridDot: '#262c37',
    surfaceHeader: '#141820',
    surfacePanel: '#171b23',
    surfaceElevated: '#1e2430',
    surfaceHover: '#252c3a',
    surfaceInput: '#101319',
    backdrop: 'rgba(9, 11, 13, 0.72)',
    borderSubtle: '#272d38',
    borderStrong: '#374050',
    divider: '#2b323f',
    textPrimary: '#e6e8ec',
    textSecondary: '#adb5c4',
    textMuted: '#768092',
    accent: '#7da5d4',
    accentSurface: '#253449',
    accentBorder: '#4d6b91',
    accentText: '#d3e5fa',
    relationAccent: '#b4a0ce',
    success: '#86b5a0',
    successSurface: '#1b3126',
    successBorder: '#4e8070',
    successText: '#8fd2ae',
    warning: '#d0b078',
    warningSurface: '#1f1b14',
    warningBorder: '#7c6745',
    warningText: '#e2c58d',
    danger: '#cd8c8c',
    dangerSurface: '#28191b',
    dangerBorder: '#845a5a',
    dangerText: '#edacac',
    info: '#8ab8be',
    minimapContainerFill: 'rgba(60, 68, 82, 0.25)',
    minimapContainerStroke: '#5b6370',
    minimapNodeFill: '#8993a3',
    minimapInk: '#b4a0ce',
    minimapViewportFill: 'rgba(141, 180, 227, 0.12)',
    minimapViewportStroke: '#9cb9df',
    shadowPanel: '0 8px 24px rgba(0, 0, 0, 0.42)',
    shadowPopover: '0 12px 32px rgba(0, 0, 0, 0.55)',
  },
}

export interface CanvasThemePalette {
  background: string
  dotGrid: string
  cardFill: string
  cardStroke: string
  shapeFill: string
  shapeStroke: string
  shapeText: string
  text: string
  stickyFill: string
  stickyStroke: string
  stickyText: string
  containerFill: string
  containerStroke: string
  containerTitle: string
  containerBody: string
  semanticFill: string
  semanticStroke: string
  semanticText: string
  semanticMuted: string
  semanticDivider: string
  legendFill: string
  legendStroke: string
  legendDivider: string
  legendText: string
  legendMuted: string
  iconFill: string
  iconStroke: string
  iconText: string
  iconColor: string
  freehand: string
  groupStroke: string
  hierarchyStroke: string
  lineStroke: string
  relationStroke: string
  edgeLabelBg: string
  edgeLabelBorder: string
  edgeLabelText: string
  markerHollowFill: string
  portFill: string
  portStroke: string
  accent: string
  pkBadge: string
  fkBadge: string
  mutedBadge: string
}

export const CANVAS_THEME_PALETTES: Record<ResolvedTheme, CanvasThemePalette> = {
  light: {
    background: '#dbe2eb',
    dotGrid: '#a3afc2',
    cardFill: '#c8daf5',
    cardStroke: '#3565a8',
    shapeFill: '#dfe7f4',
    shapeStroke: '#2b5fa3',
    shapeText: '#111827',
    text: '#111827',
    stickyFill: '#f3dda0',
    stickyStroke: '#a8741e',
    stickyText: '#2d210a',
    containerFill: '#cad3e0',
    containerStroke: '#63738a',
    containerTitle: '#1e293b',
    containerBody: '#334054',
    semanticFill: '#eef2f7',
    semanticStroke: '#7d8ca3',
    semanticText: '#111827',
    semanticMuted: '#3b475c',
    semanticDivider: '#c5cedc',
    legendFill: '#eef2f7',
    legendStroke: '#7d8ca3',
    legendDivider: '#c5cedc',
    legendText: '#111827',
    legendMuted: '#3b475c',
    iconFill: '#dfe7f4',
    iconStroke: '#6f82a0',
    iconText: '#111827',
    iconColor: '#2b5fa3',
    freehand: '#195d68',
    groupStroke: '#246b4e',
    hierarchyStroke: '#59677d',
    lineStroke: '#195d68',
    relationStroke: '#5d418f',
    edgeLabelBg: '#eef2f7',
    edgeLabelBorder: '#7d8ca3',
    edgeLabelText: '#111827',
    markerHollowFill: '#dbe2eb',
    portFill: '#cde7da',
    portStroke: '#246b4e',
    accent: '#2b5fa3',
    pkBadge: '#1b4a8a',
    fkBadge: '#8c5a0f',
    mutedBadge: '#4c596e',
  },
  dark: {
    background: '#101216',
    dotGrid: '#232833',
    cardFill: '#252a32',
    cardStroke: '#7da5d4',
    shapeFill: '#252a32',
    shapeStroke: '#7da5d4',
    shapeText: '#e4e4e7',
    text: '#e4e4e7',
    stickyFill: '#2d281f',
    stickyStroke: '#594f3a',
    stickyText: '#ede4d2',
    containerFill: '#161a20',
    containerStroke: '#414650',
    containerTitle: '#a1a1aa',
    containerBody: '#9ca3b2',
    semanticFill: '#1c212b',
    semanticStroke: '#536278',
    semanticText: '#e4e4e7',
    semanticMuted: '#a8b3c3',
    semanticDivider: '#2b3444',
    legendFill: '#14171f',
    legendStroke: '#3b4554',
    legendDivider: '#262e3d',
    legendText: '#e2e8f0',
    legendMuted: '#94a3b8',
    iconFill: '#1e2430',
    iconStroke: '#414650',
    iconText: '#e4e4e7',
    iconColor: '#7da5d4',
    freehand: '#8ab8be',
    groupStroke: '#4e8070',
    hierarchyStroke: '#535b68',
    lineStroke: '#8ab8be',
    relationStroke: '#b4a0ce',
    edgeLabelBg: '#1c2027',
    edgeLabelBorder: '#414650',
    edgeLabelText: '#e4e4e7',
    markerHollowFill: '#101216',
    portFill: '#243f39',
    portStroke: '#b0d8c8',
    accent: '#7da5d4',
    pkBadge: '#93c5fd',
    fkBadge: '#fbbf24',
    mutedBadge: '#94a3b8',
  },
}

const DARK_TO_LIGHT_PAIRS: ReadonlyArray<readonly [string, string]> = [
  // Neutral surfaces & borders (primary canonical dark defaults listed first per light target)
  ['#101216', '#dbe2eb'],
  ['#13161e', '#cdd5e2'],
  ['#252a32', '#dfe7f4'],
  ['#14171f', '#eef2f7'],
  ['#1c2027', '#eef2f7'],
  ['#1c212b', '#eef2f7'],
  ['#161a20', '#cad3e0'],
  ['#151922', '#cad3e0'],
  ['#1e2430', '#dfe7f4'],
  ['#414650', '#63738a'],
  ['#323741', '#7d8ca3'],
  ['#3b4554', '#7d8ca3'],
  ['#3c4758', '#7d8ca3'],
  ['#52525b', '#59677d'],
  ['#535b68', '#59677d'],
  ['#64748b', '#4b586e'],

  // Tinted surfaces (quick fill & legend swatches)
  ['#1e2633', '#c8daf5'],
  ['#1d2b3a', '#c8daf5'],
  ['#1a232e', '#c6e2ea'],
  ['#182922', '#c4e4d4'],
  ['#1b2822', '#c4e4d4'],
  ['#1c2d25', '#c4e4d4'],
  ['#271f2d', '#ddd0f4'],
  ['#2d1f22', '#f2caca'],
  ['#331e22', '#f2caca'],
  ['#2d281f', '#f3dda0'],
  ['#2e261a', '#f3dda0'],

  // Text colors
  ['#e4e4e7', '#111827'],
  ['#e2e8f0', '#111827'],
  ['#ede4d2', '#2d210a'],
  ['#c7cdd8', '#2a3547'],
  ['#a1a1aa', '#1e293b'],
  ['#9ca3b2', '#334054'],
  ['#9aa3b2', '#3b475c'],
  ['#94a3b8', '#3b475c'],
  ['#8b95a7', '#4c596e'],

  // Muted semantic & tone accents
  ['#7da5d4', '#2b5fa3'],
  ['#6f9fd8', '#2b5fa3'],
  ['#93c5fd', '#1b4a8a'],
  ['#b4a0ce', '#5d418f'],
  ['#b69adf', '#5d418f'],
  ['#9cb5df', '#35619c'],
  ['#8cbbe3', '#275c96'],
  ['#8cb6db', '#275c96'],
  ['#a8b7e2', '#425896'],
  ['#86b5a0', '#246b4e'],
  ['#8fc9b0', '#246b4e'],
  ['#5fa882', '#246b4e'],
  ['#74b986', '#21663f'],
  ['#d0b078', '#8c5a0f'],
  ['#d4a85a', '#8c5a0f'],
  ['#c79c52', '#8c5a0f'],
  ['#c8ad84', '#7d5821'],
  ['#cd8c8c', '#9e3333'],
  ['#c86b72', '#9e3333'],
  ['#8ab8be', '#195d68'],
  ['#5f6f85', '#4b586e'],
  ['#aab6c5', '#46546b'],
  ['#c3daf8', '#1b4578'],
]

const DARK_TO_LIGHT = new Map<string, string>(DARK_TO_LIGHT_PAIRS)
const LIGHT_TO_DARK = new Map<string, string>()
for (const [dark, light] of DARK_TO_LIGHT_PAIRS) {
  if (!LIGHT_TO_DARK.has(light)) LIGHT_TO_DARK.set(light, dark)
}

export function normalizeHexColor(value: string): string | undefined {
  const trimmed = value.trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed
  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed
    return `#${r}${r}${g}${g}${b}${b}`
  }
  return undefined
}

function parseRgb(hex: string): [number, number, number] | undefined {
  const norm = normalizeHexColor(hex)
  if (!norm) return undefined
  return [
    parseInt(norm.slice(1, 3), 16),
    parseInt(norm.slice(3, 5), 16),
    parseInt(norm.slice(5, 7), 16),
  ]
}

function relativeLuminance(hex: string): number | undefined {
  const rgb = parseRgb(hex)
  if (!rgb) return undefined
  const linear = rgb.map(channel => {
    const s = channel / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

export function contrastRatio(hexA: string, hexB: string): number | undefined {
  const lumA = relativeLuminance(hexA)
  const lumB = relativeLuminance(hexB)
  if (lumA === undefined || lumB === undefined) return undefined
  const lighter = Math.max(lumA, lumB)
  const darker = Math.min(lumA, lumB)
  return (lighter + 0.05) / (darker + 0.05)
}

/**
 * Mixes two hex colors in sRGB space (weightA in [0, 1]) to match CSS color-mix(in srgb, A pct, B).
 */
export function mixHex(hexA: string, hexB: string, weightA: number): string {
  const rgbA = parseRgb(hexA)
  const rgbB = parseRgb(hexB)
  if (!rgbA || !rgbB) return hexB
  const w = Math.max(0, Math.min(1, weightA))
  const mix = (a: number, b: number) => Math.round(a * w + b * (1 - w)).toString(16).padStart(2, '0')
  return `#${mix(rgbA[0], rgbB[0])}${mix(rgbA[1], rgbB[1])}${mix(rgbA[2], rgbB[2])}`
}

/**
 * Maps known default/palette hex colors non-destructively between dark and light themes.
 * Custom user-selected colors outside the known palette are returned unchanged.
 */
export function adaptCanvasColor(color: string, theme: ResolvedTheme): string {
  const norm = normalizeHexColor(color)
  if (!norm) return color
  const mapped = theme === 'light' ? DARK_TO_LIGHT.get(norm) : LIGHT_TO_DARK.get(norm)
  return mapped ?? color
}

/**
 * Resolves a fill or stroke color for rendering under the active theme.
 */
export function resolveThemeColor(color: string | undefined, fallback: string, theme: ResolvedTheme): string {
  if (!color) return fallback
  return adaptCanvasColor(color, theme)
}

/**
 * Resolves a text color against a surface background so default dark/light text colors
 * adapt cleanly while custom light-on-dark (or dark-on-light) combinations stay legible.
 */
export function resolveThemeTextColor(
  color: string | undefined,
  fallback: string,
  theme: ResolvedTheme,
  surfaceBackground?: string,
): string {
  const base = color ? adaptCanvasColor(color, theme) : fallback
  if (!surfaceBackground) return base

  const bgLum = relativeLuminance(surfaceBackground)
  if (bgLum === undefined) return base

  const baseContrast = contrastRatio(base, surfaceBackground)
  if (baseContrast !== undefined && baseContrast >= 3.2) return base

  if (color) {
    const rawContrast = contrastRatio(color, surfaceBackground)
    if (rawContrast !== undefined && rawContrast > (baseContrast ?? 0) && rawContrast >= 3.2) {
      return color
    }
  }

  return bgLum > 0.45 ? CANVAS_THEME_PALETTES.light.text : CANVAS_THEME_PALETTES.dark.text
}

/**
 * Ensures non-opaque standalone strokes/lines/text remain legible on the canvas background.
 */
export function resolveCanvasInkColor(color: string | undefined, fallback: string, theme: ResolvedTheme): string {
  if (!color) return fallback
  const adapted = adaptCanvasColor(color, theme)
  const bg = CANVAS_THEME_PALETTES[theme].background
  const ratio = contrastRatio(adapted, bg)
  if (ratio !== undefined && ratio < 2.2) {
    return fallback
  }
  return adapted
}

export function getToneTokens(tone: Tone, theme: ResolvedTheme): ToneStyleTokens {
  return TONE_STYLE_TOKENS[theme][tone]
}

export function getToneColor(tone: Tone, theme: ResolvedTheme): string {
  return TONE_STYLE_TOKENS[theme][tone].accent
}

export function getToneOptions(theme: ResolvedTheme): Array<{ tone: Tone; label: string; color: string }> {
  return (['blue', 'purple', 'green', 'amber'] as const).map(tone => ({
    tone,
    label: TONE_STYLE_TOKENS[theme][tone].label,
    color: TONE_STYLE_TOKENS[theme][tone].accent,
  }))
}

export function getQuickFillPalette(theme: ResolvedTheme): readonly string[] {
  return theme === 'light'
    ? ['#c8daf5', '#eef2f7', '#f3dda0', '#c4e4d4', '#ddd0f4', '#f2caca']
    : ['#1e2633', '#252a32', '#2d281f', '#1b2822', '#271f2d', '#2d1f22']
}

export function getQuickStrokePalette(theme: ResolvedTheme): readonly string[] {
  return theme === 'light'
    ? ['#2b5fa3', '#5d418f', '#246b4e', '#8c5a0f', '#9e3333', '#475569']
    : ['#7da5d4', '#b4a0ce', '#86b5a0', '#d0b078', '#cd8c8c', '#9aa3b2']
}
