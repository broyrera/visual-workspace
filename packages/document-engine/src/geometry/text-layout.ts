import { TABLE_HEADER_HEIGHT, TABLE_ROW_HEIGHT } from '../semantic/ports.ts'
import {
  DEFAULT_ENTITY_SIZES,
  MINDMAP_CARD_SIZE,
  MIN_ENTITY_SIZES,
  type ContainerEntity,
  type FontFamily,
  type FontWeight,
  type PresentationMode,
  type ShapeKind,
  type Size,
  type SizingSpec,
  type VisualEntity,
} from '../domain/entities.ts'

export interface TextMeasureStyle {
  fontSize: number
  fontFamily: FontFamily
  fontWeight: FontWeight
  lineHeight: number
  padding: number
}

export interface ContentMeasurement {
  size: Size
  requiredSize: Size
  interiorSize: Size
  lineCount: number
  overflow: boolean
  hasBody: boolean
}

const MAX_TEXT_MEASURE_CACHE = 2000
const measureCache = new Map<string, ContentMeasurement>()

export function clearTextLayoutCache(): void {
  measureCache.clear()
}

function getCached(key: string): ContentMeasurement | undefined {
  const hit = measureCache.get(key)
  if (!hit) return undefined
  // Refresh LRU order
  measureCache.delete(key)
  measureCache.set(key, hit)
  return hit
}

function setCached(key: string, value: ContentMeasurement): void {
  if (measureCache.size >= MAX_TEXT_MEASURE_CACHE) {
    const oldest = measureCache.keys().next().value
    if (oldest !== undefined) measureCache.delete(oldest)
  }
  measureCache.set(key, value)
}

function isWideChar(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe10 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0x1f300 && code <= 0x1faff)
  )
}

function charAdvanceFactor(ch: string, family: FontFamily, bold: boolean): number {
  const code = ch.charCodeAt(0)
  if (ch === '\t') return family === 'mono' ? 1.2 : 1.1
  if (isWideChar(code)) return 1.02
  if (family === 'mono') return bold ? 0.63 : 0.61
  const weightBoost = bold ? 1.06 : 1
  if ('ijlI|!.,:;\'` '.includes(ch)) return 0.31 * weightBoost
  if ('frt()[]{}"/\\-'.includes(ch)) return 0.38 * weightBoost
  if ('mwWM@%&'.includes(ch)) return 0.82 * weightBoost
  if (code >= 65 && code <= 90) return 0.66 * weightBoost
  return (family === 'serif' ? 0.52 : 0.54) * weightBoost
}

export function estimateLineWidth(
  text: string,
  fontSize: number,
  family: FontFamily,
  bold = false,
): number {
  let width = 0
  for (let i = 0; i < text.length; i++) {
    width += charAdvanceFactor(text[i], family, bold) * fontSize
  }
  return width
}

interface ParsedBlock {
  kind: 'heading' | 'list' | 'code' | 'paragraph'
  text: string
  indent: number
  fontScale: number
  bold: boolean
  familyOverride?: FontFamily
}

function stripInlineMarkdown(line: string): string {
  return line
    .replaceAll(/`([^`]+)`/g, '$1')
    .replaceAll(/\*\*([^*]+)\*\*/g, '$1')
    .replaceAll(/__([^_]+)__/g, '$1')
    .replaceAll(/\*([^*]+)\*/g, '$1')
    .replaceAll(/_([^_]+)_/g, '$1')
}

export function parseContentBlocks(source: string): ParsedBlock[] {
  if (!source.trim()) return []
  const rawLines = source.replaceAll('\r\n', '\n').split('\n')
  const blocks: ParsedBlock[] = []
  let inCode = false
  let codeLines: string[] = []

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim()
    if (trimmed.startsWith('```')) {
      if (inCode) {
        blocks.push({
          kind: 'code',
          text: codeLines.join('\n'),
          indent: 12,
          fontScale: 0.88,
          bold: false,
          familyOverride: 'mono',
        })
        codeLines = []
        inCode = false
      } else {
        inCode = true
      }
      continue
    }
    if (inCode) {
      codeLines.push(rawLine)
      continue
    }
    if (!trimmed) {
      blocks.push({ kind: 'paragraph', text: '', indent: 0, fontScale: 0.5, bold: false })
      continue
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(trimmed)
    if (heading) {
      const level = heading[1].length
      blocks.push({
        kind: 'heading',
        text: stripInlineMarkdown(heading[2]),
        indent: 0,
        fontScale: level === 1 ? 1.15 : level === 2 ? 1.08 : 1.02,
        bold: true,
      })
      continue
    }
    const list = /^(\s*)(?:[-*+]|\d+\.)\s+(.+)$/.exec(rawLine)
    if (list) {
      blocks.push({
        kind: 'list',
        text: `• ${stripInlineMarkdown(list[2])}`,
        indent: 10 + Math.min(24, list[1].length * 6),
        fontScale: 1,
        bold: false,
      })
      continue
    }
    blocks.push({
      kind: 'paragraph',
      text: stripInlineMarkdown(trimmed),
      indent: 0,
      fontScale: 1,
      bold: false,
    })
  }
  if (inCode && codeLines.length) {
    blocks.push({
      kind: 'code',
      text: codeLines.join('\n'),
      indent: 12,
      fontScale: 0.88,
      bold: false,
      familyOverride: 'mono',
    })
  }
  return blocks
}

function wrapTextLine(
  text: string,
  maxWidth: number,
  fontSize: number,
  family: FontFamily,
  bold: boolean,
): number {
  if (!text) return 1
  if (maxWidth <= fontSize) return Math.max(1, text.length)
  const words = text.split(/(\s+)/)
  let lines = 1
  let currentWidth = 0

  for (const token of words) {
    if (!token) continue
    const tokenWidth = estimateLineWidth(token, fontSize, family, bold)
    if (currentWidth === 0) {
      if (tokenWidth <= maxWidth) {
        currentWidth = tokenWidth
      } else {
        // Break long unbroken words/URLs by character budget
        let sliceW = 0
        for (let i = 0; i < token.length; i++) {
          const cw = charAdvanceFactor(token[i], family, bold) * fontSize
          if (sliceW + cw > maxWidth && sliceW > 0) {
            lines++
            sliceW = cw
          } else {
            sliceW += cw
          }
        }
        currentWidth = sliceW
      }
      continue
    }
    if (currentWidth + tokenWidth <= maxWidth) {
      currentWidth += tokenWidth
    } else if (/^\s+$/.test(token)) {
      // Ignore trailing whitespace at wrap boundary
      currentWidth = 0
      lines++
    } else {
      lines++
      if (tokenWidth <= maxWidth) {
        currentWidth = tokenWidth
      } else {
        let sliceW = 0
        for (let i = 0; i < token.length; i++) {
          const cw = charAdvanceFactor(token[i], family, bold) * fontSize
          if (sliceW + cw > maxWidth && sliceW > 0) {
            lines++
            sliceW = cw
          } else {
            sliceW += cw
          }
        }
        currentWidth = sliceW
      }
    }
  }
  return lines
}

function measureMarkdownHeight(
  blocks: ParsedBlock[],
  maxWidth: number,
  baseFontSize: number,
  baseFamily: FontFamily,
  lineHeight: number,
): { height: number; lineCount: number; maxNaturalWidth: number } {
  let height = 0
  let lineCount = 0
  let maxNaturalWidth = 0

  for (const block of blocks) {
    const fontSize = baseFontSize * block.fontScale
    const family = block.familyOverride ?? baseFamily
    const avail = Math.max(24, maxWidth - block.indent)
    if (block.kind === 'code') {
      const codeLines = block.text.split('\n')
      let blockLines = 0
      for (const cl of codeLines) {
        maxNaturalWidth = Math.max(maxNaturalWidth, estimateLineWidth(cl, fontSize, family, false) + block.indent + 8)
        blockLines += wrapTextLine(cl, avail - 8, fontSize, family, false)
      }
      lineCount += blockLines
      height += blockLines * fontSize * lineHeight + 28
      continue
    }
    if (block.text === '') {
      height += fontSize * lineHeight * 0.65
      continue
    }
    const natural = estimateLineWidth(block.text, fontSize, family, block.bold) + block.indent
    maxNaturalWidth = Math.max(maxNaturalWidth, natural)
    const lines = wrapTextLine(block.text, avail, fontSize, family, block.bold)
    lineCount += lines
    height += lines * fontSize * lineHeight + (block.kind === 'heading' ? 6 : block.kind === 'list' ? 4 : 3)
  }
  return { height, lineCount, maxNaturalWidth }
}

export function getShapeInteriorFactors(shape?: ShapeKind): {
  widthFactor: number
  heightFactor: number
  topOffset: number
} {
  if (shape === 'ellipse' || shape === 'circle') return { widthFactor: 0.72, heightFactor: 0.72, topOffset: 0 }
  if (shape === 'diamond') return { widthFactor: 0.56, heightFactor: 0.56, topOffset: 0 }
  if (shape === 'cylinder') return { widthFactor: 0.92, heightFactor: 0.76, topOffset: 34 }
  return { widthFactor: 1, heightFactor: 1, topOffset: 0 }
}

export function getEntityTypography(entity: VisualEntity): TextMeasureStyle {
  if (entity.kind === 'mindmap') {
    const ts = entity.textStyle
    return {
      fontSize: ts?.fontSize ?? 13,
      fontFamily: ts?.fontFamily ?? 'sans',
      fontWeight: ts?.fontWeight ?? 'semibold',
      lineHeight: ts?.lineHeight ?? 1.38,
      padding: ts?.padding ?? 12,
    }
  }
  if (entity.kind === 'shape') {
    return {
      fontSize: entity.style.fontSize,
      fontFamily: entity.style.fontFamily,
      fontWeight: entity.style.fontWeight,
      lineHeight: entity.style.lineHeight ?? 1.38,
      padding: entity.style.padding ?? 12,
    }
  }
  if (entity.kind === 'text') {
    return {
      fontSize: entity.style.fontSize,
      fontFamily: entity.style.fontFamily,
      fontWeight: entity.style.fontWeight,
      lineHeight: entity.style.lineHeight ?? 1.4,
      padding: entity.style.padding ?? 6,
    }
  }
  if (entity.kind === 'sticky') {
    return {
      fontSize: entity.style.fontSize,
      fontFamily: entity.style.fontFamily,
      fontWeight: entity.style.fontWeight,
      lineHeight: entity.style.lineHeight ?? 1.42,
      padding: entity.style.padding ?? 12,
    }
  }
  return { fontSize: 12, fontFamily: 'sans', fontWeight: 'semibold', lineHeight: 1.38, padding: 12 }
}

export function getEffectivePresentation(entity: VisualEntity): PresentationMode {
  if (
    entity.kind === 'mindmap' ||
    entity.kind === 'shape' ||
    entity.kind === 'text' ||
    entity.kind === 'sticky' ||
    entity.kind === 'container'
  ) {
    return entity.presentation ?? 'standard'
  }
  return 'standard'
}

export function getEffectiveSizing(entity: VisualEntity): SizingSpec {
  if (entity.kind === 'mindmap') {
    if (entity.sizing) return entity.sizing
    if (entity.size) return { mode: 'manual' }
    return { mode: 'auto' }
  }
  if (entity.kind === 'shape' || entity.kind === 'text' || entity.kind === 'sticky') {
    return entity.sizing ?? { mode: 'manual' }
  }
  return { mode: 'manual' }
}

function getVisibleBodyText(entity: VisualEntity, presentation: PresentationMode): string {
  if (presentation === 'compact') return ''
  const parts: string[] = []
  if ('body' in entity && entity.body?.trim()) {
    parts.push(entity.body)
  }
  if (presentation === 'expanded' && 'notes' in entity && entity.notes?.trim()) {
    parts.push(entity.notes)
  }
  return parts.join('\n\n')
}

export function getContainerHeaderReserve(container: ContainerEntity): number {
  const presentation = container.presentation ?? 'standard'
  const titleLines = Math.max(1, container.title.split('\n').length)
  let reserve = 14 + titleLines * 18
  if (container.category?.trim()) reserve += 18
  if (presentation !== 'compact' && container.body?.trim()) {
    const blocks = parseContentBlocks(container.body)
    const availW = Math.max(120, container.size.width - 28)
    const measured = measureMarkdownHeight(blocks, availW, 12, 'sans', 1.38)
    reserve += Math.min(180, Math.ceil(measured.height) + 8)
  }
  return Math.max(36, Math.round(reserve))
}

export function measureEntityContent(entity: VisualEntity): ContentMeasurement {
  if (
    entity.kind !== 'mindmap' &&
    entity.kind !== 'shape' &&
    entity.kind !== 'text' &&
    entity.kind !== 'sticky'
  ) {
    const fallbackSize =
      'size' in entity && entity.size ? entity.size : { width: 120, height: 80 }
    return {
      size: fallbackSize,
      requiredSize: fallbackSize,
      interiorSize: fallbackSize,
      lineCount: 1,
      overflow: false,
      hasBody: false,
    }
  }

  const sizing = getEffectiveSizing(entity)
  const presentation = getEffectivePresentation(entity)
  const style = getEntityTypography(entity)
  const title =
    entity.kind === 'mindmap'
      ? entity.title
      : entity.kind === 'shape'
        ? (entity.text ?? '')
        : entity.content
  const category = 'category' in entity ? (entity.category ?? '') : ''
  const visibleBody = getVisibleBodyText(entity, presentation)
  const hasBody = Boolean(
    ('body' in entity && entity.body?.trim()) ||
    ('notes' in entity && entity.notes?.trim()),
  )
  const shapeKind = entity.kind === 'shape' ? entity.shape : undefined
  const currentSize =
    entity.kind === 'mindmap' ? (entity.size ?? MINDMAP_CARD_SIZE) : entity.size

  const cacheKey = JSON.stringify([
    entity.kind,
    shapeKind ?? '',
    title,
    visibleBody,
    category,
    presentation,
    sizing,
    style,
    sizing.mode === 'auto' ? null : currentSize,
  ])
  const cached = getCached(cacheKey)
  if (cached) return cached

  const factors = getShapeInteriorFactors(shapeKind)
  const minSize = MIN_ENTITY_SIZES[entity.kind]
  const defaultMinW =
    entity.kind === 'mindmap'
      ? (visibleBody ? 220 : MINDMAP_CARD_SIZE.width)
      : entity.kind === 'text'
        ? 120
        : DEFAULT_ENTITY_SIZES[entity.kind].width
  const defaultMaxW =
    visibleBody.includes('```') ? 620 : visibleBody.length > 180 ? 460 : 380
  const minW = Math.max(minSize.width, sizing.minWidth ?? defaultMinW)
  const maxW = Math.max(minW, sizing.maxWidth ?? defaultMaxW)

  // Fast legacy path: mindmap without explicit sizing/size/body/category and short single-line title
  if (
    entity.kind === 'mindmap' &&
    !entity.sizing &&
    !entity.size &&
    !visibleBody &&
    !category &&
    !title.includes('\n')
  ) {
    const titleW = estimateLineWidth(title, style.fontSize, style.fontFamily, style.fontWeight === 'bold' || style.fontWeight === 'semibold')
    if (titleW + style.padding * 2 <= MINDMAP_CARD_SIZE.width - 4) {
      const result: ContentMeasurement = {
        size: MINDMAP_CARD_SIZE,
        requiredSize: MINDMAP_CARD_SIZE,
        interiorSize: {
          width: MINDMAP_CARD_SIZE.width - style.padding * 2,
          height: MINDMAP_CARD_SIZE.height - 16,
        },
        lineCount: 1,
        overflow: false,
        hasBody,
      }
      setCached(cacheKey, result)
      return result
    }
  }

  const isTitleBold =
    entity.kind === 'mindmap' ||
    style.fontWeight === 'bold' ||
    style.fontWeight === 'semibold'

  const titleLines = title ? title.replaceAll('\r\n', '\n').split('\n') : []
  const bodyBlocks = visibleBody ? parseContentBlocks(visibleBody) : []
  const hasCode = bodyBlocks.some(b => b.kind === 'code')

  let naturalTextWidth = 0
  for (const tl of titleLines) {
    naturalTextWidth = Math.max(
      naturalTextWidth,
      estimateLineWidth(tl, style.fontSize, style.fontFamily, isTitleBold),
    )
  }
  if (category.trim()) {
    naturalTextWidth = Math.max(naturalTextWidth, estimateLineWidth(category, 10.5, 'sans', true) + 16)
  }
  if (bodyBlocks.length) {
    const probe = measureMarkdownHeight(bodyBlocks, maxW, Math.max(11, style.fontSize - 1), style.fontFamily, style.lineHeight)
    naturalTextWidth = Math.max(naturalTextWidth, probe.maxNaturalWidth)
  }

  let resolvedOuterW: number
  if (sizing.mode === 'manual' || sizing.mode === 'fixed-width') {
    resolvedOuterW = Math.max(minSize.width, currentSize.width)
  } else {
    const neededOuterW =
      (naturalTextWidth + style.padding * 2 + 8) / factors.widthFactor
    resolvedOuterW = Math.max(
      minW,
      Math.min(maxW, Math.ceil(neededOuterW)),
    )
    if (hasCode && !sizing.minWidth) {
      resolvedOuterW = Math.max(resolvedOuterW, Math.min(maxW, 320))
    }
  }

  const interiorW = Math.max(
    24,
    resolvedOuterW * factors.widthFactor - style.padding * 2,
  )

  let lineCount = 0
  let requiredInteriorH = 0
  if (category.trim()) {
    requiredInteriorH += 22
    lineCount += 1
  }
  if (titleLines.length > 0) {
    let tLines = 0
    for (const tl of titleLines) {
      tLines += wrapTextLine(tl, interiorW, style.fontSize, style.fontFamily, isTitleBold)
    }
    lineCount += tLines
    requiredInteriorH += tLines * style.fontSize * style.lineHeight
  }
  if (bodyBlocks.length > 0) {
    const bodyFontSize = entity.kind === 'text' ? style.fontSize : Math.max(11, style.fontSize - 1)
    const bodyRes = measureMarkdownHeight(
      bodyBlocks,
      interiorW,
      bodyFontSize,
      style.fontFamily,
      style.lineHeight,
    )
    lineCount += bodyRes.lineCount
    requiredInteriorH += (titleLines.length > 0 ? 6 : 0) + bodyRes.height
  }
  if (lineCount === 0) {
    lineCount = 1
    requiredInteriorH = style.fontSize * style.lineHeight
  }

  const verticalPad = entity.kind === 'mindmap' ? 24 : style.padding * 2
  const requiredOuterH = Math.max(
    entity.kind === 'mindmap' ? MINDMAP_CARD_SIZE.height : minSize.height,
    Math.ceil((requiredInteriorH + verticalPad) / factors.heightFactor + factors.topOffset),
  )

  const resolvedOuterH =
    sizing.mode === 'manual'
      ? Math.max(minSize.height, currentSize.height)
      : requiredOuterH

  const availableInteriorH = Math.max(
    12,
    (resolvedOuterH - factors.topOffset) * factors.heightFactor - verticalPad,
  )

  const overflow =
    sizing.mode === 'manual' &&
    (requiredInteriorH > availableInteriorH + 4 ||
      (naturalTextWidth > interiorW + 4 && availableInteriorH < requiredInteriorH))

  const result: ContentMeasurement = {
    size: { width: Math.round(resolvedOuterW), height: Math.round(resolvedOuterH) },
    requiredSize: {
      width: Math.max(Math.round(resolvedOuterW), Math.ceil((naturalTextWidth + style.padding * 2 + 8) / factors.widthFactor)),
      height: Math.round(requiredOuterH),
    },
    interiorSize: {
      width: Math.round(interiorW),
      height: Math.round(availableInteriorH),
    },
    lineCount,
    overflow,
    hasBody,
  }
  setCached(cacheKey, result)
  return result
}

export function resolveEntitySize(entity: VisualEntity, measured?: Size): Size {
  if (entity.kind === 'semantic') {
    const { size, data, semanticType, sizing, presentation } = entity
    if (sizing?.mode === 'manual') return size
    if (semanticType === 'erd-table') {
      return { width: size.width, height: TABLE_HEADER_HEIGHT + (Array.isArray(data.columns) ? data.columns.length : 0) * TABLE_ROW_HEIGHT }
    }
    if (semanticType === 'legend') {
      const items = Array.isArray(data.items) ? (data.items as Array<{ description?: string }>) : []
      const cols = typeof data.columns === 'number' && Number.isFinite(data.columns)
        ? Math.max(1, Math.min(8, Math.round(data.columns)))
        : 2
      const descLines = typeof data.description === 'string' && data.description.trim().length > 0 ? 1 : 0
      const headerHeight = 60 + descLines * 18
      if (presentation === 'compact') return { width: size.width, height: Math.max(92, headerHeight + 44) }
      let rowsHeight = 0
      for (let i = 0; i < items.length; i += cols) {
        const rowItems = items.slice(i, i + cols)
        const hasDesc = rowItems.some(item => typeof item?.description === 'string' && item.description.trim().length > 0)
        rowsHeight += (hasDesc ? 44 : 34) + (i > 0 ? 6 : 0)
      }
      return { width: size.width, height: Math.min(920, Math.max(96, headerHeight + rowsHeight + 16)) }
    }
    if (presentation === 'compact') return { width: size.width, height: 106 }
    const wrapWidth = Math.max(12, Math.floor((size.width - 24) / 7))
    const lines = (value: unknown) => typeof value === 'string' && value.length
      ? value.slice(0, 12_000).split('\n').reduce((total, line) => total + Math.max(1, Math.ceil(line.length / wrapWidth)), 0)
      : 0
    let height = 64 + lines(data.description) * 17
    if (semanticType === 'user-story' && (data.persona || data.action || data.benefit)) {
      height += lines(`As a ${data.persona}, I want ${data.action}, so that ${data.benefit}.`) * 17 + 10
    }
    const criteria = Array.isArray(data.acceptanceCriteria) ? data.acceptanceCriteria : Array.isArray(data.checklist) ? data.checklist : []
    for (const item of criteria as Array<{ content: string }>) height += Math.max(20, lines(item.content) * 17)
    if (data.status || data.priority) height += 26
    if (semanticType === 'epic') height += 34
    if (semanticType === 'document') height += lines(data.content) * 18 + 12
    if (semanticType === 'code') height += lines(data.source) * 18 + 12
    if (semanticType === 'custom' && data.values && typeof data.values === 'object') {
      for (const value of Object.values(data.values)) {
        height += 22 + Math.max(1, lines(typeof value === 'string' ? value : JSON.stringify(value))) * 17
      }
    }
    const maxHeight = presentation === 'expanded' ? 500 : 320
    return { width: size.width, height: Math.min(maxHeight, Math.max(104, height)) }
  }
  if (entity.kind === 'mindmap') {
    if (entity.sizing?.mode === 'manual' && entity.size) return entity.size
    if (entity.sizing?.mode === 'fixed-width') return measureEntityContent(entity).size
    if (entity.sizing?.mode === 'auto' || entity.body || entity.category || entity.title.includes('\n')) {
      return measureEntityContent(entity).size
    }
    return measureEntityContent(entity).size ?? measured ?? MINDMAP_CARD_SIZE
  }
  if (entity.kind === 'shape' || entity.kind === 'text' || entity.kind === 'sticky') {
    const mode = entity.sizing?.mode ?? 'manual'
    if (mode === 'auto' || mode === 'fixed-width') {
      return measureEntityContent(entity).size
    }
    return entity.size
  }
  if ('size' in entity && entity.size) return entity.size
  return measured ?? MINDMAP_CARD_SIZE
}
