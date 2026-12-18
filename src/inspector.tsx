import { useId, useState } from 'react'
import {
  ArrowLeftRight,
  ArrowUpRight,
  ChevronDown,
  Pin,
  Plus,
  Shapes,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react'
import {
  CONNECTION_PRESETS,
  DEFAULT_CONTAINER_PADDING,
  ICON_NAMES,
  type CompositionLayoutMode,
  type ConnectionLabel,
  type ConnectionLabelRole,
  type ConnectionPreset,
  type Directionality,
  type EndpointMarker,
  type FontFamily,
  type IconName,
  type Link,
  type PresentationMode,
  type ShapeKind,
  type Size,
  type SizingMode,
  type StrokePattern,
  type TextAlign,
  type Tone,
  type VisualEntity,
} from './domain'
import { getToneColor } from '@visual-workspace/document-engine/render/theme'
import { useResolvedTheme } from './theme'
import {
  getEffectivePresentation,
  getEffectiveSizing,
  getEntityTypography,
  resolveEntitySize,
} from './text-layout'
import type { ConnectorRoutingMode, EntityPatch } from './command-types'
import { RoutingFields } from './routing-controls'
import { cardinalities, type Cardinality } from './entities'
import { SemanticInspector } from './semantic-ui'
import { semanticDefinition } from './semantic/registry'
import { MarkerSvgDef, strokeDashArray } from './renderers'

const markers: ReadonlyArray<{ value: EndpointMarker; label: string }> = [
  { value: 'none', label: 'None' },
  { value: 'arrow', label: 'Open arrow' },
  { value: 'filled-arrow', label: 'Filled arrow' },
  { value: 'triangle', label: 'Hollow triangle' },
  { value: 'diamond', label: 'Hollow diamond' },
  { value: 'filled-diamond', label: 'Filled diamond' },
  { value: 'circle', label: 'Hollow circle' },
  { value: 'filled-circle', label: 'Filled circle' },
  { value: 'bar', label: 'Bar' },
  { value: 'crow-foot', label: "Crow's foot" },
]

const patterns: ReadonlyArray<{ value: StrokePattern; label: string }> = [
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dashed' },
  { value: 'dotted', label: 'Dotted' },
  { value: 'dash-dot', label: 'Dash-dot' },
]

const directions: ReadonlyArray<{ value: Directionality; label: string }> = [
  { value: 'forward', label: 'Forward (A → B)' },
  { value: 'reverse', label: 'Reverse (B → A)' },
  { value: 'bidirectional', label: 'Bidirectional (↔)' },
  { value: 'undirected', label: 'Undirected (—)' },
]

const labelRoles: ReadonlyArray<{ value: ConnectionLabelRole; label: string; defaultT: number; defaultOffset: number }> = [
  { value: 'secondary', label: 'Secondary', defaultT: 0.5, defaultOffset: 20 },
  { value: 'sequence', label: 'Sequence #', defaultT: 0.22, defaultOffset: -14 },
  { value: 'condition', label: 'Condition', defaultT: 0.38, defaultOffset: -16 },
  { value: 'cardinality', label: 'Cardinality', defaultT: 0.85, defaultOffset: -14 },
  { value: 'source', label: 'Source label', defaultT: 0.14, defaultOffset: -14 },
  { value: 'target', label: 'Target label', defaultT: 0.86, defaultOffset: -14 },
]

const PRESET_CATEGORIES: ReadonlyArray<{ id: 'all' | ConnectionPreset['category']; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'general', label: 'General' },
  { id: 'architecture', label: 'Arch' },
  { id: 'uml', label: 'UML' },
  { id: 'reasoning', label: 'Reason' },
  { id: 'process', label: 'Process' },
]

const NOTATION_BADGE: Record<ConnectionPreset['notation'], string> = {
  'general-convention': 'General',
  'application-convention': 'App convention',
  'uml-inspired': 'UML-inspired',
  'erd-inspired': 'ERD-inspired',
}

export interface ConnectionUpdatePatch {
  title?: string
  notes?: string | null
  category?: string
  semantics?: { type?: string | null; direction?: Directionality; description?: string | null; cardinality?: Cardinality | null; databaseKind?: Link['semantics']['databaseKind'] | null }
  style?: Partial<Link['style']>
  labels?: ConnectionLabel[] | null
}

function ConnectionPreviewSvg({
  style,
  showEndpoints = true,
}: {
  style: Pick<Link['style'], 'startMarker' | 'endMarker' | 'color' | 'opacity' | 'width' | 'pattern'>
  showEndpoints?: boolean
}) {
  const uid = useId().replace(/:/g, '')
  const startId = `p-start-${uid}`
  const endId = `p-end-${uid}`
  return (
    <svg className="inspector-preview-svg" viewBox="0 0 220 34" width="220" height="34" aria-label="Connection style preview">
      <defs>
        <MarkerSvgDef id={startId} marker={style.startMarker} color={style.color} opacity={style.opacity} />
        <MarkerSvgDef id={endId} marker={style.endMarker} color={style.color} opacity={style.opacity} />
      </defs>
      {showEndpoints && (
        <>
          <rect x="6" y="7" width="26" height="20" rx="4" fill="var(--ui-surface-panel)" stroke="var(--ui-border-strong)" strokeWidth="1" />
          <text x="19" y="21" textAnchor="middle" fontSize="10" fill="var(--ui-text-secondary)">A</text>
          <rect x="188" y="7" width="26" height="20" rx="4" fill="var(--ui-surface-panel)" stroke="var(--ui-border-strong)" strokeWidth="1" />
          <text x="201" y="21" textAnchor="middle" fontSize="10" fill="var(--ui-text-secondary)">B</text>
        </>
      )}
      <line
        x1={showEndpoints ? 36 : 16}
        y1="17"
        x2={showEndpoints ? 184 : 204}
        y2="17"
        stroke={style.color}
        strokeWidth={style.width}
        strokeDasharray={strokeDashArray(style.pattern)}
        strokeOpacity={style.opacity}
        strokeLinecap="round"
        markerStart={style.startMarker !== 'none' ? `url(#${startId})` : undefined}
        markerEnd={style.endMarker !== 'none' ? `url(#${endId})` : undefined}
      />
    </svg>
  )
}

export function Inspector({
  link,
  update,
  text,
  close,
  pinned = false,
  togglePin,
  reverse,
  openNotes,
  routing,
  onRouting,
  databaseEndpoints = false,
}: {
  link: Link
  databaseEndpoints?: boolean
  update: (patch: ConnectionUpdatePatch) => void
  text: (patch: ConnectionUpdatePatch, finish?: boolean) => void
  close: () => void
  pinned?: boolean
  togglePin?: () => void
  reverse?: () => void
  openNotes?: () => void
  onRouting?: (mode: ConnectorRoutingMode) => void
  routing?: { active: boolean; toggle: () => void; add: () => void; reset: () => void }
}) {
  const [presetOpen, setPresetOpen] = useState(false)
  const [presetCategory, setPresetCategory] = useState<'all' | ConnectionPreset['category']>('all')
  const style = (patch: Partial<Link['style']>) => update({ style: patch })
  const labels = link.labels ?? []
  const matchedPreset = CONNECTION_PRESETS.find(preset =>
    preset.semantics.type === link.semantics.type &&
    preset.semantics.direction === link.semantics.direction &&
    preset.style.pattern === link.style.pattern &&
    preset.style.startMarker === link.style.startMarker &&
    preset.style.endMarker === link.style.endMarker,
  )

  const filteredPresets = presetCategory === 'all'
    ? CONNECTION_PRESETS
    : CONNECTION_PRESETS.filter(p => p.category === presetCategory)

  const addLabel = () => {
    const next: ConnectionLabel = {
      id: `lbl-${crypto.randomUUID().slice(0, 8)}`,
      text: '1',
      role: 'sequence',
      placement: { t: 0.22, offset: -14 },
    }
    update({ labels: [...labels, next] })
  }

  const updateLabel = (index: number, patch: Partial<ConnectionLabel>, isText = false) => {
    const next = labels.map((item, i) => (i === index ? { ...item, ...patch } : item))
    if (isText) text({ labels: next })
    else update({ labels: next })
  }

  const removeLabel = (index: number) => {
    const next = labels.filter((_, i) => i !== index)
    update({ labels: next.length ? next : null })
  }

  return (
    <aside className="inspector" aria-label="Relationship inspector">
      <header>
        <strong><ArrowUpRight size={15} /> Relationship</strong>
        <div className="insp-header-actions">
          {togglePin && (
            <button
              type="button"
              className={`icon insp-pin ${pinned ? 'chosen' : ''}`}
              aria-label="Pin inspector"
              aria-pressed={pinned}
              title={pinned ? 'Unpin inspector' : 'Pin inspector open'}
              onClick={togglePin}
            >
              <Pin size={14} />
            </button>
          )}
          <button type="button" className="icon" aria-label="Close inspector" onClick={close}><X size={16} /></button>
        </div>
      </header>

      <div className="insp-preview-card">
        <ConnectionPreviewSvg style={link.style} />
        <div className="insp-preview-meta">
          <span className="insp-preset-name">{matchedPreset ? matchedPreset.name : 'Custom connection'}</span>
          {matchedPreset && <span className="notation-tag">{NOTATION_BADGE[matchedPreset.notation]}</span>}
        </div>
        {matchedPreset && <p className="insp-preset-desc">{matchedPreset.description}</p>}
      </div>

      {databaseEndpoints && <fieldset className="semantic-field">
        <legend>Database relationship</legend>
        <label>Relationship kind<select value={link.semantics.databaseKind ?? ''}
          onChange={event => {
            const databaseKind = event.target.value as Link['semantics']['databaseKind'] | ''
            if (!databaseKind) update({ semantics: { databaseKind: null, cardinality: null, type: null } })
            else update({ semantics: {
              databaseKind, type: databaseKind === 'foreign-key' ? 'foreign_key' : 'relates_to',
              ...(databaseKind === 'foreign-key' ? { direction: 'forward' } : {}),
              cardinality: link.semantics.cardinality ?? { source: 'zero-or-many', target: 'one' },
            } })
          }}>
          <option value="">General relationship</option>
          <option value="conceptual">Conceptual ERD</option>
          <option value="foreign-key" disabled={link.sourceAnchor?.mode !== 'port' || link.targetAnchor?.mode !== 'port'}>Foreign key</option>
        </select></label>
        {link.semantics.cardinality && (['source', 'target'] as const).map((side, index) => (
          <label key={side}>{index === 0 ? 'Source cardinality' : 'Target cardinality'}
            <select value={link.semantics.cardinality?.[side]} onChange={event => {
              const cardinality = link.semantics.cardinality
              if (cardinality) update({ semantics: { cardinality: { ...cardinality, [side]: event.target.value } } })
            }}>
              {cardinalities.map(cardinality => <option key={cardinality} value={cardinality}>{cardinality.replaceAll('-', ' ')}</option>)}
            </select>
          </label>
        ))}
      </fieldset>}
      <section className="insp-section">
        <button
          type="button"
          className="preset-picker-trigger"
          aria-label="Choose connection preset"
          aria-expanded={presetOpen}
          onClick={() => setPresetOpen(open => !open)}
        >
          <span>Connection presets ({CONNECTION_PRESETS.length})</span>
          <ChevronDown size={14} className={presetOpen ? 'rotated' : ''} />
        </button>

        {presetOpen && (
          <div className="preset-gallery" role="listbox" aria-label="Connection presets">
            <div className="preset-cats">
              {PRESET_CATEGORIES.map(cat => (
                <button
                  key={cat.id}
                  type="button"
                  className={presetCategory === cat.id ? 'chosen' : ''}
                  onClick={() => setPresetCategory(cat.id)}
                >
                  {cat.label}
                </button>
              ))}
            </div>
            <div className="preset-grid">
              {filteredPresets.map(preset => {
                const selected = matchedPreset?.id === preset.id
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`preset-card ${selected ? 'selected' : ''}`}
                    onClick={() => {
                      update({
                        semantics: { ...preset.semantics },
                        style: { ...preset.style },
                      })
                      setPresetOpen(false)
                    }}
                  >
                    <ConnectionPreviewSvg style={preset.style} showEndpoints={false} />
                    <div className="preset-card-title">
                      <span>{preset.name}</span>
                      <span className="notation-tag">{NOTATION_BADGE[preset.notation]}</span>
                    </div>
                    <span className="preset-card-desc">{preset.description}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        <label>Title<input value={link.title} onChange={event => text({ title: event.target.value })} onBlur={() => text({}, true)} /></label>
        <div className="fields">
          <label>
            Semantic type
            <input
              aria-label="Semantic type"
              placeholder="request, causes..."
              value={link.semantics.type ?? ''}
              onChange={event => text({ semantics: { type: event.target.value || null } })}
              onBlur={() => text({}, true)}
            />
          </label>
          <label>
            Directionality
            <select
              aria-label="Directionality"
              value={link.semantics.direction}
              onChange={event => update({ semantics: { direction: event.target.value as Directionality } })}
            >
              {directions.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
        </div>
      </section>

      <details open>
        <summary>Endpoint markers <ChevronDown size={14} /></summary>
        <div className="fields">
          <label>Start marker
            <select aria-label="Start marker" value={link.style.startMarker} onChange={event => style({ startMarker: event.target.value as EndpointMarker })}>
              {markers.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </label>
          <label>End marker
            <select aria-label="End marker" value={link.style.endMarker} onChange={event => style({ endMarker: event.target.value as EndpointMarker })}>
              {markers.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </label>
        </div>
        {reverse && (
          <div className="inspector-actions">
            <button type="button" onClick={reverse}><ArrowLeftRight size={13} /> Reverse relationship</button>
          </div>
        )}
      </details>

      <details>
        <summary>
          <span>Stroke &amp; routing <span className="insp-summary-meta">{link.style.pattern} · {link.style.routing}</span></span>
          <ChevronDown size={14} />
        </summary>
        <div className="fields">
          <label>Pattern
            <select aria-label="Pattern" value={link.style.pattern} onChange={event => style({ pattern: event.target.value as StrokePattern })}>
              {patterns.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </label>
          <RoutingFields style={link.style} onMode={onRouting} onRadius={cornerRadius => style({ cornerRadius })} />
          <label>Thickness
            <input type="number" min="1" max="5" value={link.style.width}
              onChange={event => style({ width: Math.max(1, Math.min(5, Number(event.target.value) || 1)) })} />
          </label>
          <label>Opacity
            <input type="number" min="0.1" max="1" step="0.1" aria-label="Opacity" value={link.style.opacity}
              onChange={event => style({ opacity: Math.max(0.1, Math.min(1, Number(event.target.value) || 1)) })} />
          </label>
          <label>Color<input type="color" value={link.style.color} onChange={event => style({ color: event.target.value })} /></label>
          <label>Category<input value={link.category} onChange={event => text({ category: event.target.value })} onBlur={() => text({}, true)} /></label>
        </div>
      </details>

      <details open={labels.length > 0}>
        <summary>Labels ({labels.length}) <ChevronDown size={14} /></summary>
        <div className="inspector-labels">
          {labels.map((item, index) => (
            <div key={item.id} className="inspector-label-row">
              <div className="fields">
                <select
                  aria-label={`Label ${index + 1} role`}
                  value={item.role}
                  onChange={event => {
                    const role = event.target.value as ConnectionLabelRole
                    const preset = labelRoles.find(r => r.value === role)
                    updateLabel(index, {
                      role,
                      ...(preset ? { placement: { t: preset.defaultT, offset: preset.defaultOffset } } : {}),
                    })
                  }}
                >
                  {labelRoles.map(role => <option key={role.value} value={role.value}>{role.label}</option>)}
                </select>
                <button type="button" className="icon" aria-label={`Remove label ${index + 1}`} onClick={() => removeLabel(index)}>
                  <Trash2 size={13} />
                </button>
              </div>
              <input
                aria-label={`Label ${index + 1} text`}
                value={item.text}
                onChange={event => updateLabel(index, { text: event.target.value }, true)}
                onBlur={() => text({}, true)}
              />
              <div className="fields">
                <label>Along ({Math.round(item.placement.t * 100)}%)
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={item.placement.t}
                    onChange={event => updateLabel(index, { placement: { ...item.placement, t: Number(event.target.value) } })}
                  />
                </label>
                <label>Offset
                  <input
                    type="number"
                    min="-120"
                    max="120"
                    value={item.placement.offset}
                    onChange={event => updateLabel(index, { placement: { ...item.placement, offset: Math.max(-240, Math.min(240, Number(event.target.value) || 0)) } })}
                  />
                </label>
              </div>
            </div>
          ))}
          <button type="button" onClick={addLabel}><Plus size={13} /> Add label</button>
        </div>
      </details>

      {(routing || openNotes) && (
        <div className="inspector-actions">
          {routing && (
            <>
              <button type="button" aria-pressed={routing.active} onClick={routing.toggle}>Edit path</button>
              <button type="button" onClick={routing.add}>Add bend</button>
              <button type="button" onClick={routing.reset}>Reset to automatic</button>
            </>
          )}
          {openNotes && (
            <button type="button" onClick={openNotes}><StickyNote size={13} /> Edit notes</button>
          )}
        </div>
      )}
    </aside>
  )
}

export function EntityInspector({
  entity,
  update,
  text,
  close,
  pinned = false,
  togglePin,
  move,
  resize,
  openNotes,
  onDetachEndpoint,
  onEditPorts,
  onRouting,
  compositionParents = [],
  onSetParent,
  onSetFlags,
  onReorder,
  onEnterGroup,
  onUngroup,
  onFitContainer,
  onLayoutContainer,
  semanticUpdate,
  semanticReferences,
  semanticForeignKeyPorts,
  semanticLocked,
}: {
  entity: Exclude<VisualEntity, { kind: 'freehand' }>
  update: (changes: EntityPatch) => void
  text: (changes: EntityPatch, finish?: boolean) => void
  close: () => void
  pinned?: boolean
  togglePin?: () => void
  move?: (position: { x: number; y: number }) => void
  resize?: (size: Size) => void
  openNotes?: () => void
  onRouting?: (mode: ConnectorRoutingMode) => void
  onEditPorts?: () => void
  onDetachEndpoint?: (handle: 'start' | 'end') => void
  compositionParents?: Array<{ id: string; label: string }>
  onSetParent?: (parentId: string | null) => void
  onSetFlags?: (patch: { locked?: boolean; hidden?: boolean }) => void
  onReorder?: (action: 'bring-forward' | 'send-backward' | 'bring-to-front' | 'send-to-back') => void
  onEnterGroup?: () => void
  onUngroup?: () => void
  onFitContainer?: () => void
  onLayoutContainer?: () => void
  semanticUpdate?: (changes: EntityPatch) => boolean
  semanticReferences?: Array<{ id: string; label: string }>
  semanticForeignKeyPorts?: string[]
  semanticLocked?: boolean
}) {
  const theme = useResolvedTheme()
  return (
    <aside className="inspector" aria-label="Entity inspector">
      <header>
        <strong><Shapes size={15} /> {entity.kind === 'semantic' ? semanticDefinition(entity.semanticType).name : entity.kind.charAt(0).toUpperCase() + entity.kind.slice(1)}</strong>
        <div className="insp-header-actions">
          {togglePin && (
            <button
              type="button"
              className={`icon insp-pin ${pinned ? 'chosen' : ''}`}
              aria-label="Pin inspector"
              aria-pressed={pinned}
              title={pinned ? 'Unpin inspector' : 'Pin inspector open'}
              onClick={togglePin}
            >
              <Pin size={14} />
            </button>
          )}
          <button type="button" className="icon" aria-label="Close inspector" onClick={close}><X size={16} /></button>
        </div>
      </header>
      {onEditPorts && <button type="button" onClick={onEditPorts}>Edit ports</button>}

      {entity.kind === 'semantic' && semanticUpdate && (
        <fieldset className="semantic-inspector-main" disabled={semanticLocked}>
          <SemanticInspector entity={entity} update={semanticUpdate} references={semanticReferences} foreignKeyPorts={semanticForeignKeyPorts} />
        </fieldset>
      )}
      {entity.kind === 'mindmap' && (
        <>
          <label>
            Title
            <textarea
              rows={2}
              aria-label="Mindmap title"
              value={entity.title}
              onChange={event => text({ kind: 'mindmap', title: event.target.value })}
              onBlur={() => text({ kind: 'mindmap' }, true)}
            />
          </label>
          <label>
            Body (Markdown)
            <textarea
              rows={3}
              aria-label="Mindmap body"
              placeholder="Visible explanatory content…"
              value={entity.body ?? ''}
              onChange={event => text({ kind: 'mindmap', body: event.target.value || null })}
              onBlur={() => text({ kind: 'mindmap' }, true)}
            />
          </label>
          <div className="fields">
            <label>
              Category
              <input
                aria-label="Category"
                placeholder="e.g. Concept, API"
                value={entity.category ?? ''}
                onChange={event => text({ kind: 'mindmap', category: event.target.value || null })}
                onBlur={() => text({ kind: 'mindmap' }, true)}
              />
            </label>
            <label>
              Presentation
              <select
                aria-label="Presentation mode"
                value={getEffectivePresentation(entity)}
                onChange={event => update({ kind: 'mindmap', presentation: event.target.value as PresentationMode })}
              >
                <option value="compact">Compact (title only)</option>
                <option value="standard">Standard (title + body)</option>
                <option value="expanded">Expanded (+ notes)</option>
              </select>
            </label>
            <label>
              Sizing mode
              <select
                aria-label="Sizing mode"
                value={getEffectiveSizing(entity).mode}
                onChange={event => {
                  const mode = event.target.value as SizingMode
                  const resolved = resolveEntitySize(entity)
                  update({
                    kind: 'mindmap',
                    sizing: { ...entity.sizing, mode },
                    ...(mode !== 'auto' ? { size: entity.size ?? resolved } : {}),
                  })
                }}
              >
                <option value="auto">Auto</option>
                <option value="fixed-width">Fixed width</option>
                <option value="manual">Manual</option>
              </select>
            </label>
            <label>
              Tone
              <select
                value={entity.tone}
                onChange={event => update({ kind: 'mindmap', tone: event.target.value as Tone, color: null })}
              >
                <option value="blue">Slate Blue</option>
                <option value="purple">Muted Plum</option>
                <option value="green">Sage Green</option>
                <option value="amber">Warm Ochre</option>
              </select>
            </label>
            <label>
              Custom color
              <input
                type="color"
                value={entity.color ?? getToneColor(entity.tone, theme)}
                onChange={event => update({ kind: 'mindmap', color: event.target.value })}
              />
            </label>
          </div>
          <details><summary>Typography &amp; sizing <ChevronDown size={14} /></summary>
            <div className="fields">
              <label>Font size<input type="number" min="10" max="48" value={getEntityTypography(entity).fontSize}
                onChange={event => update({ kind: 'mindmap', textStyle: { ...entity.textStyle, fontSize: Math.max(10, Math.min(48, Number(event.target.value) || 13)) } })} /></label>
              <label>Family
                <select value={getEntityTypography(entity).fontFamily}
                  onChange={event => update({ kind: 'mindmap', textStyle: { ...entity.textStyle, fontFamily: event.target.value as FontFamily } })}>
                  <option value="sans">Sans</option><option value="serif">Serif</option><option value="mono">Mono</option>
                </select>
              </label>
              <label>Align
                <select value={entity.textStyle?.textAlign ?? 'left'}
                  onChange={event => update({ kind: 'mindmap', textStyle: { ...entity.textStyle, textAlign: event.target.value as TextAlign } })}>
                  <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
                </select>
              </label>
              <label>Line height<input type="number" min="1" max="2.4" step="0.05" value={getEntityTypography(entity).lineHeight}
                onChange={event => update({ kind: 'mindmap', textStyle: { ...entity.textStyle, lineHeight: Math.max(1, Math.min(2.4, Number(event.target.value) || 1.38)) } })} /></label>
            </div>
          </details>
        </>
      )}

      {entity.kind === 'shape' && (
        <>
          <label>
            Shape
            <select
              aria-label="Shape kind"
              value={entity.shape}
              onChange={event => update({ kind: 'shape', shape: event.target.value as ShapeKind })}
            >
              <option value="rectangle">Rectangle</option>
              <option value="rounded-rectangle">Rounded rectangle</option>
              <option value="ellipse">Ellipse</option>
              <option value="circle">Circle</option>
              <option value="diamond">Diamond</option>
              <option value="cylinder">Cylinder</option>
            </select>
          </label>
          <label>
            Text
            <textarea
              rows={2}
              aria-label="Shape text"
              value={entity.text ?? ''}
              onChange={event => text({ kind: 'shape', text: event.target.value || null })}
              onBlur={() => text({ kind: 'shape' }, true)}
            />
          </label>
          <label>
            Body (Markdown)
            <textarea
              rows={3}
              aria-label="Shape body"
              placeholder="Visible explanatory content…"
              value={entity.body ?? ''}
              onChange={event => text({ kind: 'shape', body: event.target.value || null })}
              onBlur={() => text({ kind: 'shape' }, true)}
            />
          </label>
          <div className="fields">
            <label>
              Category
              <input
                aria-label="Category"
                value={entity.category ?? ''}
                onChange={event => text({ kind: 'shape', category: event.target.value || null })}
                onBlur={() => text({ kind: 'shape' }, true)}
              />
            </label>
            <label>
              Presentation
              <select
                aria-label="Presentation mode"
                value={getEffectivePresentation(entity)}
                onChange={event => update({ kind: 'shape', presentation: event.target.value as PresentationMode })}
              >
                <option value="compact">Compact</option>
                <option value="standard">Standard</option>
                <option value="expanded">Expanded</option>
              </select>
            </label>
            <label>
              Sizing mode
              <select
                aria-label="Sizing mode"
                value={getEffectiveSizing(entity).mode}
                onChange={event => update({ kind: 'shape', sizing: { ...entity.sizing, mode: event.target.value as SizingMode } })}
              >
                <option value="auto">Auto</option>
                <option value="fixed-width">Fixed width</option>
                <option value="manual">Manual</option>
              </select>
            </label>
          </div>
          <details open><summary>Appearance <ChevronDown size={14} /></summary>
            <div className="fields">
              <label>Fill<input type="color" aria-label="Fill color" value={entity.style.fill}
                onChange={event => update({ kind: 'shape', style: { fill: event.target.value } })} /></label>
              <label>Border<input type="color" aria-label="Border color" value={entity.style.borderColor}
                onChange={event => update({ kind: 'shape', style: { borderColor: event.target.value } })} /></label>
              <label>Border width<input type="number" min="0" max="8" value={entity.style.borderWidth}
                onChange={event => update({ kind: 'shape', style: { borderWidth: Math.max(0, Math.min(8, Number(event.target.value) || 0)) } })} /></label>
              <label>Border style
                <select value={entity.style.borderPattern} onChange={event => update({ kind: 'shape', style: { borderPattern: event.target.value as StrokePattern } })}>
                  {patterns.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
                </select>
              </label>
              <label>Text color<input type="color" value={entity.style.textColor}
                onChange={event => update({ kind: 'shape', style: { textColor: event.target.value } })} /></label>
              <label>Font size<input type="number" min="10" max="48" value={entity.style.fontSize}
                onChange={event => update({ kind: 'shape', style: { fontSize: Math.max(10, Math.min(48, Number(event.target.value) || 13)) } })} /></label>
              <label>Family
                <select value={entity.style.fontFamily} onChange={event => update({ kind: 'shape', style: { fontFamily: event.target.value as FontFamily } })}>
                  <option value="sans">Sans</option><option value="serif">Serif</option><option value="mono">Mono</option>
                </select>
              </label>
              <label>Align
                <select value={entity.style.textAlign} onChange={event => update({ kind: 'shape', style: { textAlign: event.target.value as TextAlign } })}>
                  <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
                </select>
              </label>
            </div>
          </details>
        </>
      )}

      {entity.kind === 'text' && (
        <>
          <label>
            Content
            <textarea
              rows={3}
              aria-label="Text content"
              value={entity.content}
              onChange={event => text({ kind: 'text', content: event.target.value })}
              onBlur={() => text({ kind: 'text' }, true)}
            />
          </label>
          <div className="fields">
            <label>Format
              <select value={entity.contentFormat ?? 'plain'} onChange={event => update({ kind: 'text', contentFormat: event.target.value as 'plain' | 'markdown' })}>
                <option value="plain">Plain text</option>
                <option value="markdown">Markdown</option>
              </select>
            </label>
            <label>Sizing mode
              <select aria-label="Sizing mode" value={getEffectiveSizing(entity).mode}
                onChange={event => update({ kind: 'text', sizing: { ...entity.sizing, mode: event.target.value as SizingMode } })}>
                <option value="auto">Auto</option>
                <option value="fixed-width">Fixed width</option>
                <option value="manual">Manual</option>
              </select>
            </label>
          </div>
          <details open><summary>Typography <ChevronDown size={14} /></summary>
            <div className="fields">
              <label>Color<input type="color" value={entity.style.textColor}
                onChange={event => update({ kind: 'text', style: { textColor: event.target.value } })} /></label>
              <label>Font size<input type="number" min="10" max="64" value={entity.style.fontSize}
                onChange={event => update({ kind: 'text', style: { fontSize: Math.max(10, Math.min(64, Number(event.target.value) || 15)) } })} /></label>
              <label>Family
                <select value={entity.style.fontFamily} onChange={event => update({ kind: 'text', style: { fontFamily: event.target.value as FontFamily } })}>
                  <option value="sans">Sans</option><option value="serif">Serif</option><option value="mono">Mono</option>
                </select>
              </label>
              <label>Align
                <select value={entity.style.textAlign} onChange={event => update({ kind: 'text', style: { textAlign: event.target.value as TextAlign } })}>
                  <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
                </select>
              </label>
            </div>
          </details>
        </>
      )}

      {entity.kind === 'sticky' && (
        <>
          <label>
            Content
            <textarea
              rows={4}
              aria-label="Sticky content"
              value={entity.content}
              onChange={event => text({ kind: 'sticky', content: event.target.value })}
              onBlur={() => text({ kind: 'sticky' }, true)}
            />
          </label>
          <div className="fields">
            <label>Format
              <select value={entity.contentFormat ?? 'plain'} onChange={event => update({ kind: 'sticky', contentFormat: event.target.value as 'plain' | 'markdown' })}>
                <option value="plain">Plain text</option>
                <option value="markdown">Markdown</option>
              </select>
            </label>
            <label>Sizing mode
              <select aria-label="Sizing mode" value={getEffectiveSizing(entity).mode}
                onChange={event => update({ kind: 'sticky', sizing: { ...entity.sizing, mode: event.target.value as SizingMode } })}>
                <option value="auto">Auto</option>
                <option value="fixed-width">Fixed width</option>
                <option value="manual">Manual</option>
              </select>
            </label>
          </div>
          <details open><summary>Appearance <ChevronDown size={14} /></summary>
            <div className="fields">
              <label>Background<input type="color" value={entity.style.backgroundColor}
                onChange={event => update({ kind: 'sticky', style: { backgroundColor: event.target.value } })} /></label>
              <label>Text<input type="color" value={entity.style.textColor}
                onChange={event => update({ kind: 'sticky', style: { textColor: event.target.value } })} /></label>
              <label>Font size<input type="number" min="10" max="36" value={entity.style.fontSize}
                onChange={event => update({ kind: 'sticky', style: { fontSize: Math.max(10, Math.min(36, Number(event.target.value) || 13)) } })} /></label>
              <label>Align
                <select value={entity.style.textAlign} onChange={event => update({ kind: 'sticky', style: { textAlign: event.target.value as TextAlign } })}>
                  <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
                </select>
              </label>
            </div>
          </details>
        </>
      )}

      {entity.kind === 'line' && (
        <>
          <label>
            Label
            <input
              aria-label="Line label"
              value={entity.label ?? ''}
              onChange={event => text({ kind: 'line', label: event.target.value || null })}
              onBlur={() => text({ kind: 'line' }, true)}
            />
          </label>
          <details open><summary>Line style <ChevronDown size={14} /></summary>
            <div className="fields">
              <label>Start marker
                <select value={entity.style.startMarker}
                  onChange={event => update({ kind: 'line', style: { startMarker: event.target.value as EndpointMarker } })}>
                  {markers.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </label>
              <label>End marker
                <select value={entity.style.endMarker}
                  onChange={event => update({ kind: 'line', style: { endMarker: event.target.value as EndpointMarker } })}>
                  {markers.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </label>
              <label>Pattern
                <select value={entity.style.pattern}
                  onChange={event => update({ kind: 'line', style: { pattern: event.target.value as StrokePattern } })}>
                  {patterns.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
                </select>
              </label>
              <RoutingFields style={entity.style} onMode={onRouting}
                onRadius={cornerRadius => update({ kind: 'line', style: { cornerRadius } })} />
              {onRouting && <button type="button" onClick={() => onRouting('orthogonal')}>Reset to automatic</button>}
              <label>Thickness<input type="number" min="1" max="8" value={entity.style.width}
                onChange={event => update({ kind: 'line', style: { width: Math.max(1, Math.min(8, Number(event.target.value) || 2)) } })} /></label>
              <label>Opacity
                <input type="range" min="0.1" max="1" step="0.05" value={entity.style.opacity}
                  onChange={event => update({ kind: 'line', style: { opacity: Number(event.target.value) } })} />
              </label>
              <label>Color<input type="color" value={entity.style.color}
                onChange={event => update({ kind: 'line', style: { color: event.target.value } })} /></label>
            </div>
          </details>
          <details open><summary>Endpoints <ChevronDown size={14} /></summary>
            <div className="fields">
              <div className="insp-row">
                <span>Start: {entity.start.kind === 'entity' ? `Attached (${entity.start.anchor?.mode ?? 'auto'})` : `Free (${Math.round(entity.start.point.x)}, ${Math.round(entity.start.point.y)})`}</span>
                {entity.start.kind === 'entity' && onDetachEndpoint && (
                  <button type="button" onClick={() => onDetachEndpoint('start')}>Detach</button>
                )}
              </div>
              <div className="insp-row">
                <span>End: {entity.end.kind === 'entity' ? `Attached (${entity.end.anchor?.mode ?? 'auto'})` : `Free (${Math.round(entity.end.point.x)}, ${Math.round(entity.end.point.y)})`}</span>
                {entity.end.kind === 'entity' && onDetachEndpoint && (
                  <button type="button" onClick={() => onDetachEndpoint('end')}>Detach</button>
                )}
              </div>
            </div>
          </details>
        </>
      )}

      {entity.kind === 'icon' && (
        <>
          <label>
            Icon
            <select aria-label="Icon choice" value={entity.icon}
              onChange={event => update({ kind: 'icon', icon: event.target.value as IconName })}>
              {ICON_NAMES.map(name => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label>
            Label
            <input
              aria-label="Icon label"
              value={entity.label ?? ''}
              onChange={event => text({ kind: 'icon', label: event.target.value || null })}
              onBlur={() => text({ kind: 'icon' }, true)}
            />
          </label>
          <label>Color<input type="color" value={entity.color}
            onChange={event => update({ kind: 'icon', color: event.target.value })} /></label>
        </>
      )}

      {entity.kind === 'container' && (
        <>
          <label>
            Title
            <textarea
              rows={2}
              aria-label="Container title"
              value={entity.title}
              onChange={event => text({ kind: 'container', title: event.target.value })}
              onBlur={() => text({ kind: 'container' }, true)}
            />
          </label>
          <label>
            Description (Markdown)
            <textarea
              rows={2}
              aria-label="Container description"
              placeholder="Section summary or scope…"
              value={entity.body ?? ''}
              onChange={event => text({ kind: 'container', body: event.target.value || null })}
              onBlur={() => text({ kind: 'container' }, true)}
            />
          </label>
          <details open><summary>Frame style <ChevronDown size={14} /></summary>
            <div className="fields">
              <label>Fill<input type="color" value={entity.style.fill}
                onChange={event => update({ kind: 'container', style: { fill: event.target.value } })} /></label>
              <label>Border<input type="color" value={entity.style.borderColor}
                onChange={event => update({ kind: 'container', style: { borderColor: event.target.value } })} /></label>
              <label>Title color<input type="color" value={entity.style.titleColor}
                onChange={event => update({ kind: 'container', style: { titleColor: event.target.value } })} /></label>
              <label>Border style
                <select value={entity.style.borderPattern}
                  onChange={event => update({ kind: 'container', style: { borderPattern: event.target.value as StrokePattern } })}>
                  {patterns.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
                </select>
              </label>
            </div>
          </details>
          <details open><summary>Container layout <ChevronDown size={14} /></summary>
            <div className="fields">
              <label>Mode
                <select
                  aria-label="Container layout mode"
                  value={entity.layout?.mode ?? 'free'}
                  onChange={event => update({
                    kind: 'container',
                    layout: { ...entity.layout, mode: event.target.value as CompositionLayoutMode },
                  })}
                >
                  <option value="free">Free</option>
                  <option value="layered">Directed flow</option>
                  <option value="grid">Grid</option>
                  <option value="linear-horizontal">Horizontal row</option>
                  <option value="linear-vertical">Vertical column</option>
                  <option value="hierarchy">Mindmap hierarchy</option>
                </select>
              </label>
              <label>Padding
                <input
                  type="number"
                  min={0}
                  max={160}
                  value={entity.padding ?? DEFAULT_CONTAINER_PADDING}
                  onChange={event => update({
                    kind: 'container',
                    padding: Math.max(0, Math.min(160, Number(event.target.value) || 0)),
                  })}
                />
              </label>
            </div>
            <div className="inspector-actions">
              {onLayoutContainer && <button type="button" onClick={onLayoutContainer}>Apply layout</button>}
              {onFitContainer && <button type="button" onClick={onFitContainer}>Fit children</button>}
            </div>
          </details>
        </>
      )}

      {entity.kind === 'group' && (
        <>
          <label>
            Name
            <input
              aria-label="Group name"
              value={entity.name ?? ''}
              placeholder="Group"
              onChange={event => text({ kind: 'group', name: event.target.value || null })}
              onBlur={() => text({ kind: 'group' }, true)}
            />
          </label>
          <div className="inspector-actions">
            {onEnterGroup && <button type="button" onClick={onEnterGroup}>Enter group</button>}
            {onUngroup && <button type="button" onClick={onUngroup}>Ungroup</button>}
          </div>
        </>
      )}

      <details>
        <summary>Composition <ChevronDown size={14} /></summary>
        {onSetParent && (
          <label>
            Parent container
            <select
              aria-label="Composition parent"
              value={entity.parentId ?? ''}
              onChange={event => onSetParent(event.target.value || null)}
            >
              <option value="">Canvas root</option>
              {compositionParents.filter(opt => opt.id !== entity.id).map(opt => (
                <option key={opt.id} value={opt.id}>{opt.label}</option>
              ))}
            </select>
          </label>
        )}
        {onSetFlags && (
          <div className="fields">
            <label className="insp-check">
              <input type="checkbox" checked={Boolean(entity.locked)}
                onChange={event => onSetFlags({ locked: event.target.checked })} />
              Locked
            </label>
            <label className="insp-check">
              <input type="checkbox" checked={Boolean(entity.hidden)}
                onChange={event => onSetFlags({ hidden: event.target.checked })} />
              Hidden
            </label>
          </div>
        )}
        {onReorder && entity.kind !== 'line' && !entity.locked && (
          <div className="inspector-actions">
            <button type="button" onClick={() => onReorder('bring-forward')}>Forward</button>
            <button type="button" onClick={() => onReorder('send-backward')}>Backward</button>
            <button type="button" onClick={() => onReorder('bring-to-front')}>Front</button>
            <button type="button" onClick={() => onReorder('send-to-back')}>Back</button>
          </div>
        )}
      </details>

      {entity.kind !== 'line' && (
        <details>
          <summary>Geometry <ChevronDown size={14} /></summary>
          <div className="fields">
            <label>X
              <input type="number" value={Math.round(entity.position.x)}
                onChange={event => move?.({ x: Number(event.target.value) || 0, y: entity.position.y })} />
            </label>
            <label>Y
              <input type="number" value={Math.round(entity.position.y)}
                onChange={event => move?.({ x: entity.position.x, y: Number(event.target.value) || 0 })} />
            </label>
            {(() => {
              const resolved = resolveEntitySize(entity)
              const resizable = entity.kind === 'mindmap' || 'size' in entity
              if (!resizable) return null
              return (
                <>
                  <label>Width
                    <input type="number" min="24" value={Math.round(resolved.width)}
                      onChange={event => resize?.({ width: Number(event.target.value) || resolved.width, height: resolved.height })} />
                  </label>
                  <label>Height
                    <input type="number" min="24" value={Math.round(resolved.height)}
                      onChange={event => resize?.({ width: resolved.width, height: Number(event.target.value) || resolved.height })} />
                  </label>
                </>
              )
            })()}
          </div>
        </details>
      )}

      {openNotes && entity.kind !== 'text' && (
        <div className="inspector-actions">
          <button type="button" onClick={openNotes}><StickyNote size={13} /> Edit notes</button>
        </div>
      )}
    </aside>
  )
}
