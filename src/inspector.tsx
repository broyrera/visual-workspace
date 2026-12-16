import { ArrowUpRight, ChevronDown, Plus, Shapes, Trash2, X } from 'lucide-react'
import {
  CONNECTION_PRESETS,
  ICON_NAMES,
  getConnectionPreset,
  type ConnectionLabel,
  type ConnectionLabelRole,
  type Directionality,
  type EndpointMarker,
  type IconName,
  type Link,
  type RoutingKind,
  type ShapeKind,
  type StrokePattern,
  type VisualEntity,
} from './domain'
import type { EntityPatch } from './command-types'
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

const routings: ReadonlyArray<{ value: RoutingKind; label: string }> = [
  { value: 'curve', label: 'Curved' },
  { value: 'straight', label: 'Straight' },
  { value: 'elbow', label: 'Elbow' },
  { value: 'manual', label: 'Manual' },
]

const directions: ReadonlyArray<{ value: Directionality; label: string }> = [
  { value: 'forward', label: 'Forward (source → target)' },
  { value: 'reverse', label: 'Reverse (source ← target)' },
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

export interface ConnectionUpdatePatch {
  title?: string
  notes?: string | null
  category?: string
  semantics?: { type?: string | null; direction?: Directionality; description?: string | null }
  style?: Partial<Link['style']>
  labels?: ConnectionLabel[] | null
}

function ConnectionPreviewSvg({ link }: { link: Link }) {
  const startId = 'preview-start'
  const endId = 'preview-end'
  return (
    <svg className="inspector-preview-svg" viewBox="0 0 216 32" width="216" height="32" aria-label="Connection style preview">
      <defs>
        <MarkerSvgDef id={startId} marker={link.style.startMarker} color={link.style.color} opacity={link.style.opacity} />
        <MarkerSvgDef id={endId} marker={link.style.endMarker} color={link.style.color} opacity={link.style.opacity} />
      </defs>
      <line
        x1="18"
        y1="16"
        x2="198"
        y2="16"
        stroke={link.style.color}
        strokeWidth={link.style.width}
        strokeDasharray={strokeDashArray(link.style.pattern)}
        strokeOpacity={link.style.opacity}
        strokeLinecap="round"
        markerStart={link.style.startMarker !== 'none' ? `url(#${startId})` : undefined}
        markerEnd={link.style.endMarker !== 'none' ? `url(#${endId})` : undefined}
      />
    </svg>
  )
}

export function Inspector({
  link,
  update,
  text,
  close,
  routing,
}: {
  link: Link
  update: (patch: ConnectionUpdatePatch) => void
  text: (patch: ConnectionUpdatePatch, finish?: boolean) => void
  close: () => void
  routing?: { active: boolean; toggle: () => void; add: () => void; reset: () => void }
}) {
  const style = (patch: Partial<Link['style']>) => update({ style: patch })
  const labels = link.labels ?? []
  const matchedPreset = CONNECTION_PRESETS.find(preset =>
    preset.semantics.type === link.semantics.type &&
    preset.semantics.direction === link.semantics.direction &&
    preset.style.pattern === link.style.pattern &&
    preset.style.startMarker === link.style.startMarker &&
    preset.style.endMarker === link.style.endMarker,
  )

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

  return <aside className="inspector" aria-label="Relationship inspector">
    <header><strong><ArrowUpRight size={16} /> Relationship</strong><button className="icon" aria-label="Close inspector" onClick={close}><X size={17} /></button></header>
    <ConnectionPreviewSvg link={link} />
    <label>
      Preset
      <select
        aria-label="Connection preset"
        value={matchedPreset?.id ?? ''}
        onChange={event => {
          const preset = getConnectionPreset(event.target.value)
          if (!preset) return
          update({
            semantics: { ...preset.semantics },
            style: { ...preset.style },
          })
        }}
      >
        <option value="">Custom</option>
        {CONNECTION_PRESETS.map(preset => (
          <option key={preset.id} value={preset.id}>
            {preset.category}: {preset.name}
          </option>
        ))}
      </select>
    </label>
    <label>Title<input value={link.title} onChange={event => text({ title: event.target.value })} onBlur={() => text({}, true)} /></label>
    <label>
      Semantic type
      <input
        aria-label="Semantic type"
        placeholder="dependency, request, causes..."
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
    <label>Category<input value={link.category} onChange={event => text({ category: event.target.value })} onBlur={() => text({}, true)} /></label>

    <details open><summary>Stroke &amp; markers <ChevronDown size={14} /></summary>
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
        <label>Pattern
          <select value={link.style.pattern} onChange={event => style({ pattern: event.target.value as StrokePattern })}>
            {patterns.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </label>
        <label>Routing
          <select value={link.style.routing} onChange={event => style({ routing: event.target.value as RoutingKind })}>
            {routings.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </label>
        <label>Thickness
          <input type="number" min="1" max="5" value={link.style.width}
            onChange={event => style({ width: Math.max(1, Math.min(5, Number(event.target.value) || 1)) })} />
        </label>
        <label>Opacity
          <input type="number" min="0.1" max="1" step="0.1" aria-label="Opacity" value={link.style.opacity}
            onChange={event => style({ opacity: Math.max(0.1, Math.min(1, Number(event.target.value) || 1)) })} />
        </label>
        <label>Color<input type="color" value={link.style.color} onChange={event => style({ color: event.target.value })} /></label>
      </div>
    </details>

    <details><summary>Labels ({labels.length}) <ChevronDown size={14} /></summary>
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

    {routing && <div className="inspector-actions">
      <button aria-pressed={routing.active} onClick={routing.toggle}>Edit path</button>
      <button onClick={routing.add}>Add waypoint</button>
      {link.geometry && <button onClick={routing.reset}>Reset routing</button>}
    </div>}
  </aside>
}

export function EntityInspector({
  entity,
  update,
  text,
  close,
}: {
  entity: Exclude<VisualEntity, { kind: 'mindmap' | 'freehand' }>
  update: (changes: EntityPatch) => void
  text: (changes: EntityPatch, finish?: boolean) => void
  close: () => void
}) {
  return <aside className="inspector" aria-label="Entity inspector">
    <header>
      <strong><Shapes size={16} /> {entity.kind.charAt(0).toUpperCase() + entity.kind.slice(1)}</strong>
      <button className="icon" aria-label="Close inspector" onClick={close}><X size={17} /></button>
    </header>

    {entity.kind === 'shape' && <>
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
          <option value="diamond">Diamond</option>
          <option value="cylinder">Cylinder</option>
        </select>
      </label>
      <label>
        Text
        <input
          aria-label="Shape text"
          value={entity.text ?? ''}
          onChange={event => text({ kind: 'shape', text: event.target.value || null })}
          onBlur={() => text({ kind: 'shape' }, true)}
        />
      </label>
      <details open><summary>Style <ChevronDown size={14} /></summary>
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
        </div>
      </details>
    </>}

    {entity.kind === 'text' && <>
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
      <details open><summary>Typography <ChevronDown size={14} /></summary>
        <div className="fields">
          <label>Color<input type="color" value={entity.style.textColor}
            onChange={event => update({ kind: 'text', style: { textColor: event.target.value } })} /></label>
          <label>Font size<input type="number" min="10" max="64" value={entity.style.fontSize}
            onChange={event => update({ kind: 'text', style: { fontSize: Math.max(10, Math.min(64, Number(event.target.value) || 15)) } })} /></label>
          <label>Family
            <select value={entity.style.fontFamily} onChange={event => update({ kind: 'text', style: { fontFamily: event.target.value as 'sans' | 'serif' | 'mono' } })}>
              <option value="sans">Sans</option><option value="serif">Serif</option><option value="mono">Mono</option>
            </select>
          </label>
          <label>Align
            <select value={entity.style.textAlign} onChange={event => update({ kind: 'text', style: { textAlign: event.target.value as 'left' | 'center' | 'right' } })}>
              <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
            </select>
          </label>
        </div>
      </details>
    </>}

    {entity.kind === 'sticky' && <>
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
        <label>Background<input type="color" value={entity.style.backgroundColor}
          onChange={event => update({ kind: 'sticky', style: { backgroundColor: event.target.value } })} /></label>
        <label>Text<input type="color" value={entity.style.textColor}
          onChange={event => update({ kind: 'sticky', style: { textColor: event.target.value } })} /></label>
      </div>
    </>}

    {entity.kind === 'line' && <>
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
          <label>Thickness<input type="number" min="1" max="8" value={entity.style.width}
            onChange={event => update({ kind: 'line', style: { width: Math.max(1, Math.min(8, Number(event.target.value) || 2)) } })} /></label>
          <label>Color<input type="color" value={entity.style.color}
            onChange={event => update({ kind: 'line', style: { color: event.target.value } })} /></label>
        </div>
      </details>
    </>}

    {entity.kind === 'icon' && <>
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
    </>}

    {entity.kind === 'container' && <>
      <label>
        Title
        <input
          aria-label="Container title"
          value={entity.title}
          onChange={event => text({ kind: 'container', title: event.target.value })}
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
    </>}
  </aside>
}
