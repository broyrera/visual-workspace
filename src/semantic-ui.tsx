import { useEffect, useMemo, useRef, useState } from 'react'
import { Marked } from 'marked'
import { Braces, Database, FileText, SquareStack } from 'lucide-react'
import type { EntityPatch } from './command-types'
import { getEntityText, type SemanticEntity } from './entities'
import {
  checklistItemSchema,
  customFieldTypes,
  customTemplateSchema,
  erdTableDataSchema,
  semanticDefinition,
  type CustomField,
  type CustomTemplate,
  type SemanticData,
  type SemanticFieldType,
  type SemanticType,
} from './semantic/registry'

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

export function SemanticCard({ entity, edit, progress, foreignKeyPorts, overview }: {
  entity: SemanticEntity; overview?: boolean; edit?: () => void; progress?: { done: number; total: number }; foreignKeyPorts?: ReadonlySet<string>
}) {
  const { data, semanticType, presentation } = entity
  const definition = semanticDefinition(semanticType)
  const template = semanticType === 'custom' ? customTemplateSchema.parse(data.template) : undefined
  const title = getEntityText(entity)
  const compact = presentation === 'compact' || Boolean(overview)
  const previewLimit = overview ? 0 : compact ? 180 : presentation === 'expanded' ? 12_000 : 4_000
  const Preview = semanticPreviewRenderers[semanticType]
  const table = semanticType === 'erd-table' ? erdTableDataSchema.parse(data) : undefined
  const Icon = table ? Database : semanticType === 'code' ? Braces : semanticType === 'document' ? FileText : SquareStack
  const items = semanticType === 'task' ? asChecklist(data.checklist) : semanticType === 'user-story' ? asChecklist(data.acceptanceCriteria) : []
  return (
    <article className={`semantic-card semantic-card-${template?.appearance.layout ?? semanticType}`}
      style={{ '--semantic-accent': entity.color ?? template?.appearance.accentColor ?? definition.accent } as React.CSSProperties}>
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
          {table.columns.map(column => (
            <div key={column.id} className="semantic-table-row" data-port-id={column.id}>
              <span>{[column.primaryKey ? 'PK' : column.unique ? 'UQ' : '', foreignKeyPorts?.has(column.id) ? 'FK' : ''].filter(Boolean).join(' ')}</span>
              <b title={column.name}>{column.name}</b>
              <small title={column.dataType}>{column.dataType}{column.nullable ? '?' : ''}</small>
            </div>
          ))}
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

const semanticInspectorExtensions = {
  'erd-table': ColumnEditor,
  custom: CustomEditor,
}

export function SemanticInspector({ entity, update, references = [], foreignKeyPorts = [] }: {
  entity: SemanticEntity; update: (changes: EntityPatch) => boolean; references?: References; foreignKeyPorts?: string[]
}) {
  const definition = semanticDefinition(entity.semanticType)
  const Extension = entity.semanticType === 'erd-table' || entity.semanticType === 'custom'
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
