import { customTemplateSchema, type SemanticData, type SemanticType } from './registry.ts'

export function remapSemanticReferences(type: SemanticType, data: SemanticData, remap: (id: string) => string): SemanticData {
  if (type === 'document' && Array.isArray(data.references)) {
    return { ...data, references: data.references.map(id => remap(String(id))) }
  }
  if (type === 'custom') {
    const template = customTemplateSchema.parse(data.template)
    const values = { ...data.values as SemanticData }
    for (const field of template.fields) {
      const value = values[field.id]
      if (field.type === 'entity-reference' && typeof value === 'string') values[field.id] = remap(value)
    }
    return { ...data, values }
  }
  return data
}
