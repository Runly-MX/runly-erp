import { BLUEPRINT_KINDS, FIELD_TYPES, MODULE_KINDS } from './constants.js'
import { EVENT_CATALOG } from './event-catalog.js'
import { EXPRESSION_LIMITS, OPS as EXPRESSION_OPS, EXPRESSION_TYPES, EXPRESSION_VERSION } from './expressions.js'

export const RME3_CONTRACT_VERSION = 1
export const RME3_ENGINE_VERSION = '0.1.0'
// Shared metadata only. Handlers remain inside the ERP API.
export { SERVICE_CONTRACTS, SERVICE_KEYS, IDEMPOTENCY_ARG, validateServiceArgs } from './service-contracts.js'
export { CAPABILITY_VERSION, capabilityDescriptor, capabilityEffects, listCapabilityDescriptors } from './service-contracts.js'
export { createServiceSimulator, SimulatedServiceError } from './service-simulator.js'
export { EVENT_CATALOG } from './event-catalog.js'
export { DATE_SOURCES, MAX_DATE_OFFSET_DAYS, MAX_DATE_RECORDS } from './date-sources.js'
// Derived from the catalog (labels and payload keys); see event-catalog.js for the data each event carries.
export const DOMAIN_EVENTS = Object.freeze(Object.fromEntries(Object.entries(EVENT_CATALOG).map(([key, entry]) => [key, entry.label])))
export const DOMAIN_EVENT_PAYLOADS = Object.freeze(Object.fromEntries(Object.entries(EVENT_CATALOG).map(([key, entry]) => [key, Object.freeze(entry.fields.map((item) => item.key))])))

// What this engine can compile and run, by capability and version. A toolchain that lacks a key
// (or has a lower version) must reject definitions that use it instead of ignoring them.
export const RME3_FEATURES = Object.freeze({ expressions: 1, formulas: 1, rollups: 1, uniqueConstraints: 1, checks: 1, actions: 1, automationRefs: 1, capabilityRegistry: 1, customEvents: 1, pages: 1, homeSearch: 1, homeWidgetPulse: 1, homeQueries: 1, entityIntelligence: 1, listDesign: 1 })

export const RME3_ENGINE_CONTRACT = Object.freeze({
  schemaVersion: RME3_CONTRACT_VERSION,
  engineVersion: RME3_ENGINE_VERSION,
  declarationFormat: 'rme3-js-literals-v1',
  fieldTypes: Object.freeze(Object.values(FIELD_TYPES)),
  features: RME3_FEATURES,
  expressionLanguage: Object.freeze({
    version: EXPRESSION_VERSION, types: EXPRESSION_TYPES, functions: Object.freeze(Object.keys(EXPRESSION_OPS)),
    limits: EXPRESSION_LIMITS, errorCodes: Object.freeze(['EXPR_SYNTAX', 'EXPR_UNKNOWN_FUNCTION', 'EXPR_UNKNOWN_FIELD', 'EXPR_ARITY', 'EXPR_TYPE', 'EXPR_LIMIT', 'EXPR_INVALID_NODE', 'EXPR_CYCLE', 'EXPR_RESULT_TYPE', 'EXPR_RESULT_MISMATCH', 'EXPR_FIELD_TYPE', 'EXPR_MISSING']),
  }),
  blueprintKinds: Object.freeze(Object.values(BLUEPRINT_KINDS)),
  moduleKinds: Object.freeze(Object.values(MODULE_KINDS)),
  legacyAlias: '@atlas/module-engine',
})

export { isEmpty, matches, evaluateTree, render, sourceValue, buildArgs, clip, safe, runSteps, runEntry, execute } from './automation-runtime.js'
