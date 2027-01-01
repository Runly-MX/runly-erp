import test from 'node:test'
import assert from 'node:assert/strict'
import { RME3_ENGINE_CONTRACT, RME3_FEATURES } from '../contracts.js'
import { FIELD_TYPES } from '../constants.js'

test('the engine contract declares versioned features and the expression language', () => {
  assert.deepEqual(Object.keys(RME3_FEATURES).sort(), ['actions', 'automationRefs', 'capabilityRegistry', 'checks', 'customEvents', 'entityIntelligence', 'expressions', 'formulas', 'homeQueries', 'homeSearch', 'homeWidgetPulse', 'listDesign', 'pages', 'rollups', 'uniqueConstraints'])
  assert.equal(RME3_FEATURES.entityIntelligence, 1)
  assert.ok(Object.values(RME3_FEATURES).every((version) => Number.isInteger(version) && version >= 1))
  assert.ok(RME3_ENGINE_CONTRACT.fieldTypes.includes(FIELD_TYPES.FORMULA) && RME3_ENGINE_CONTRACT.fieldTypes.includes(FIELD_TYPES.ROLLUP))
  const language = RME3_ENGINE_CONTRACT.expressionLanguage
  assert.equal(language.version, 1)
  assert.ok(['IF', 'ROUND', 'DAYS_BETWEEN'].every((name) => language.functions.includes(name.toLowerCase())))
  assert.equal(language.limits.maxSteps, 1000)
  assert.ok(language.errorCodes.includes('EXPR_CYCLE'))
})
