import { useEffect, useMemo, useRef, useState } from 'react'
import { Marked } from 'marked'
import { BookOpen, Braces, Database, FileText, SquareStack } from 'lucide-react'
import type { EntityPatch } from './command-types'
import { getEntityText, type SemanticEntity } from './entities'
import {
  checklistItemSchema,
  customFieldTypes,
  customTemplateSchema,
  erdTableDataSchema,
  legendDataSchema,
  legendLinePatternSchema,
  legendMarkerSchema,
  legendShapeVariantSchema,
  legendSwatchKindSchema,
  semanticDefinition,
  type CustomField,
  type CustomTemplate,
  type LegendData,
  type LegendItem,
  type SemanticData,
  type SemanticFieldType,
  type SemanticType,
} from './semantic/registry'
import {
  CANVAS_THEME_PALETTES,
  adaptCanvasColor,
  resolveCanvasInkColor,
  resolveThemeColor,
} from '@visual-workspace/document-engine/render/theme'
import { useResolvedTheme } from './theme'

const escapeHtml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')

const semanticMarkdown = new Marked({
  async: false,
  renderer: {
    html: token => escapeHtml(token.text),
    image: token => escapeHtml(token.text),
    link(token) {
      const label = this.parser.parseInline(token.tokens)
      const href = token.href.trim()
      return /^(https?:\/\/|mailto:)/i.test(href)
        ? `<a class="nodrag nopan" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`
        : label
    },
  },
})
type Edit = (fields: SemanticData) => boolean
type References = { id: string; label: string }[]

const asText = (value: unknown) => typeof value === 'string' ? value : ''
const asChecklist = (value: unknown) => checklistItemSchema.array().parse(value ?? [])

function RenderMarkdown({ source }: { source: string }) {
  const html = useMemo(() => semanticMarkdown.parse(source, { async: false }), [source])
  return !!source && <div className="semantic-markdown" dangerouslySetInnerHTML={{ __html: html }} />
}

type PreviewProps = { data: SemanticData; limit: number; compact: boolean }

const semanticPreviewRenderers: Partial<Record<SemanticType, React.ComponentType<PreviewProps>>> = {
  'user-story': ({ data, compact }) => !compact && (data.persona || data.action || data.benefit)
    ? <p>As a {asText(data.persona)}, I want {asText(data.action)}, so that {asText(data.benefit)}.</p>
    : null,
  document: ({ data, limit }) => <RenderMarkdown source={asText(data.content).slice(0, limit)} />,
  code: ({ data, limit, compact }) => compact ? null : <pre aria-label={asText(data.language)}>
    <CodeContent source={asText(data.source).slice(0, limit)} language={asText(data.language)} />
  </pre>,
}

function LegendConnectorMarkerSvg({ marker, x, y, color, end }: {
  marker?: LegendItem['endMarker']; x: number; y: number; color: string; end: boolean
}) {
  const dir = end ? 1 : -1
  switch (marker) {
    case 'filled-arrow':
      return <polygon points={`${x},${y} ${x - dir * 7},${y - 4} ${x - dir * 7},${y + 4}`} fill={color} />
    case 'arrow':
      return <path d={`M ${x - dir * 7} ${y - 4} L ${x} ${y} L ${x - dir * 7} ${y + 4}`} fill="none" stroke={color} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
    case 'erd-one':
      return <path d={`M ${x - dir * 4} ${y - 5} L ${x - dir * 4} ${y + 5}`} stroke={color} strokeWidth={1.5} />
    case 'erd-zero-one':
      return <>
        <path d={`M ${x - dir * 4} ${y - 5} L ${x - dir * 4} ${y + 5}`} stroke={color} strokeWidth={1.5} />
        <circle cx={x - dir * 9} cy={y} r={3} fill="var(--ui-surface-panel)" stroke={color} strokeWidth={1.4} />
      </>
    case 'erd-one-many':
      return <path d={`M ${x - dir * 8} ${y - 5} L ${x - dir * 8} ${y + 5} M ${x - dir * 8} ${y} L ${x} ${y - 5} M ${x - dir * 8} ${y} L ${x} ${y + 5}`} fill="none" stroke={color} strokeWidth={1.4} />
    case 'erd-zero-many':
      return <>
        <circle cx={x - dir * 10} cy={y} r={2.8} fill="var(--ui-surface-panel)" stroke={color} strokeWidth={1.4} />
        <path d={`M ${x - dir * 6} ${y} L ${x} ${y - 5} M ${x - dir * 6} ${y} L ${x} ${y + 5}`} fill="none" stroke={color} strokeWidth={1.4} />
      </>
    default:
      return null
  }
}

function LegendSwatchSvg({ item }: { item: LegendItem }) {
  const theme = useResolvedTheme()
  const palette = CANVAS_THEME_PALETTES[theme]
  const fill = resolveThemeColor(item.color, palette.shapeFill, theme)
  const stroke = resolveThemeColor(item.borderColor, item.kind === 'container' ? palette.containerStroke : palette.shapeStroke, theme)
  const dash = item.pattern === 'dashed' ? '5 4' : item.pattern === 'dotted' ? '2 3' : undefined
  if (item.kind === 'container') {
    return (
      <svg viewBox="0 0 48 26" className="semantic-legend-swatch" aria-hidden="true">
        <rect x="2" y="2" width="44" height="22" rx="4" fill={fill} stroke={stroke} strokeWidth={1.5} strokeDasharray={item.pattern === 'solid' ? undefined : dash ?? '5 3'} />
      </svg>
    )
  }
  if (item.kind === 'badge') {
    const accent = resolveThemeColor(item.borderColor ?? item.color, palette.pkBadge, theme)
    return (
      <svg viewBox="0 0 48 26" className="semantic-legend-swatch" aria-hidden="true">
        <rect x="2" y="4" width="44" height="18" rx="5" fill={fill} stroke={accent} strokeWidth={1.2} />
        <text x="24" y="16.5" textAnchor="middle" fill={accent} fontSize="9.5" fontWeight="700" fontFamily="monospace">{(item.badgeText ?? 'TAG').slice(0, 8)}</text>
      </svg>
    )
  }
  if (item.kind === 'connector') {
    const lineColor = resolveCanvasInkColor(item.color, palette.lineStroke, theme)
    return (
      <svg viewBox="0 0 48 26" className="semantic-legend-swatch" aria-hidden="true">
        <line x1="4" y1="13" x2="44" y2="13" stroke={lineColor} strokeWidth={1.8} strokeDasharray={dash} />
        <LegendConnectorMarkerSvg marker={item.startMarker} x={4} y={13} color={lineColor} end={false} />
        <LegendConnectorMarkerSvg marker={item.endMarker ?? 'filled-arrow'} x={44} y={13} color={lineColor} end />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 48 26" className="semantic-legend-swatch" aria-hidden="true">
      {item.shape === 'rectangle' && <rect x="3" y="3" width="42" height="20" rx="2" fill={fill} stroke={stroke} strokeWidth={1.5} />}
      {item.shape === 'ellipse' && <ellipse cx="24" cy="13" rx="20" ry="10" fill={fill} stroke={stroke} strokeWidth={1.5} />}
      {item.shape === 'circle' && <circle cx="24" cy="13" r="10.5" fill={fill} stroke={stroke} strokeWidth={1.5} />}
      {item.shape === 'diamond' && <polygon points="24,2 44,13 24,24 4,13" fill={fill} stroke={stroke} strokeWidth={1.5} strokeLinejoin="round" />}
      {item.shape === 'cylinder' && <>
        <path d="M 8 7 V 20 A 16 4 0 0 0 40 20 V 7 Z" fill={fill} stroke={stroke} strokeWidth={1.5} />
        <ellipse cx="24" cy="7" rx="16" ry="4" fill={fill} stroke={stroke} strokeWidth={1.5} />
      </>}
      {(!item.shape || item.shape === 'rounded-rectangle') && <rect x="3" y="3" width="42" height="20" rx="6" fill={fill} stroke={stroke} strokeWidth={1.5} />}
    </svg>
  )
}

export function SemanticCard({ entity, edit, progress, foreignKeyPorts, overview }: {
  entity: SemanticEntity; overview?: boolean; edit?: () => void; progress?: { done: number; total: number }; foreignKeyPorts?: ReadonlySet<string>
}) {
  const theme = useResolvedTheme()
  const { data, semanticType, presentation } = entity
  const definition = semanticDefinition(semanticType)
  const template = semanticType === 'custom' ? customTemplateSchema.parse(data.template) : undefined
  const title = getEntityText(entity)
  const compact = presentation === 'compact' || Boolean(overview)
  const previewLimit = overview ? 0 : compact ? 180 : presentation === 'expanded' ? 12_000 : 4_000
  const Preview = semanticPreviewRenderers[semanticType]
  const table = semanticType === 'erd-table' ? erdTableDataSchema.parse(data) : undefined
  const legend: LegendData | undefined = semanticType === 'legend' ? legendDataSchema.parse(data) : undefined
  const Icon = table ? Database : legend ? BookOpen : semanticType === 'code' ? Braces : semanticType === 'document' ? FileText : SquareStack
  const items = semanticType === 'task' ? asChecklist(data.checklist) : semanticType === 'user-story' ? asChecklist(data.acceptanceCriteria) : []
  const rawAccent = entity.color ?? template?.appearance.accentColor ?? definition.accent
  const semanticAccent = adaptCanvasColor(rawAccent, theme)
  return (
    <article className={`semantic-card semantic-card-${template?.appearance.layout ?? semanticType}`}
      style={{ '--semantic-accent': semanticAccent } as React.CSSProperties}>
      <header>
        <small><Icon size={13} />{template?.appearance.icon} {template?.name ?? definition.name}</small>
        <strong title={title}>{semanticType === 'api-endpoint' ? <>
          <span className="semantic-method">{asText(data.method)}</span> {asText(data.path)}
        </> : title}</strong>
        {edit && <button className="nodrag nopan semantic-open" type="button" onClick={edit}
          aria-label={`Edit ${title}`}>{semanticType === 'document' ? 'Open' : 'Edit'}</button>}
      </header>
      {table ? (
        <div className="semantic-table">
          {table.columns.map(column => {
            const isFk = Boolean(foreignKeyPorts?.has(column.id))
            const badgeClass = column.primaryKey ? 'semantic-col-pk' : isFk ? 'semantic-col-fk' : column.unique ? 'semantic-col-uq' : undefined
            return (
              <div key={column.id} className="semantic-table-row" data-port-id={column.id}>
                <span className={badgeClass}>{[column.primaryKey ? 'PK' : column.unique ? 'UQ' : '', isFk ? 'FK' : ''].filter(Boolean).join(' ')}</span>
                <b title={column.name}>{column.name}</b>
                <small title={column.dataType}>{column.dataType}{column.nullable ? '?' : ''}</small>
              </div>
            )
          })}
        </div>
      ) : legend ? (
        <div className="semantic-legend-body">
          {!compact && asText(legend.description) && <p className="semantic-legend-desc">{asText(legend.description)}</p>}
          {!overview && (
            <div className="semantic-legend-grid" style={{ gridTemplateColumns: `repeat(${Math.max(1, Math.min(8, legend.columns ?? 2))}, minmax(0, 1fr))` }}>
              {legend.items.map(item => (
                <div key={item.id} className="semantic-legend-item">
                  <LegendSwatchSvg item={item} />
                  <div className="semantic-legend-text">
                    <b title={item.label}>{item.label}</b>
                    {!compact && item.description && <small title={item.description}>{item.description}</small>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="semantic-card-content">
          <RenderMarkdown source={asText(data.description).slice(0, previewLimit)} />
          {Preview && <Preview data={data} limit={previewLimit} compact={compact} />}
          {!compact && items.length > 0 && (
            <ul className="semantic-checklist-preview">
              {items.map(item => <li key={item.id}><span aria-label={item.completed ? 'Complete' : 'Incomplete'}>{item.completed ? '✓' : '○'}</span> {item.content}</li>)}
            </ul>
          )}
          {!compact && template && (
            <dl className="semantic-values">
              {template.fields.map(field => {
                const value = (data.values as SemanticData)[field.id]
                if (value === undefined) return null
                return <div key={field.id}><dt>{field.label}</dt><dd><CustomValue field={field} value={value} /></dd></div>
              })}
            </dl>
          )}
          {progress && progress.total > 0 && !compact && (
            <div className="semantic-progress">
              <label>Progress <span>{progress.done}/{progress.total}</span></label>
              <progress max={progress.total} value={progress.done} />
            </div>
          )}
          {(typeof data.status === 'string' || typeof data.priority === 'string') && (
            <div className="semantic-badges">
              {typeof data.status === 'string' && data.status && <span>{data.status}</span>}
              {typeof data.priority === 'string' && data.priority && <span>{data.priority}</span>}
            </div>
          )}
        </div>
      )}
    </article>
  )
}

function CodeContent({ source, language }: { source: string; language: string }) {
  if (!/^(ts|tsx|typescript|js|jsx|javascript|go|python|py|sql|postgresql)$/i.test(language)) return <code>{source}</code>
  const parts = source.split(/("(?:(?:\\.)|[^"\\])*"|'(?:(?:\\.)|[^'\\])*'|\b(?:const|let|function|return|async|await|import|from|class|type|interface|func|package|def|for|if|else|select|insert|update|create|table|where|primary|key|references|null|true|false)\b)/gi)
  return <code>{parts.map((part, index) => index % 2 ? <span className="semantic-code-token" key={index}>{part}</span> : part)}</code>
}

function CustomValue({ field, value }: { field: CustomField; value: unknown }) {
  if (field.type === 'markdown') return <RenderMarkdown source={asText(value).slice(0, 4_000)} />
  if (field.type === 'checklist') return <>{asChecklist(value).map(item => <div key={item.id}>{item.completed ? '✓' : '○'} {item.content}</div>)}</>
  if (Array.isArray(value)) return value.join(', ')
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  return String(value)
}

function DraftField({ label, value, type, save }: {
  label: string
  value: unknown
  type: SemanticFieldType | 'date'
  save: (value: unknown) => boolean
}) {
  const asJson = type === 'structured'
  const initial = asJson ? value === undefined ? '' : JSON.stringify(value, null, 2)
    : type === 'list' ? Array.isArray(value) ? value.join('\n') : ''
      : value === undefined ? '' : String(value)
  const [draft, setDraft] = useState(initial)
  const [invalid, setInvalid] = useState(false)
  const change = (text: string) => { setDraft(text); setInvalid(false) }
  const commit = () => {
    if (initial === draft) return
    try {
      const next: unknown = asJson ? draft.trim() ? JSON.parse(draft) : null
        : type === 'number' ? draft.trim() === '' ? null : Number(draft)
          : type === 'list' ? draft.split('\n').map(item => item.trim()).filter(Boolean)
            : draft
      setInvalid(!save(next))
    } catch {
      setInvalid(true)
    }
  }
  return (
    <label className="semantic-field">
      {label}
      {['markdown', 'structured', 'code', 'list'].includes(type)
        ? <textarea rows={type === 'markdown' || type === 'code' ? 6 : 3} spellCheck={type !== 'code' && !asJson}
            value={draft} onChange={event => change(event.target.value)} onBlur={commit} aria-invalid={invalid} />
        : <input type={type === 'number' || type === 'date' ? type : 'text'}
            value={draft} onChange={event => change(event.target.value)} onBlur={commit} aria-invalid={invalid}
            onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />}
      {invalid && <small role="alert">Enter a valid {asJson ? 'JSON value for this field' : label.toLowerCase()}.</small>}
    </label>
  )
}

function ChecklistEditor({ label, value, save }: { label: string; value: unknown; save: (value: unknown) => boolean }) {
  const items = asChecklist(value)
  return (
    <fieldset className="semantic-field">
      <legend>{label}</legend>
      {items.map(item => (
        <div className="semantic-edit-row" key={item.id}>
          <input type="checkbox" aria-label={`Complete ${item.content}`} checked={item.completed}
            onChange={event => save(items.map(current => current.id === item.id ? { ...current, completed: event.target.checked } : current))} />
          <input aria-label={`${label} item`} key={item.content} defaultValue={item.content}
            onBlur={event => save(items.map(current => current.id === item.id ? { ...current, content: event.target.value } : current))} />
          <button type="button" aria-label={`Remove ${item.content}`} onClick={() => save(items.filter(current => current.id !== item.id))}>×</button>
        </div>
      ))}
      <button type="button" onClick={() => save([...items, { id: crypto.randomUUID(), content: 'New item', completed: false }])}>Add item</button>
    </fieldset>
  )
}

function ColumnEditor({ entity, edit, foreignKeyPorts }: { entity: SemanticEntity; edit: Edit; foreignKeyPorts: readonly string[] }) {
  const table = erdTableDataSchema.parse(entity.data)
  const [message, setMessage] = useState('')
  const update = (columns: typeof table.columns) => {
    const success = edit({ columns })
    setMessage(success ? '' : 'Column change rejected. Check unique names and remove associated relationships, constraints, or indexes before deleting a column.')
    return success
  }
  return (
    <fieldset className="semantic-field">
      <legend>Columns</legend>
      {table.columns.map((column, index) => {
        const change = (patch: Partial<typeof column>) => update(table.columns.map(current => current.id === column.id ? { ...current, ...patch } : current))
        const reorder = (offset: number) => {
          const next = [...table.columns]
          next.splice(index, 1)
          next.splice(index + offset, 0, column)
          update(next)
        }
        return (
          <details key={column.id}>
            <summary>{column.name} · {column.dataType}{column.primaryKey ? ' · PK' : ''}{foreignKeyPorts.includes(column.id) ? ' · FK' : ''}</summary>
            {(['name', 'dataType', 'defaultValue', 'description'] as const).map((field, fieldIndex) => (
              <DraftField key={`${field}:${column[field]}`} label={['Column name', 'Data type', 'Default value', 'Column description'][fieldIndex]}
                value={column[field]} type="text" save={value => change({ [field]: value })} />
            ))}
            {(['primaryKey', 'nullable', 'unique'] as const).map((field, fieldIndex) => (
              <label key={field} className="semantic-choice"><input type="checkbox" checked={column[field] ?? false}
                onChange={event => change({ [field]: event.target.checked })} />{['Primary key', 'Nullable', 'Unique'][fieldIndex]}</label>
            ))}
            <div className="semantic-edit-row">
              <button type="button" disabled={index === 0} onClick={() => reorder(-1)}>Move up</button>
              <button type="button" disabled={index === table.columns.length - 1} onClick={() => reorder(1)}>Move down</button>
              <button type="button" onClick={() => update(table.columns.filter(current => current.id !== column.id))}>Delete column</button>
            </div>
          </details>
        )
      })}
      <button type="button" onClick={() => {
        let suffix = table.columns.length + 1
        while (table.columns.some(column => column.name === `column_${suffix}`)) suffix++
        update([...table.columns, { id: crypto.randomUUID(), name: `column_${suffix}`, dataType: 'text', nullable: true }])
      }}>Add column</button>
      {message && <small role="alert">{message}</small>}
    </fieldset>
  )
}

function CustomEditor({ entity, edit, references }: { entity: SemanticEntity; edit: Edit; references: References }) {
  const template = customTemplateSchema.parse(entity.data.template)
  const values = entity.data.values as SemanticData
  const [showTemplate, setShowTemplate] = useState(false)
  const [message, setMessage] = useState('')
  const replaceTemplate = (patch: Partial<CustomTemplate>, nextValues = values) => {
    const nextTemplate = JSON.parse(JSON.stringify({ ...template, ...patch, version: template.version + 1 }))
    const ok = edit({ template: nextTemplate, values: nextValues })
    setMessage(ok ? '' : 'The template or an existing field value is invalid.')
    return ok
  }
  const setValue = (id: string, value: unknown) => {
    const nextValues = { ...values, [id]: value }
    if (value === '' || value === null) delete nextValues[id]
    return edit({ values: nextValues })
  }
  return (
    <>
      <fieldset className="semantic-field">
        <legend>{template.name}</legend>
        {template.fields.map(field => {
          const value = values[field.id]
          const save = (next: unknown) => setValue(field.id, next)
          if (field.type === 'checklist') return <ChecklistEditor key={field.id} label={field.label} value={value} save={save} />
          if (field.type === 'boolean') return <label className="semantic-choice" key={field.id}>
            <input type="checkbox" checked={value === true} onChange={event => save(event.target.checked)} />{field.label}
          </label>
          if (field.type === 'select' || field.type === 'entity-reference') {
            const options = field.type === 'select' ? field.options?.map(option => ({ id: option, label: option })) : references
            return <label key={field.id}>{field.label}<select value={asText(value)} onChange={event => save(event.target.value)}>
              <option value="">None</option>
              {value && !options?.some(option => option.id === value) ? <option value={asText(value)}>{asText(value)} (unavailable)</option> : null}
              {options?.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select></label>
          }
          return <DraftField key={`${field.id}:${JSON.stringify(value)}`} label={field.label} value={value} type={field.type} save={save} />
        })}
        <button type="button" onClick={() => setShowTemplate(value => !value)}>{showTemplate ? 'Close template editor' : 'Edit reusable template'}</button>
      </fieldset>
      {showTemplate && <fieldset className="semantic-field">
        <legend>Template definition</legend>
        <DraftField key={template.name} label="Template name" value={template.name} type="text" save={name => replaceTemplate({ name: String(name) })} />
        <DraftField key={template.category} label="Category" value={template.category} type="text" save={category => replaceTemplate({ category: String(category) })} />
        <DraftField key={template.appearance.accentColor} label="Accent color" value={template.appearance.accentColor} type="text"
          save={value => replaceTemplate({ appearance: { ...template.appearance, accentColor: asText(value) || undefined } })} />
        <DraftField key={template.appearance.icon} label="Icon text" value={template.appearance.icon} type="text"
          save={value => replaceTemplate({ appearance: { ...template.appearance, icon: asText(value) || undefined } })} />
        <label>Layout<select value={template.appearance.layout} onChange={event => replaceTemplate({ appearance: {
          ...template.appearance, layout: event.target.value as CustomTemplate['appearance']['layout'],
        } })}>
          <option value="card">Card</option><option value="table">Table</option><option value="document">Document</option>
        </select></label>
        {template.fields.map(field => {
          const editField = (patch: Partial<CustomField>, reset = false) => replaceTemplate(
            { fields: template.fields.map(current => current.id === field.id ? { ...current, ...patch } : current) },
            reset ? Object.fromEntries(Object.entries(values).filter(([key]) => key !== field.id)) : values,
          )
          return <details key={field.id}>
            <summary>{field.label} · {field.type}</summary>
            <DraftField key={field.label} label="Field label" value={field.label} type="text" save={label => editField({ label: String(label) })} />
            <label>Field type<select value={field.type} onChange={event => {
              const type = event.target.value as CustomField['type']
              editField({ type, options: type === 'select' ? ['Option'] : undefined }, true)
            }}>{customFieldTypes.map(type => <option key={type}>{type}</option>)}</select></label>
            {field.type === 'select' && <DraftField key={field.options?.join(',')} label="Options (one per line)"
              value={field.options} type="list" save={options => editField({ options: options as string[] }, true)} />}
            <button type="button" onClick={() => replaceTemplate(
              { fields: template.fields.filter(current => current.id !== field.id) },
              Object.fromEntries(Object.entries(values).filter(([key]) => key !== field.id)),
            )}>Remove field</button>
          </details>
        })}
        <button type="button" onClick={() => replaceTemplate({ fields: [...template.fields, {
          id: crypto.randomUUID(), label: 'New field', type: 'text',
        }] })}>Add field</button>
        {message && <small role="alert">{message}</small>}
      </fieldset>}
    </>
  )
}

function LegendEditor({ entity, edit }: { entity: SemanticEntity; edit: Edit }) {
  const legend = legendDataSchema.parse(entity.data)
  const updateItems = (items: LegendItem[]) => edit({ items })
  return (
    <fieldset className="semantic-field">
      <legend>Legend items</legend>
      {legend.items.map((item, index) => {
        const change = (patch: Partial<LegendItem>) => {
          const next = legend.items.map(current => {
            if (current.id !== item.id) return current
            const merged = { ...current, ...patch }
            if (merged.color === '') delete merged.color
            if (merged.borderColor === '') delete merged.borderColor
            if (merged.badgeText === '') delete merged.badgeText
            return merged
          })
          return updateItems(next)
        }
        const reorder = (offset: number) => {
          const next = [...legend.items]
          next.splice(index, 1)
          next.splice(index + offset, 0, item)
          updateItems(next)
        }
        return (
          <details key={item.id}>
            <summary>{item.label} · {item.kind}</summary>
            <label>Kind
              <select value={item.kind} onChange={event => change({ kind: event.target.value as LegendItem['kind'] })}>
                {legendSwatchKindSchema.options.map(kind => <option key={kind} value={kind}>{kind}</option>)}
              </select>
            </label>
            <DraftField key={`${item.id}:label:${item.label}`} label="Label" value={item.label} type="text" save={value => change({ label: String(value) })} />
            <DraftField key={`${item.id}:desc:${item.description ?? ''}`} label="Description" value={item.description} type="text" save={value => change({ description: asText(value) || undefined })} />
            {item.kind === 'shape' && (
              <label>Shape
                <select value={item.shape ?? 'rounded-rectangle'} onChange={event => change({ shape: event.target.value as LegendItem['shape'] })}>
                  {legendShapeVariantSchema.options.map(shape => <option key={shape} value={shape}>{shape}</option>)}
                </select>
              </label>
            )}
            {(item.kind === 'connector' || item.kind === 'container') && (
              <label>Line pattern
                <select value={item.pattern ?? (item.kind === 'container' ? 'dashed' : 'solid')} onChange={event => change({ pattern: event.target.value as LegendItem['pattern'] })}>
                  {legendLinePatternSchema.options.map(pattern => <option key={pattern} value={pattern}>{pattern}</option>)}
                </select>
              </label>
            )}
            {item.kind === 'connector' && (
              <>
                <label>Start marker
                  <select value={item.startMarker ?? 'none'} onChange={event => change({ startMarker: event.target.value as LegendItem['startMarker'] })}>
                    {legendMarkerSchema.options.map(marker => <option key={marker} value={marker}>{marker}</option>)}
                  </select>
                </label>
                <label>End marker
                  <select value={item.endMarker ?? 'filled-arrow'} onChange={event => change({ endMarker: event.target.value as LegendItem['endMarker'] })}>
                    {legendMarkerSchema.options.map(marker => <option key={marker} value={marker}>{marker}</option>)}
                  </select>
                </label>
              </>
            )}
            {item.kind === 'badge' && (
              <DraftField key={`${item.id}:badge:${item.badgeText ?? ''}`} label="Badge text" value={item.badgeText} type="text" save={value => change({ badgeText: asText(value) || undefined })} />
            )}
            <DraftField key={`${item.id}:color:${item.color ?? ''}`} label={item.kind === 'connector' ? 'Line color (#hex)' : 'Fill color (#hex)'} value={item.color} type="text" save={value => change({ color: asText(value) || undefined })} />
            {item.kind !== 'connector' && (
              <DraftField key={`${item.id}:border:${item.borderColor ?? ''}`} label="Border color (#hex)" value={item.borderColor} type="text" save={value => change({ borderColor: asText(value) || undefined })} />
            )}
            <div className="semantic-edit-row">
              <button type="button" disabled={index === 0} onClick={() => reorder(-1)}>Move up</button>
              <button type="button" disabled={index === legend.items.length - 1} onClick={() => reorder(1)}>Move down</button>
              <button type="button" onClick={() => updateItems(legend.items.filter(current => current.id !== item.id))}>Delete item</button>
            </div>
          </details>
        )
      })}
      <button type="button" onClick={() => updateItems([...legend.items, {
        id: crypto.randomUUID(),
        kind: 'shape',
        shape: 'rounded-rectangle',
        label: `Item ${legend.items.length + 1}`,
        color: '#1e2430',
        borderColor: '#7da5d4',
      }])}>Add item</button>
    </fieldset>
  )
}

const semanticInspectorExtensions = {
  'erd-table': ColumnEditor,
  custom: CustomEditor,
  legend: LegendEditor,
}

export function SemanticInspector({ entity, update, references = [], foreignKeyPorts = [] }: {
  entity: SemanticEntity; update: (changes: EntityPatch) => boolean; references?: References; foreignKeyPorts?: string[]
}) {
  const definition = semanticDefinition(entity.semanticType)
  const Extension = entity.semanticType === 'erd-table' || entity.semanticType === 'custom' || entity.semanticType === 'legend'
    ? semanticInspectorExtensions[entity.semanticType]
    : undefined
  const edit: Edit = data => update({ kind: 'semantic', data })
  const field = (key: string, value: unknown) => edit({ [key]: value })
  return (
    <div className="semantic-inspector-fields">
      <label>Presentation<select value={entity.presentation ?? 'standard'}
        onChange={event => update({ kind: 'semantic', presentation: event.target.value as 'compact' | 'standard' | 'expanded' })}>
        <option value="compact">Compact</option><option value="standard">Standard</option><option value="expanded">Expanded</option>
      </select></label>
      <label>Sizing<select value={entity.sizing?.mode ?? 'auto'}
        onChange={event => update({ kind: 'semantic', sizing: { mode: event.target.value as 'auto' | 'fixed-width' | 'manual' } })}>
        <option value="auto">Auto</option><option value="fixed-width">Fixed width</option><option value="manual">Manual</option>
      </select></label>
      <DraftField key={entity.color} label="Accent color" value={entity.color} type="text"
        save={value => update({ kind: 'semantic', color: asText(value) || null })} />
      {definition.fields.map(([key, label, type]) => {
        const value = entity.data[key]
        const save = (next: unknown) => next === null
          ? update({ kind: 'semantic', unset: [key] })
          : field(key, next)
        if (type === 'checklist') return <ChecklistEditor key={key} label={label} value={value} save={save} />
        if (type === 'references') {
          const ids = Array.isArray(value) ? value : []
          return <fieldset className="semantic-field" key={key}>
            <legend>{label}</legend>
            {ids.map(id => <div key={id} className="semantic-edit-row"><span>{references.find(reference => reference.id === id)?.label ?? id}</span>
              <button type="button" aria-label={`Remove reference ${id}`} onClick={() => save(ids.filter(reference => reference !== id))}>×</button>
            </div>)}
            <select aria-label="Add canvas reference" value="" onChange={event => save([...ids, event.target.value])}>
              <option value="">Add reference</option>
              {references.filter(reference => !ids.includes(reference.id)).map(reference => <option key={reference.id} value={reference.id}>{reference.label}</option>)}
            </select>
          </fieldset>
        }
        return <DraftField key={`${key}:${JSON.stringify(value)}`} type={type} label={label} value={value} save={save} />
      })}
      {Extension && <Extension entity={entity} edit={edit} foreignKeyPorts={foreignKeyPorts} references={references} />}
    </div>
  )
}

export function SemanticDocumentDialog({ entity, close, update, references, locked, openReference }: {
  entity: SemanticEntity; close: () => void; update: (changes: EntityPatch) => boolean
  references: References; locked: boolean; openReference: (id: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [editing, setEditing] = useState(false)
  const [copied, setCopied] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  const isCode = entity.semanticType === 'code'
  return (
    <dialog ref={dialog} className="semantic-dialog" onClose={close} aria-label={getEntityText(entity)}>
      <header>
        <h2>{getEntityText(entity)}</h2>
        {!locked && <button type="button" onClick={() => setEditing(value => !value)}>{editing ? 'Preview' : 'Edit'}</button>}
        {isCode && <button type="button" onClick={async () => {
          try {
            await navigator.clipboard.writeText(asText(entity.data.source))
            setCopied(true)
          } catch {
            setCopied(false)
          }
        }}>{copied ? 'Copied' : 'Copy code'}</button>}
        <button type="button" onClick={close}>Close</button>
      </header>
      {editing ? <SemanticInspector entity={entity} update={update} references={references} /> : (
        <>
          <RenderMarkdown source={asText(entity.data.description)} />
          {isCode ? <pre aria-label={asText(entity.data.language)}><CodeContent source={asText(entity.data.source)} language={asText(entity.data.language)} /></pre>
            : <RenderMarkdown source={asText(entity.data.content)} />}
          {Array.isArray(entity.data.references) && entity.data.references.length > 0 && (
            <ul>{entity.data.references.map(id => {
              const reference = references.find(item => item.id === id)
              return <li key={id}>{reference
                ? <button type="button" onClick={() => openReference(id)}>{reference.label}</button>
                : `${id} (unavailable)`}</li>
            })}</ul>
          )}
        </>
      )}
    </dialog>
  )
}
