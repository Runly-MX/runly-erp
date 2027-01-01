import { moduleSlug, permKey, toKebab } from './helpers.js'
import { entityFilePaths, fileFieldProps, generateLayoutDetailView, generateLayoutFormView, getDetailTypeHint, mapFormFieldType, relationLabelField } from './layout-views.js'
import { isSameModuleRelation } from '../relations.js'
import { isExternalRelation } from '../external-relations.js'
import { displayType, isComputed } from '../computed.js'
import { hasActions } from './actions-module.js'
import { buildListSchema, listSchemaExtras, recordHeaderSpec, selectOptions } from './list-view.js'
import { intelligenceDefinition } from './intelligence.js'

// One column per line with literal keys: the same text the table file always had.
function columnSource({ field, label, sortable, primary, type, ...rest }) {
  const parts = [`field: '${field}'`, `label: '${label}'`]
  if (sortable !== undefined) parts.push(`sortable: ${sortable}`)
  if (primary) parts.push('primary: true')
  if (type) parts.push(`type: '${type}'`)
  for (const [key, value] of Object.entries(rest)) parts.push(`${key}: ${typeof value === 'string' ? `'${value}'` : JSON.stringify(value)}`)
  return `      { ${parts.join(', ')} },`
}

export function generateTableView(config, entity) {
  const schema = buildListSchema(config, entity)
  const slug = moduleSlug(config.key)
  const columns = schema.columns.map(columnSource).join('\n')
  const extras = Object.entries(listSchemaExtras(config, entity)).map(([key, value]) => `    ${key}: ${JSON.stringify(value)},\n`).join('')

  return `import { defineView } from '@runly/module-engine'

export default defineView({
  key: '${slug}.${entity.name}.table',
  kind: 'TABLE',
  version: '0.1.0',
  schema: {
    entity: '${entity.name}',
    intelligenceRevision: '${intelligenceDefinition(config, entity).installedRevision}',
    component: 'RunlyTable',
    apiPath: '${schema.apiPath}',
    searchable: true,
    searchPlaceholder: '${schema.searchPlaceholder}',
${hasActions(entity) ? '    entityActions: true,\n' : ''}${extras}    columns: [
${columns}
    ],
    actions: [
      { label: 'Crear ${entity.label.toLowerCase()}', permission: '${permKey(slug, entity.name, 'create')}', variant: 'primary' },
    ],
    rowActions: [
      { label: 'Ver detalle', permission: '${permKey(slug, entity.name, 'read')}' },
      { label: 'Editar',      permission: '${permKey(slug, entity.name, 'update')}' },
      { label: 'Desactivar',  permission: '${permKey(slug, entity.name, 'delete')}' },
    ],
    emptyState: {
      message: '${schema.emptyState.message}',
    },
  },
})
`
}

export function generateFormView(config, entity) {
  const layoutView = generateLayoutFormView(config, entity)
  if (layoutView) return layoutView
  const slug = moduleSlug(config.key)
  const apiPath = `/${slug}/${entity.name}s`
  const viewKey = `${slug}.${entity.name}.form`

  const fields = entity.fields
    .filter((f) => !isComputed(f))
    .map((f) => {
      const lines = [
        `        field: '${f.name}'`,
        `        label: '${f.label || f.name}'`,
        `        type: '${mapFormFieldType(f.type)}'`,
      ]
      if (f.required) lines.push('        required: true')
      if (f.type === 'select' && Array.isArray(f.options)) {
        const opts = selectOptions(f).map((o) => JSON.stringify(o)).join(', ')
        lines.push(`        options: [${opts}]`)
      }
      if (isExternalRelation(f)) {
        lines.push(`        relation: { apiPath: '/relation-targets/${f.targetExternal}/search', labelField: 'title', valueField: 'id', clearable: true }`)
      } else if (f.type === 'relation') {
        lines.push(`        relation: { apiPath: '/${slug}/${f.relatedModel ? f.relatedModel.split('.').pop() + 's' : f.name + 's'}', labelField: '${isSameModuleRelation(f) ? relationLabelField(config, f) : 'name'}', clearable: true }`)
      }
      if (f.type === 'file') {
        for (const [prop, value] of Object.entries(fileFieldProps(config, entity, f))) lines.push(`        ${prop}: ${JSON.stringify(value)}`)
      }
      return '      {\n' + lines.map((l) => '    ' + l + ',').join('\n') + '\n      },'
    })
    .join('\n')

  return `import { defineView } from '@runly/module-engine'

export default defineView({
  key: '${viewKey}',
  kind: 'FORM',
  version: '0.1.0',
  schema: {
    entity: '${entity.name}',
    component: 'RunlyForm',
    apiPath: '${apiPath}',
    sections: [
      {
        label: '${entity.label}',
        fields: [
${fields}
        ],
      },
    ],
    submitLabel: 'Guardar ${entity.label.toLowerCase()}',
    cancelLabel: 'Cancelar',
  },
})
`
}

export function generateDetailView(config, entity) {
  const layoutView = generateLayoutDetailView(config, entity)
  if (layoutView) return layoutView
  const slug = moduleSlug(config.key)
  const apiPath = `/${slug}/${entity.name}s`
  const viewKey = `${slug}.${entity.name}.detail`
  const header = Object.entries(recordHeaderSpec(config, entity)).map(([key, value]) => `    ${key}: ${JSON.stringify(value)},\n`).join('')

  const fields = entity.fields
    .map((f) => {
      const typeHint = getDetailTypeHint(displayType(f))
      const base = `      { field: '${f.name}', label: '${f.label || f.name}'`
      if (isSameModuleRelation(f)) return `      { field: '${f.name}__label', label: '${f.label || f.name}' },`
      if (isExternalRelation(f)) return `      { field: '${f.name}__label', label: '${f.label || f.name}', type: 'external-link', urlField: '${f.name}__url' },`
      if (f.type === 'file') return base + `, type: 'file-asset', accept: '${f.accept ?? 'any'}', signedUrlPath: '${entityFilePaths(config, entity).signedUrlPath}' },`
      if (f.type === 'select' && Array.isArray(f.options)) return base + `, type: 'select', options: ${JSON.stringify(selectOptions(f))} },`
      return typeHint ? base + `, type: '${typeHint}' },` : base + ' },'
    })
    .join('\n')

  return `import { defineView } from '@runly/module-engine'

export default defineView({
  key: '${viewKey}',
  kind: 'DETAIL',
  version: '0.1.0',
  schema: {
    entity: '${entity.name}',
    component: 'RunlyDetail',
    apiPath: '${apiPath}',
${header}    sections: [
      {
        label: '${entity.label}',
        columns: 2,
        fields: [
${fields}
        ],
      },
      { id: 'audit', type: 'audit', label: 'Historial de cambios', icon: 'History', audit: { entityType: '${slug}.${entity.name}' } },
    ],
    actions: [
      { label: 'Editar',     permission: '${permKey(slug, entity.name, 'update')}' },
      { label: 'Desactivar', permission: '${permKey(slug, entity.name, 'delete')}' },
    ],
  },
})
`
}

export function generatePageView(config, entity) {
  const slug = moduleSlug(config.key)
  const pageKey = `${slug}.${entity.name}.page`
  const tableKey = `${slug}.${entity.name}.table`
  const path = `/app/m/${config.key}/${slug}-${toKebab(entity.name)}s`
  const labelPlural = entity.labelPlural || entity.label + 's'

  return `import { definePage } from '@runly/module-engine'

export default definePage({
  key: '${pageKey}',
  path: '${path}',
  title: '${labelPlural}',
  layout: 'main',
  view: '${tableKey}',
})
`
}
