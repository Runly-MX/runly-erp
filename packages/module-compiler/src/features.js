// Which engine features a ModuleDefinition needs, and which of them a toolchain lacks.
// A toolchain declares what it supports in RME3_ENGINE_CONTRACT.features ({ name: version }).
// Consumers (Developer Hub validate/import/install, MCP, Marketplace) compare instead of letting a
// generic compile error say "unsupported type": the gap names the feature, the place and the remedy.
import { LIST_DESIGN_KEYS } from './list-config.js'

export const FEATURE_REMEDIES = Object.freeze({
  entityIntelligence: 'Actualiza el motor de la instancia para ejecutar consultas y operaciones de entidad certificadas; los módulos antiguos conservan sus rutas anteriores.',
  expressions: 'Actualiza el toolchain del ERP o quita las expresiones.',
  customEvents: 'Quita customEvents y los pasos emit, o usa un toolchain con customEvents.',
  automationRefs: 'Quita las referencias steps.<id>, las condiciones por expresión y los disparadores de acción, o usa un toolchain con automationRefs.',
  formulas: 'Quita los campos calculados (formula) o usa un toolchain con formulas.',
  rollups: 'Quita los campos de resumen (rollup) o usa un toolchain con rollups.',
  uniqueConstraints: 'Quita entities[].uniques o usa un toolchain con uniqueConstraints.',
  checks: 'Quita entities[].checks o usa un toolchain con checks.',
  pages: 'Quita las vistas COMPOSED (páginas compuestas) o usa un toolchain con pages.',
  actions: 'Quita entities[].actions o usa un toolchain con actions.',
  homeSearch: 'Quita homeSearch o usa un toolchain con homeSearch.',
  homeWidgetPulse: 'Quita pulse de homeWidgets o usa un toolchain con homeWidgetPulse.',
  listDesign: 'Quita counters, folders, card y alerts de entities[].list o usa un toolchain con listDesign.',
  homeQueries: 'Quita homeQueries o usa un toolchain con homeQueries.',
})

// [{ feature, path, version }] in definition order.
export function requiredFeatures(definition) {
  const needs = []
  const add = (feature, path) => needs.push({ feature, path, version: 1 })
  if (definition?.entities?.length) add('entityIntelligence', 'entities')
  ;(definition?.entities ?? []).forEach((entity, entityIndex) => {
    const base = `entities[${entityIndex}]`
    ;(entity.fields ?? []).forEach((field, fieldIndex) => {
      const path = `${base}.fields[${fieldIndex}]`
      if (field.type === 'formula') { add('formulas', path); add('expressions', path) }
      if (field.type === 'rollup') add('rollups', path)
    })
    if (LIST_DESIGN_KEYS.some((key) => entity.list?.[key] !== undefined)) add('listDesign', `${base}.list`)
    if (entity.uniques?.length) add('uniqueConstraints', `${base}.uniques`)
    if (entity.checks?.length) { add('checks', `${base}.checks`); add('expressions', `${base}.checks`) }
    if (entity.actions?.length) { add('actions', `${base}.actions`); add('expressions', `${base}.actions`) }
    ;(entity.actions ?? []).forEach((action, i) => { if ((action.steps ?? []).some((step) => step?.op === 'emit')) add('customEvents', `${base}.actions[${i}]`) })
  })
  ;(definition?.views ?? []).forEach((view, i) => { if (view?.kind === 'COMPOSED') { add('pages', `views[${i}]`); if (JSON.stringify(view.schema ?? view).includes('"when"')) add('expressions', `views[${i}]`) } })
  if (definition?.customEvents?.length) add('customEvents', 'customEvents')
  if (definition?.homeSearch) add('homeSearch', 'homeSearch')
  if (definition?.homeQueries?.length) add('homeQueries', 'homeQueries')
  ;(definition?.homeWidgets ?? []).forEach((widget, i) => { if (widget?.pulse) add('homeWidgetPulse', `homeWidgets[${i}].pulse`) })
  ;(definition?.automations ?? []).forEach((automation, i) => {
    const steps = automation.steps ?? []
    const usesRefs = automation.trigger?.type === 'action' || steps.some((step) => step?.id !== undefined || JSON.stringify(step).includes('"ref"') || JSON.stringify(step.when ?? null).includes('expression'))
    if (usesRefs) { add('automationRefs', `automations[${i}]`); add('expressions', `automations[${i}]`) }
  })
  return needs
}

// Gaps against `available` ({ feature: version }); a missing key or a lower version is a gap.
export function featureGaps(definition, available = {}) {
  const seen = new Set()
  const gaps = []
  for (const need of requiredFeatures(definition)) {
    if ((available?.[need.feature] ?? 0) >= need.version) continue
    const key = `${need.feature}:${need.path}`
    if (seen.has(key)) continue
    seen.add(key)
    gaps.push({
      path: need.path, code: 'TOOLCHAIN_FEATURE_MISSING', severity: 'error', feature: need.feature, requiredVersion: need.version,
      availableVersion: available?.[need.feature] ?? null,
      message: `Este módulo usa «${need.feature}» (v${need.version}) en ${need.path}, que el toolchain no incluye. ${FEATURE_REMEDIES[need.feature] ?? ''}`.trim(),
    })
  }
  return gaps
}
