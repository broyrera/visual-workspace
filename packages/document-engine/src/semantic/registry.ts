import { z } from 'zod'

const text = z.string().max(250_000)
const name = z.string().trim().min(1).max(200)
const id = z.string().min(1).max(200)
const list = z.array(text).max(200)
const detail = text.optional()
const status = { status: detail, priority: detail }
const titled = { title: name, description: detail }

function uniqueIds(items: readonly { id: string }[]) {
  return new Set(items.map(item => item.id)).size === items.length
}

export const checklistItemSchema = z.strictObject({
  id, content: text, completed: z.boolean(),
})
const checklist = z.array(checklistItemSchema).max(200).refine(uniqueIds, 'Checklist IDs must be unique')

export const columnSchema = z.strictObject({
  id, name, dataType: name, nullable: z.boolean(),
  primaryKey: z.boolean().optional(), unique: z.boolean().optional(),
  defaultValue: detail, description: detail,
})
const columnIds = z.array(id).min(1).max(200).refine(ids => new Set(ids).size === ids.length, 'Columns must be distinct')
const tableKeys = z.array(z.strictObject({
  id, name, columnIds, unique: z.boolean().optional(),
})).max(200).refine(uniqueIds, 'Key IDs must be unique')

export const erdTableDataSchema = z.strictObject({
  name, schema: detail, description: detail,
  columns: z.array(columnSchema).max(200).refine(uniqueIds, 'Column IDs must be unique'),
  constraints: tableKeys.optional(),
  indexes: tableKeys.optional(),
}).superRefine((table, ctx) => {
  const ids = new Set(table.columns.map(column => column.id))
  const names = new Set<string>()
  table.columns.forEach((column, index) => {
    if (names.has(column.name)) ctx.addIssue({ code: 'custom', path: ['columns', index, 'name'], message: 'Column names must be unique' })
    names.add(column.name)
  })
  for (const group of ['constraints', 'indexes'] as const) {
    table[group]?.forEach((key, index) => {
      if (key.columnIds.some(columnId => !ids.has(columnId))) {
        ctx.addIssue({ code: 'custom', path: [group, index, 'columnIds'], message: 'Key references a missing column' })
      }
    })
  }
})

export const customFieldTypes = ['text', 'markdown', 'number', 'boolean', 'select', 'list', 'checklist', 'date', 'entity-reference'] as const

export const customFieldSchema = z.strictObject({
  id, label: name, type: z.enum(customFieldTypes), options: z.array(name).min(1).max(100).optional(),
}).superRefine((field, ctx) => {
  if (field.type === 'select' && !field.options) ctx.addIssue({ code: 'custom', path: ['options'], message: 'Select fields require options' })
})

export const customTemplateSchema = z.strictObject({
  id, version: z.number().int().positive(), name, category: name,
  appearance: z.strictObject({
    accentColor: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
    icon: z.string().max(8).optional(),
    layout: z.enum(['card', 'table', 'document']),
  }),
  fields: z.array(customFieldSchema).max(50).refine(uniqueIds, 'Field IDs must be unique'),
})

export type CustomTemplate = z.infer<typeof customTemplateSchema>
export type CustomField = z.infer<typeof customFieldSchema>
export type SemanticData = Record<string, unknown>

const customDataSchema = z.strictObject({
  title: name, template: customTemplateSchema, values: z.record(z.string(), z.json()),
}).superRefine(({ template, values }, ctx) => {
  const fields = new Map(template.fields.map(field => [field.id, field]))
  for (const [key, value] of Object.entries(values)) {
    const field = fields.get(key)
    if (!field || !customValueSchema(field).safeParse(value).success) {
      ctx.addIssue({ code: 'custom', path: ['values', key], message: 'Value does not match the template field' })
    }
  }
})

export function customValueSchema(field: CustomField): z.ZodType {
  switch (field.type) {
    case 'text':
    case 'markdown': return text
    case 'number': return z.number().finite()
    case 'boolean': return z.boolean()
    case 'select': return name.refine(value => field.options?.includes(value))
    case 'list': return list
    case 'checklist': return checklist
    case 'date': return z.iso.date()
    case 'entity-reference': return id
  }
}

const apiParameterSchema = z.strictObject({ name, type: name, required: z.boolean().optional(), description: detail })
const apiResponseSchema = z.strictObject({ status: name, description: detail, example: z.json().optional() })

export const legendSwatchKindSchema = z.enum(['shape', 'container', 'connector', 'badge'])
export const legendShapeVariantSchema = z.enum(['rectangle', 'rounded-rectangle', 'ellipse', 'circle', 'diamond', 'cylinder'])
export const legendLinePatternSchema = z.enum(['solid', 'dashed', 'dotted'])
export const legendMarkerSchema = z.enum([
  'none',
  'arrow',
  'filled-arrow',
  'erd-one',
  'erd-zero-one',
  'erd-one-many',
  'erd-zero-many',
])
export const legendItemSchema = z.strictObject({
  id,
  kind: legendSwatchKindSchema,
  label: name,
  description: detail,
  color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  borderColor: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  shape: legendShapeVariantSchema.optional(),
  pattern: legendLinePatternSchema.optional(),
  startMarker: legendMarkerSchema.optional(),
  endMarker: legendMarkerSchema.optional(),
  badgeText: z.string().trim().min(1).max(16).optional(),
})
export const legendDataSchema = z.strictObject({
  ...titled,
  columns: z.number().int().min(1).max(8).optional(),
  items: z.array(legendItemSchema).max(60).refine(uniqueIds, 'Legend item IDs must be unique'),
})
export type LegendItem = z.infer<typeof legendItemSchema>
export type LegendData = z.infer<typeof legendDataSchema>

export type SemanticFieldType = 'text' | 'markdown' | 'number' | 'list' | 'checklist' | 'structured' | 'code' | 'references'
export type SemanticField = readonly [key: string, label: string, type: SemanticFieldType]

type Definition = {
  name: string
  category: 'Product' | 'Documentation' | 'Database' | 'Custom'
  accent: string
  version: number
  migrations?: Readonly<Record<number, (data: unknown) => SemanticData>>
  schema: z.ZodType
  defaults: () => SemanticData
  fields: readonly SemanticField[]
  ports?: (data: SemanticData) => readonly string[]
  minWidth: number
}

const commonFields = [['title', 'Title', 'text'], ['description', 'Description', 'markdown']] as const
const statusFields = [['status', 'Status', 'text'], ['priority', 'Priority', 'text']] as const
const product = { category: 'Product', version: 1, minWidth: 270 } as const
const docs = { category: 'Documentation', version: 1, minWidth: 310 } as const

export const semanticDefinitions = {
  epic: {
    ...product, name: 'Epic', accent: '#b69adf',
    schema: z.strictObject({ ...titled, ...status, objective: detail, scope: list.optional(), successCriteria: list.optional() }),
    defaults: () => ({ title: 'New epic' }),
    fields: [...commonFields, ['objective', 'Objective', 'markdown'], ['scope', 'Scope', 'list'], ['successCriteria', 'Success criteria', 'list'], ...statusFields],
  },
  feature: {
    ...product, name: 'Feature', accent: '#9cb5df',
    schema: z.strictObject({ ...titled, ...status, expectedValue: detail, scope: list.optional(), requirements: list.optional() }),
    defaults: () => ({ title: 'New feature' }),
    fields: [...commonFields, ['expectedValue', 'Expected value', 'markdown'], ['scope', 'Functional scope', 'list'], ['requirements', 'Requirements', 'list'], ...statusFields],
  },
  'user-story': {
    ...product, name: 'User Story', accent: '#8fc9b0',
    schema: z.strictObject({ ...titled, ...status, persona: text, action: text, benefit: text, acceptanceCriteria: checklist, storyPoints: z.number().min(0).optional() }),
    defaults: () => ({ title: 'New story', persona: '', action: '', benefit: '', acceptanceCriteria: [] }),
    fields: [...commonFields, ['persona', 'Persona', 'text'], ['action', 'Action', 'text'], ['benefit', 'Benefit', 'text'], ['acceptanceCriteria', 'Acceptance criteria', 'checklist'], ...statusFields, ['storyPoints', 'Story points', 'number']],
  },
  task: {
    ...product, name: 'Task', accent: '#aab6c5',
    schema: z.strictObject({ ...titled, ...status, checklist, estimate: detail }),
    defaults: () => ({ title: 'New task', checklist: [] }),
    fields: [...commonFields, ['checklist', 'Checklist', 'checklist'], ...statusFields, ['estimate', 'Estimate', 'text']],
  },
  document: {
    ...docs, name: 'Document', accent: '#8cbbe3',
    schema: z.strictObject({ ...titled, content: text, references: z.array(id).max(200).optional() }),
    defaults: () => ({ title: 'New document', content: '' }),
    fields: [...commonFields, ['content', 'Markdown', 'markdown'], ['references', 'Canvas references', 'references']],
  },
  code: {
    ...docs, name: 'Code', accent: '#a8b7e2',
    schema: z.strictObject({ ...titled, language: name, source: text }),
    defaults: () => ({ title: 'New code', language: 'text', source: '' }),
    fields: [...commonFields, ['language', 'Language', 'text'], ['source', 'Source code', 'code']],
  },
  'erd-table': {
    name: 'ERD Table', category: 'Database', accent: '#8cb6db', version: 1, minWidth: 300,
    schema: erdTableDataSchema,
    defaults: () => ({ name: 'new_table', columns: [] }),
    fields: [['name', 'Table name', 'text'], ['schema', 'Schema', 'text'], ['description', 'Description', 'markdown'], ['constraints', 'Constraints', 'structured'], ['indexes', 'Indexes', 'structured']],
    ports: data => erdTableDataSchema.parse(data).columns.map(column => column.id),
  },
  'api-endpoint': {
    ...docs, name: 'API Endpoint', accent: '#8fc9b0',
    schema: z.strictObject({
      method: name.regex(/^[!#$%&'*+.^_\x60|~0-9A-Za-z-]+$/), path: name, description: detail,
      authentication: detail, pathParameters: z.array(apiParameterSchema).max(200).optional(),
      queryParameters: z.array(apiParameterSchema).max(200).optional(), requestBody: z.json().optional(),
      responses: z.array(apiResponseSchema).max(200).optional(),
    }),
    defaults: () => ({ method: 'GET', path: '/' }),
    fields: [
      ['method', 'Method', 'text'], ['path', 'Path', 'text'], ['description', 'Description', 'markdown'],
      ['authentication', 'Authentication', 'text'], ['pathParameters', 'Path parameters', 'structured'],
      ['queryParameters', 'Query parameters', 'structured'], ['requestBody', 'Request body (JSON or text)', 'structured'],
      ['responses', 'Responses', 'structured'],
    ],
  },
  custom: {
    name: 'Custom', category: 'Custom', accent: '#c8ad84', version: 1, minWidth: 270,
    schema: customDataSchema,
    defaults: () => ({
      title: 'Custom object',
      template: {
        id: 'custom-card', version: 1, name: 'Custom object', category: 'Custom',
        appearance: { layout: 'card' }, fields: [],
      },
      values: {},
    }),
    fields: [['title', 'Title', 'text']],
  },
  legend: {
    name: 'Legend', category: 'Documentation', accent: '#94a3b8', version: 1, minWidth: 340,
    schema: legendDataSchema,
    defaults: () => ({
      title: 'Legend',
      description: 'Visual notation & connection key',
      columns: 2,
      items: [
        { id: 'leg-service', kind: 'shape', shape: 'rounded-rectangle', label: 'Service / Component', description: 'Application container', color: '#182922', borderColor: '#74b986' },
        { id: 'leg-datastore', kind: 'shape', shape: 'cylinder', label: 'Data Store', description: 'Database / Cache', color: '#1a232e', borderColor: '#8ab8be' },
        { id: 'leg-boundary', kind: 'container', label: 'System Boundary', description: 'Logical zone / layer', color: '#13161e', borderColor: '#52525b', pattern: 'dashed' },
        { id: 'leg-sync', kind: 'connector', label: 'Synchronous Call', description: 'HTTPS / gRPC / SQL', color: '#6f9fd8', pattern: 'solid', startMarker: 'none', endMarker: 'filled-arrow' },
        { id: 'leg-async', kind: 'connector', label: 'Async Event / Stream', description: 'Kafka / WSS / Push', color: '#d4a85a', pattern: 'dashed', startMarker: 'none', endMarker: 'filled-arrow' },
      ],
    }),
    fields: [...commonFields, ['columns', 'Columns (1-8)', 'number']],
  },
} satisfies Record<string, Definition>

export type SemanticType = keyof typeof semanticDefinitions
export const semanticTypes = Object.keys(semanticDefinitions) as SemanticType[]
export const semanticTypeSchema = z.enum(semanticTypes)
export const semanticDataSchema: z.ZodType<SemanticData> = z.record(z.string(), z.json())

export function semanticDefinition(type: SemanticType): Definition {
  return semanticDefinitions[type]
}

export function migrateSemanticEntity(input: unknown): unknown {
  if (!input || typeof input !== 'object' || !('kind' in input) || input.kind !== 'semantic' ||
      !('semanticType' in input) || !('schemaVersion' in input) || !('data' in input)) return input
  const type = semanticTypeSchema.safeParse(input.semanticType)
  const version = z.number().int().positive().safeParse(input.schemaVersion)
  if (!type.success || !version.success) return input
  const definition = semanticDefinition(type.data)
  let schemaVersion = version.data
  let data = input.data
  while (schemaVersion < definition.version) {
    const migration = definition.migrations?.[schemaVersion]
    if (!migration) return input
    data = migration(data)
    schemaVersion++
  }
  return schemaVersion === version.data ? input : { ...input, schemaVersion, data }
}

export function validateSemanticPayload(
  input: { semanticType: SemanticType; schemaVersion: number; data: SemanticData },
  ctx: z.RefinementCtx,
) {
  const definition = semanticDefinition(input.semanticType)
  if (input.schemaVersion !== definition.version) {
    ctx.addIssue({ code: 'custom', path: ['schemaVersion'], message: 'Unsupported semantic schema version' })
    return
  }
  const result = definition.schema.safeParse(input.data)
  if (!result.success) {
    for (const issue of result.error.issues) ctx.addIssue({ code: 'custom', path: ['data', ...issue.path], message: issue.message })
  }
}

export function semanticTitle(type: SemanticType, data: SemanticData): string {
  if (type === 'api-endpoint') return `${data.method ?? ''} ${data.path ?? ''}`.trim()
  return String(data.title ?? data.name ?? '')
}

export function semanticCapabilities() {
  return semanticTypes.map(type => {
    const definition = semanticDefinition(type)
    return {
      type, name: definition.name, category: definition.category, schemaVersion: definition.version,
      dataSchema: z.toJSONSchema(definition.schema), columnPorts: !!definition.ports,
      presentation: ['compact', 'standard', 'expanded'],
    }
  })
}
