// No filesystem, ZIP implementation, Node crypto or ERP application imports.
export * from './definition.js'
export { assignFieldIds, uuidv7 } from './field-ids.js'
export { EXTERNAL_RELATION_TARGETS, externalTarget, connectionTarget } from './external-relations.js'
export { DEFINITION_FILE, EXTENSIONS_MAX_BYTES, hasExtensions, isExtensionFilePath } from './extensions.js'
export * from './contracts.js'
export { requiredFeatures, featureGaps, FEATURE_REMEDIES } from './features.js'
export { AUTOMATIC_ARGS, AUTOMATION_ARG_SOURCES, CONDITION_OPS, MAX_AUTOMATIONS, MAX_CONDITIONS, MAX_STEPS, RECORD_TRIGGER_ON, automationEvents, automationDateSources, automationServiceKeys, automationServices, conditionsOf, stepsOf, validateSystemAutomation, MAX_WEBHOOK_FIELDS, WEBHOOK_FIELD_KEY, UI_LAYOUTS, stepOutputKeys, isDelayStep, isHttpStep, isApprovalStep, isBranchStep, branchLanes, laneOwner, MAX_BRANCHES, isServiceStep, isPauseStep, DELAY_UNITS, MAX_DELAYS, MAX_APPROVERS, HTTP_METHODS, SCHEDULE_EVERY, isLoopStep, isRecordRead, isSearchService, loopItemKeys, serviceStepsOf, MAX_LOOP_ACTIONS, MAX_LOOP_ITEMS } from './automations.js'
export { previewAutomation } from './automations-preview.js'
export { SERVICE_CONTRACTS } from '@runly/module-engine/contracts'

export { inboundRelations, onDisableOf, resolveLabelField, isSameModuleRelation, validateRelations } from './relations.js'
export { LIST_ALERT_CONDITIONS, LIST_ALERT_TONES, isListSortableField, LIST_MAX_ALERTS, LIST_MAX_DUE_DAYS, LIST_MAX_FACTS, listAlertConditions, resolveEntityList, suggestEntityList, LIST_FORMATS, LIST_MAX_COLUMNS, LIST_MAX_FILTERS, LIST_SORT_SYSTEM_FIELDS, LIST_VIEW_MODES, isListImageField, listFormatOptions } from './list-config.js'
export {
  ACTION_VERSION, ACTION_PLACEMENTS, ACTION_VARIANTS, ACTION_ICON_NAMES, BUSINESS_OPS, PRESENTATION_OPS, PARAM_TYPES, CONTEXT_NAMES,
  MAX_ACTIONS, MAX_STEPS as MAX_ACTION_STEPS, MAX_PARAMS, MAX_BULK, DEFAULT_BULK, actionKind, contextTypes, parseTemplate, requiredPermissions, validateEntityActions,
} from './actions.js'
export { validatePageView, normalizePageView } from './pages.js'
export { diffDefinitions, IMPACT_ORDER, DIFF_VERSION } from './semantic-diff.js'
