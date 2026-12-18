import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  CANVAS_THEME_PALETTES,
  TONE_STYLE_TOKENS,
  UI_THEME_TOKENS,
  adaptCanvasColor,
  contrastRatio,
  createDefaultEntity,
  defaultRelationStyle,
  mixHex,
  renderBoardSvg,
  resolveCanvasInkColor,
  resolveThemeTextColor,
  type Board,
  type UiThemeTokens,
} from '../packages/document-engine/src/index.ts'
import { createSemanticEntity } from './entities.ts'
import { DEFAULT_THEME_PREFERENCE, parseThemePreference, resolveTheme } from './theme.ts'

function parseThemeBlock(css: string, selector: string): Map<string, string> {
  const start = css.indexOf(selector)
  assert.notEqual(start, -1, `Expected selector ${selector} in tokens.css`)
  const open = css.indexOf('{', start)
  const close = css.indexOf('}', open)
  const body = css.slice(open + 1, close)
  const vars = new Map<string, string>()
  for (const line of body.split('\n')) {
    const match = line.match(/^\s*(--[a-z0-9-]+):\s*(.+?);\s*$/)
    if (match) vars.set(match[1], match[2])
  }
  return vars
}

test('tokens.css stays synchronized with UI_THEME_TOKENS for light and dark modes', () => {
  const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8')
  const lightVars = parseThemeBlock(css, ':root[data-theme="light"]')
  const darkVars = parseThemeBlock(css, ':root[data-theme="dark"]')

  const tokenCssMap: Array<[keyof UiThemeTokens, string]> = [
    ['bgCanvas', '--ui-bg-canvas'],
    ['gridDot', '--ui-grid-dot'],
    ['surfaceHeader', '--ui-surface-header'],
    ['surfacePanel', '--ui-surface-panel'],
    ['surfaceElevated', '--ui-surface-elevated'],
    ['surfaceHover', '--ui-surface-hover'],
    ['surfaceInput', '--ui-surface-input'],
    ['backdrop', '--ui-backdrop'],
    ['borderSubtle', '--ui-border-subtle'],
    ['borderStrong', '--ui-border-strong'],
    ['divider', '--ui-divider'],
    ['textPrimary', '--ui-text-primary'],
    ['textSecondary', '--ui-text-secondary'],
    ['textMuted', '--ui-text-muted'],
    ['accent', '--ui-accent'],
    ['accentSurface', '--ui-accent-surface'],
    ['accentBorder', '--ui-accent-border'],
    ['accentText', '--ui-accent-text'],
    ['relationAccent', '--ui-relation-accent'],
    ['success', '--ui-success'],
    ['successSurface', '--ui-success-surface'],
    ['successBorder', '--ui-success-border'],
    ['successText', '--ui-success-text'],
    ['warning', '--ui-warning'],
    ['warningSurface', '--ui-warning-surface'],
    ['warningBorder', '--ui-warning-border'],
    ['warningText', '--ui-warning-text'],
    ['danger', '--ui-danger'],
    ['dangerSurface', '--ui-danger-surface'],
    ['dangerBorder', '--ui-danger-border'],
    ['dangerText', '--ui-danger-text'],
    ['info', '--ui-info'],
    ['minimapContainerFill', '--ui-minimap-container-fill'],
    ['minimapContainerStroke', '--ui-minimap-container-stroke'],
    ['minimapNodeFill', '--ui-minimap-node-fill'],
    ['minimapInk', '--ui-minimap-ink'],
    ['minimapViewportFill', '--ui-minimap-viewport-fill'],
    ['minimapViewportStroke', '--ui-minimap-viewport-stroke'],
    ['shadowPanel', '--ui-shadow-panel'],
    ['shadowPopover', '--ui-shadow-popover'],
  ]

  for (const [key, cssVar] of tokenCssMap) {
    assert.equal(lightVars.get(cssVar), UI_THEME_TOKENS.light[key], `light ${cssVar}`)
    assert.equal(darkVars.get(cssVar), UI_THEME_TOKENS.dark[key], `dark ${cssVar}`)
  }

  for (const tone of ['blue', 'purple', 'green', 'amber'] as const) {
    for (const part of ['surface', 'border', 'accent'] as const) {
      const cssVar = `--tone-${tone}-${part}`
      assert.equal(lightVars.get(cssVar), TONE_STYLE_TOKENS.light[tone][part], `light ${cssVar}`)
      assert.equal(darkVars.get(cssVar), TONE_STYLE_TOKENS.dark[tone][part], `dark ${cssVar}`)
    }
  }

  // Light mode canvas & text tokens meet crisp contrast
  assert.ok((contrastRatio(UI_THEME_TOKENS.light.textPrimary, UI_THEME_TOKENS.light.surfacePanel) ?? 0) >= 12)
  assert.ok((contrastRatio(UI_THEME_TOKENS.light.textSecondary, UI_THEME_TOKENS.light.surfacePanel) ?? 0) >= 7)
  assert.ok((contrastRatio(UI_THEME_TOKENS.light.bgCanvas, UI_THEME_TOKENS.light.surfacePanel) ?? 0) >= 1.15)
  assert.notEqual(CANVAS_THEME_PALETTES.light.shapeFill, '#ffffff')
})

test('3-mode theme preference parsing and system resolution', () => {
  assert.equal(DEFAULT_THEME_PREFERENCE, 'light')
  assert.equal(parseThemePreference(undefined), 'light')
  assert.equal(parseThemePreference('invalid'), 'light')
  assert.equal(parseThemePreference('dark'), 'dark')
  assert.equal(parseThemePreference('light'), 'light')
  assert.equal(parseThemePreference('system'), 'system')

  assert.equal(resolveTheme('light', true), 'light')
  assert.equal(resolveTheme('dark', false), 'dark')
  assert.equal(resolveTheme('system', false), 'light')
  assert.equal(resolveTheme('system', true), 'dark')
})

test('adaptive canvas color mapping preserves custom colors and adapts known defaults bidirectionally', () => {
  assert.equal(adaptCanvasColor('#252a32', 'light'), '#dfe7f4')
  assert.equal(adaptCanvasColor('#1d2b3a', 'light'), '#c8daf5')
  assert.equal(adaptCanvasColor('#1c2d25', 'light'), '#c4e4d4')
  assert.equal(adaptCanvasColor('#e4e4e7', 'light'), '#111827')
  assert.equal(adaptCanvasColor('#7da5d4', 'light'), '#2b5fa3')
  assert.equal(adaptCanvasColor('#2d281f', 'light'), '#f3dda0')

  assert.equal(adaptCanvasColor('#dfe7f4', 'dark'), '#252a32')
  assert.equal(adaptCanvasColor('#111827', 'dark'), '#e4e4e7')
  assert.equal(adaptCanvasColor('#2b5fa3', 'dark'), '#7da5d4')

  // Custom brand colors outside the known palette stay untouched
  assert.equal(adaptCanvasColor('#ff5722', 'light'), '#ff5722')
  assert.equal(adaptCanvasColor('#ff5722', 'dark'), '#ff5722')
})

test('text contrast resolution keeps default and custom combinations readable', () => {
  // Default dark text on default shape fill becomes dark text on tinted fill in light mode
  assert.equal(resolveThemeTextColor('#e4e4e7', '#111827', 'light', '#dfe7f4'), '#111827')
  // Default dark text inside a custom dark shape fill stays light so it remains legible
  assert.equal(resolveThemeTextColor('#e4e4e7', '#111827', 'light', '#1b365d'), '#e4e4e7')
  // Standalone invisible text on light canvas falls back to readable ink
  const resolved = resolveCanvasInkColor('#ffffff', CANVAS_THEME_PALETTES.light.text, 'light')
  assert.ok((contrastRatio(resolved, CANVAS_THEME_PALETTES.light.background) ?? 0) >= 4.5)
})

test('createDefaultEntity supports theme-aware light defaults without breaking dark defaults', () => {
  const lightShape = createDefaultEntity('shape', 's-light', { x: 0, y: 0 }, { theme: 'light' })
  assert.equal(lightShape.kind, 'shape')
  assert.equal(lightShape.style.fill, CANVAS_THEME_PALETTES.light.shapeFill)
  assert.equal(lightShape.style.textColor, CANVAS_THEME_PALETTES.light.shapeText)

  const darkShape = createDefaultEntity('shape', 's-dark', { x: 0, y: 0 })
  assert.equal(darkShape.kind, 'shape')
  assert.equal(darkShape.style.fill, '#252a32')
  assert.equal(darkShape.style.textColor, '#e4e4e7')
})

test('renderBoardSvg renders both light and dark themes cleanly without mutating the board', () => {
  const board: Board = { version: 4, entities: [], connections: [], collapsed: [], openNotes: [] }
  const shape = createDefaultEntity('shape', 's1', { x: 40, y: 40 })
  const text = createDefaultEntity('text', 't1', { x: 260, y: 40 }, { title: 'Note' })
  const sticky = createDefaultEntity('sticky', 'st1', { x: 40, y: 180 })
  board.entities.push(shape, text, sticky)
  board.connections.push({
    id: 'c1',
    source: 's1',
    target: 'st1',
    kind: 'relation',
    title: 'links',
    notes: '',
    category: 'relates_to',
    semantics: { type: 'relates_to', direction: 'forward' },
    style: { ...defaultRelationStyle },
  })

  const lightSvg = renderBoardSvg(board, { theme: 'light' }).svg
  assert.match(lightSvg, /fill="#dbe2eb"/)
  assert.match(lightSvg, /fill="#dfe7f4"/)
  assert.match(lightSvg, /fill="#111827"/)
  assert.match(lightSvg, /fill="#f3dda0"/)

  const darkSvg = renderBoardSvg(board, { theme: 'dark' }).svg
  assert.match(darkSvg, /fill="#101216"/)
  assert.match(darkSvg, /fill="#252a32"/)
  assert.match(darkSvg, /fill="#e4e4e7"/)

  // Canonical document data remains untouched
  assert.equal(shape.kind === 'shape' && shape.style.fill, '#252a32')
  assert.equal(text.kind === 'text' && text.style.textColor, '#e4e4e7')
})

test('renderBoardSvg renders mindmap tones, semantic headers, ERD tables, and edge label tints cleanly', () => {
  const board: Board = { version: 4, entities: [], connections: [], collapsed: [], openNotes: [] }
  const mindmap = createDefaultEntity('mindmap', 'm1', { x: 40, y: 40 }, { title: 'Root', tone: 'purple' })
  const epic = createSemanticEntity('epic', 'ep1', { x: 260, y: 40 }, { title: 'Auth Epic' })
  const erd = createSemanticEntity('erd-table', 't1', { x: 580, y: 40 }, {
    name: 'users',
    columns: [{ id: 'c1', name: 'id', dataType: 'uuid', nullable: false, primaryKey: true }],
  })
  board.entities.push(mindmap, epic, erd)
  board.connections.push({
    id: 'r1',
    source: 'm1',
    target: 'ep1',
    kind: 'relation',
    title: 'tracks',
    notes: '',
    category: 'relates_to',
    semantics: { type: 'relates_to', direction: 'forward' },
    style: { ...defaultRelationStyle },
  })

  const lightSvg = renderBoardSvg(board, { theme: 'light' }).svg
  assert.ok(lightSvg.includes(`fill="${TONE_STYLE_TOKENS.light.purple.surface}"`))
  assert.ok(lightSvg.includes(`stroke="${TONE_STYLE_TOKENS.light.purple.border}"`))
  assert.ok(lightSvg.includes('>EPIC</text>'))
  const expectedEdgeBg = mixHex('#5d418f', CANVAS_THEME_PALETTES.light.edgeLabelBg, 0.12)
  assert.ok(lightSvg.includes(`fill="${expectedEdgeBg}"`))

  const darkSvg = renderBoardSvg(board, { theme: 'dark' }).svg
  assert.ok(darkSvg.includes(`fill="${TONE_STYLE_TOKENS.dark.purple.surface}"`))
  assert.ok(darkSvg.includes(`stroke="${TONE_STYLE_TOKENS.dark.purple.border}"`))
})
