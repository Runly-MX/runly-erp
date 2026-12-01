import { moduleSlug } from './helpers.js'

const FIELD_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function generateModel(config, entity) {
  const slug = moduleSlug(config.key)
  const table = `${slug}_${entity.name}`
  const modelKey = `${slug}.${entity.name}`
  const companyScoped = entity.companyScoped !== false
  const softDelete = entity.softDelete !== false

  const fieldLines = entity.fields
    .map((f) => fieldToDefineModelField(f, slug))
    .join('\n')

  const indexLines = buildDefaultIndexes(entity, companyScoped) + buildComputedLines(entity)

  return `import { defineModel } from '@runly/module-engine'

export default defineModel({
  key: '${entity.name}',
  name: '${modelKey}',
  label: '${entity.label}',
  tableName: '${table}',
  companyScoped: ${companyScoped},
  softDelete: ${softDelete},
  fields: [
${fieldLines}
  ],${indexLines}
})
`
}

function fieldToDefineModelField(field, slug) {
  const parts = [
    ...(FIELD_ID_RE.test(field.fieldId ?? '') ? [`    id: '${field.fieldId}'`] : []),
    `    name: '${field.name}'`, `    type: '${field.type}'`, `    label: '${field.label || field.name}'`,
  ]
  if (field.required) parts.push('    required: true')
  if (field.searchable === true) parts.push('    searchable: true')
  if (field.maxLength) parts.push(`    maxLength: ${field.maxLength}`)
  if (field.default !== undefined) {
    // JSON.stringify is a safe JS literal for strings too: a raw '…' let a
    // Builder default close the quote and run code when the model is imported.
    parts.push(`    default: ${JSON.stringify(field.default)}`)
  }
  if (Array.isArray(field.options) && field.options.length > 0) {
    const opts = field.options.map((o) => JSON.stringify(o)).join(', ')
    parts.push(`    options: [${opts}]`)
  }
  if (field.relatedModel) parts.push(`    relatedModel: '${field.relatedModel}'`)
  if (field.type === 'formula') {
    parts.push(`    resultType: ${JSON.stringify(field.resultType)}`, `    formula: ${JSON.stringify(field.formula)}`)
  }
  if (field.type === 'rollup') {
    const { entity: child, ...rest } = field.rollup
    parts.push(`    rollup: ${JSON.stringify({ ...rest, table: `${slug}_${child}` })}`)
  }

  return '  {\n' + parts.map((p) => '  ' + p).join(',\n') + ',\n  },'
}

// Declarative constraints and rules travel with the model (unique indexes are generated from them).
function buildComputedLines(entity) {
  const lines = []
  if (entity.uniques?.length) lines.push(`
  uniques: ${JSON.stringify(entity.uniques)},`)
  if (entity.checks?.length) lines.push(`
  validations: ${JSON.stringify(entity.checks.map((check) => ({ key: check.key, message: check.message, tree: check.tree })))},`)
  return lines.join('')
}

function buildDefaultIndexes(entity, companyScoped) {
  if (!companyScoped) return ''

  const requiredFields = entity.fields.filter((f) => f.required && f.type !== 'relation' && f.type !== 'file')
  const indexEntries = []

  if (requiredFields.length > 0) {
    const first = requiredFields[0]
    indexEntries.push(`    { fields: ['company_id', '${first.name}'], unique: false },`)
  }

  const selectFields = entity.fields.filter((f) => f.type === 'select')
  for (const sf of selectFields) {
    indexEntries.push(`    { fields: ['company_id', '${sf.name}'] },`)
  }

  if (indexEntries.length === 0) return ''

  return `
  indexes: [
${indexEntries.join('\n')}
  ],`
}
