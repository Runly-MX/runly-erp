// Declarative module actions in the browser: availability of each action for a record or a selection,
// the text of confirmations, and parameter defaults. Pure functions over the descriptor the server
// sends (GET <entity>/actions). The same engine the server runs evaluates the same trees, so the UI
// only avoids pointless attempts: the server re-checks permissions and conditions on every execution.
import { actionContext, actionFieldTypes, evaluateCondition, evaluateExpression, renderTemplate, validateActionParams } from '@runly/module-engine/browser'

export function createActionEvaluator({ descriptor, user, companyId, today }) {
  const fields = descriptor?.fields ?? []
  const contextFor = (action, rows, params = {}) => actionContext({
    record: rows[0] ?? {}, user, companyId, params, selectedCount: Math.max(rows.length, 1), today,
  })
  const typesFor = (action) => actionFieldTypes(fields, action.params)

  // { visible, enabled, reason } for one record.
  function availability(action, row) {
    const types = typesFor(action)
    const context = contextFor(action, [row])
    const visible = evaluateCondition(action.visibleWhen, context, types) === true
    if (!visible) return { visible: false, enabled: false, reason: null }
    const enabled = evaluateCondition(action.enabledWhen, context, types) === true
    return { visible, enabled, reason: enabled ? null : (renderTemplate(action.disabledReason, context, types) || 'No disponible para este registro.') }
  }

  // For a selection: which rows the action applies to, and whether the selection is within its limit.
  function selection(action, rows) {
    const eligible = rows.filter((row) => { const a = availability(action, row); return a.visible && a.enabled })
    const max = action.bulk?.max ?? 50
    return { eligible, skipped: rows.length - eligible.length, overLimit: eligible.length > max, max }
  }

  const confirmText = (action, rows) => {
    const context = contextFor(action, rows)
    const types = typesFor(action)
    return {
      title: renderTemplate(action.confirm?.title, context, types) || action.label,
      message: renderTemplate(action.confirm?.message, context, types) || null,
      destructive: Boolean(action.confirm?.destructive) || action.variant === 'destructive',
    }
  }

  // Initial parameter values: declared defaults evaluated against the first record.
  function defaults(action, rows) {
    const context = contextFor(action, rows)
    const types = typesFor(action)
    return Object.fromEntries((action.params ?? []).map((param) => {
      let value = ''
      if (param.default) { try { value = evaluateExpression(param.default, context, { fieldTypes: types }) ?? '' } catch { value = '' } }
      return [param.key, param.type === 'boolean' ? value === true : value]
    }))
  }

  const needsDialog = (action) => Boolean(action.confirm) || (action.params ?? []).length > 0

  const message = (action, key, rows, params) => renderTemplate(action[key], contextFor(action, rows, params), typesFor(action))
  return { availability, selection, confirmText, defaults, needsDialog, validate: (action, input) => validateActionParams(action.params, input), message }
}

// Placement filter: which actions appear where.
export const actionsFor = (descriptor, placement) => (descriptor?.actions ?? []).filter((action) => action.placements?.includes(placement))
