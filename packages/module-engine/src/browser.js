// Browser declarations and validators: no Node builtins or ERP core.

export { ModuleEngineError }             from './errors.js'
export { validateAiManifest,
         isIdentifyingAiField }          from './ai-manifest.js'
export { validatePublicResources,
         findPublicResource,
         PUBLIC_RESOURCE_MODES }         from './public-resources-manifest.js'
export { defineRunlyModule,
         // Kept for the @atlas/* package-scope compatibility system (vite.config.js):
         // a custom RME3 module authored against the old @atlas/module-engine import
         // must still find this exact export.
         defineRunlyModule as defineAtlasModule,
         validateManifest,
         validateModulePwaIdentity }     from './define-module.js'
export { defineModel,
         validateModel }                 from './define-model.js'
export { validateHomeSearch,
         sanitizeHomeSearch,
         HOME_SEARCH_LIMITS,
         RESERVED_COMMAND_NAMES }        from './manifest-home-search.js'
export { validateHomeQueries, homeQueryProblems, HOME_QUERIES_LIMITS } from './manifest-home-queries.js'
export { FIELD_TYPES }                   from './constants.js'
export { defineView,
         validateView }                  from './define-view.js'
export { validateDashboardSchema, DASHBOARD_WIDGET_TYPES, DASHBOARD_CHART_TYPES,
         DASHBOARD_AGGREGATES, DASHBOARD_FILTER_OPERATORS, DASHBOARD_MAX_WIDGETS,
         DASHBOARD_DEFAULT_LIST_LIMIT, DASHBOARD_MAX_LIST_LIMIT } from './dashboard-schema.js'
export { DATA_VIEW_FILTER_OPERATORS, DATA_VIEW_MAX_FILTER_VALUES,
         validateDataViewFilters, validateDataViewOrder } from './data-view-schema.js'
export { validatePageSchema, describePageComponents, walkPageNodes, pagePathParams, pageNodeAsWidget, validatePageAction,
         PAGE_COMPONENTS, PAGE_COMPONENT_TYPES, PAGE_DEVICES, PAGE_LIMITS, PAGE_PARAM_TYPES, PAGE_ACTION_TYPES, PAGE_VERSION } from './page-schema.js'
export { validateKanbanSchema, KANBAN_GROUP_FIELD_TYPES, KANBAN_MAX_COLUMNS,
         KANBAN_DEFAULT_LIMIT, KANBAN_MAX_LIMIT } from './kanban-schema.js'
export { validateRecordsViewSchema, RECORDS_VIEW_KINDS, RECORDS_VIEW_DATE_FIELD_TYPES,
         RECORDS_VIEW_DEFAULT_LIMIT, RECORDS_VIEW_MAX_LIMIT, REPORT_AGGREGATES,
         REPORT_MAX_MEASURES, REPORT_MAX_GROUPS } from './records-view-schema.js'
export { definePage,
         validatePage }                  from './define-page.js'
// Additional constants re-exported for module authors
export { MODULE_KINDS, BLUEPRINT_KINDS,
         RESERVED_NAMESPACES,
         RESERVED_TABLE_PREFIXES }       from './constants.js'
export { SQL_TYPE_MAP }                  from './field-types.js'
export { actionFieldTypes, actionContext, evaluateCondition, renderTemplate, validateActionParams, uuidv7 } from './action-runtime.js'
export { validateUniques, uniqueIndexes, uniqueIndexName,
         MAX_UNIQUE_FIELDS }            from './constraints.js'
export { EXPRESSION_VERSION, EXPRESSION_LIMITS, EXPRESSION_TYPES, FIELD_EXPRESSION_TYPE, OPS as EXPRESSION_OPS,
         ExpressionError, parseExpression, printExpression, analyzeExpression, validateExpression,
         compileExpressionSource, fieldTypeMap, expressionDependencies, renameFieldInExpression,
         evaluateExpression, coerceValue, coerceResult, roundHalfAway,
         analyzeFormulaFields, computeFormulaFields } from './expressions.js'

export { MODULE_ICON_NAMES,
         isModuleIconName }              from './module-icons.js'
export { CONNECTION_KINDS, CONNECTION_DELETE_POLICIES, CONNECTION_SURFACES,
         validateConnections, normalizeConnection,
         validateConnectionsAgainstModels }        from './manifest-connections.js'

export { validateIntegrations, DOCUMENT_KIND_FIELD_TYPES, DOCUMENT_KIND_FORMATS, DOCUMENT_KINDS_MAX, HOME_WIDGETS_MAX, HOME_WIDGET_KINDS, HOME_WIDGET_OPS } from './manifest-integrations.js'
export * from './contracts.js'
