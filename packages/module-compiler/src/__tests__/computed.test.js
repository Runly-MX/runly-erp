import test from 'node:test'
import assert from 'node:assert/strict'
import { compileModule, validateModuleDefinition } from '../index.js'

import { compras, field } from './fixtures/compras-demo.js'
const errorsOf = (definition) => validateModuleDefinition(definition).errors.map((e) => e.code)

test('a definition with formulas, unique and checks compiles and normalizes the formula tree', () => {
  const compiled = compileModule(compras())
  const paths = compiled.files.map((f) => f.path)
  assert.ok(paths.includes('api/orden-computed.js'))
  const total = compiled.definition.entities[0].fields.find((f) => f.key === 'total')
  assert.equal(total.formula.version, 1)
  assert.equal(total.formula.tree.op, 'round')
  const model = compiled.files.find((f) => f.path === 'models/orden.model.js').content
  assert.match(model, /resultType: "number"/)
  assert.match(model, /uniques: \[\{"name":"folio"/)
  assert.match(model, /validations: \[/)
  const validators = compiled.files.find((f) => f.path === 'validators/orden.validators.js').content
  assert.doesNotMatch(validators, /subtotal|total:/, 'clients cannot write computed fields')
  const service = compiled.files.find((f) => f.path === 'api/orden-service.js').content
  assert.match(service, /applyComputed\(null, data\)/)
  assert.match(service, /FOR UPDATE/)
  const form = compiled.files.find((f) => f.path === 'views/orden.form.js').content
  assert.doesNotMatch(form, /subtotal/)
  const table = compiled.files.find((f) => f.path === 'views/orden.table.js').content
  assert.match(table, /field: 'subtotal'[^\n]*type: 'currency'/)
})

test('definitions without computed data compile exactly as before (no computed module)', () => {
  const plain = compras({ uniques: undefined, checks: undefined })
  plain.entities[0].fields = plain.entities[0].fields.filter((f) => f.type !== 'formula')
  const compiled = compileModule(plain)
  assert.ok(!compiled.files.some((f) => f.path.endsWith('-computed.js')))
  assert.doesNotMatch(compiled.files.find((f) => f.path === 'api/orden-service.js').content, /applyComputed/)
})

test('invalid formulas are rejected with structured diagnostics', () => {
  const withField = (f) => compras({ fields: [field('cantidad', 'number'), field('nombre', 'text'), ...f], uniques: undefined, checks: undefined })
  assert.deepEqual(errorsOf(withField([field('x', 'formula', { resultType: 'number', expression: 'cantidad +' })])), ['EXPR_SYNTAX'])
  assert.deepEqual(errorsOf(withField([field('x', 'formula', { resultType: 'number', expression: 'borrado * 2' })])), ['EXPR_UNKNOWN_FIELD'])
  assert.deepEqual(errorsOf(withField([field('x', 'formula', { resultType: 'number', expression: 'nombre' })])), ['EXPR_RESULT_MISMATCH'])
  assert.deepEqual(errorsOf(withField([field('x', 'formula', { expression: 'cantidad' })])), ['EXPR_RESULT_TYPE'])
  assert.ok(errorsOf(withField([field('a', 'formula', { resultType: 'number', expression: 'b + 1' }), field('b', 'formula', { resultType: 'number', expression: 'a + 1' })])).includes('EXPR_CYCLE'))
  assert.ok(errorsOf(withField([field('x', 'formula', { resultType: 'number', expression: 'cantidad', required: true })])).includes('FORMULA_NOT_REQUIRED'))
})

test('unique constraints and checks are validated against the entity', () => {
  assert.ok(errorsOf(compras({ uniques: [{ name: 'u', fields: ['no_existe'] }] })).includes('INVALID_UNIQUE'))
  assert.ok(errorsOf(compras({ uniques: [{ name: 'u', fields: ['subtotal'] }] })).includes('INVALID_UNIQUE'))
  assert.ok(errorsOf(compras({ uniques: [{ name: 'Bad Name', fields: ['folio'] }] })).includes('INVALID_UNIQUE'))
  assert.ok(errorsOf(compras({ checks: [{ key: 'c', expression: 'cantidad + 1', message: 'x' }] })).includes('CHECK_NOT_BOOLEAN'))
  assert.ok(errorsOf(compras({ checks: [{ key: 'c', expression: 'cantidad >= 0', message: '' }] })).includes('INVALID_CHECK_MESSAGE'))
  assert.ok(errorsOf(compras({ checks: [{ key: 'c', expression: 'zzz >= 0', message: 'm' }] })).includes('EXPR_UNKNOWN_FIELD'))
})

test('a formula result can be used by dashboards as the numeric value it holds', () => {
  const definition = compras()
  definition.views = [{ key: 'compras.dash', kind: 'DASHBOARD', title: 'Resumen', widgets: [{ key: 'w', type: 'metric', title: 'Total', source: { entity: 'orden', aggregate: 'sum', aggregateField: 'total' } }] }]
  const result = validateModuleDefinition(definition)
  assert.ok(!result.errors.some((e) => e.code === 'AGGREGATE_TYPE_MISMATCH'), JSON.stringify(result.errors))
})

test('a validation rule cannot read a restricted derived value (the error would reveal it)', () => {
  const definition = {
    schemaVersion: 1, key: 'custom.rdemo', name: 'R', version: '1.0.0', icon: 'Package', color: '#2563EB', pwa: { shortName: 'R', startPath: '/x' },
    entities: [
      { key: 'proyecto', label: 'Proyecto', pluralLabel: 'P', fields: [field('nombre', 'text'), field('horas', 'rollup', { rollup: { entity: 'tarea', field: 'proyecto', aggregate: 'sum', source: 'h' } }), field('doble', 'formula', { resultType: 'number', expression: 'horas * 2' })],
        checks: [{ key: 'a', expression: 'horas < 100', message: 'm' }, { key: 'b', expression: 'doble < 100', message: 'm' }] },
      { key: 'tarea', label: 'Tarea', pluralLabel: 'T', fields: [field('h', 'decimal'), field('proyecto', 'relation', { targetEntity: 'proyecto' })] },
    ],
  }
  assert.deepEqual(errorsOf(definition), ['CHECK_READS_RESTRICTED', 'CHECK_READS_RESTRICTED'])
})

test('feature gaps name the feature, the place and the remedy; the manifest declares what it requires', async () => {
  const { featureGaps, requiredFeatures } = await import('../features.js')
  const { validateManifest } = await import('@runly/module-engine')
  const definition = compras()
  assert.deepEqual([...new Set(requiredFeatures(definition).map((n) => n.feature))].sort(), ['checks', 'entityIntelligence', 'expressions', 'formulas', 'uniqueConstraints'])
  const gaps = featureGaps(definition, {})
  assert.ok(gaps.every((gap) => gap.code === 'TOOLCHAIN_FEATURE_MISSING' && gap.path && gap.message.includes(gap.feature)))
  assert.ok(gaps.some((gap) => gap.path === 'entities[0].fields[4]' && gap.feature === 'formulas'))
  assert.deepEqual(featureGaps(definition, { expressions: 1, formulas: 1, uniqueConstraints: 1, checks: 1, entityIntelligence: 1 }), [])
  assert.equal(featureGaps(definition, { expressions: 1, formulas: 1, uniqueConstraints: 1, checks: 0, entityIntelligence: 1 })[0].feature, 'checks')

  const manifest = compileModule(definition).files.find((f) => f.path === 'module.manifest.js').content
  assert.match(manifest, /requires: \{ engineFeatures: \{[^}]*"formulas":1/)
  const plain = compileModule(compras({ uniques: undefined, checks: undefined, fields: [field('folio', 'text')] })).files.find((f) => f.path === 'module.manifest.js').content
  assert.match(plain, /requires: \{ engineFeatures: \{"entityIntelligence":1\}/)

  const base = { key: 'custom.x', name: 'X', version: '1.0.0', kind: 'FEATURE', icon: 'Package', color: '#2563EB', pwa: { shortName: 'X', startPath: '/x' }, dependencies: [], models: [], views: [], permissions: [], navigation: [] }
  assert.equal(validateManifest({ ...base, requires: { engineFeatures: { formulas: 1 } } }).valid, true)
  const future = validateManifest({ ...base, requires: { engineFeatures: { formulas: 2, timeTravel: 1 } } })
  assert.equal(future.valid, false)
  assert.ok(future.errors.every((message) => message.startsWith('MODULE_REQUIRES_NEWER_RUNTIME')))
})
