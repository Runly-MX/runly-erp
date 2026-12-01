// Shared (server + browser) runtime helpers of declarative actions: conditions, message templates,
// parameter validation and execution identifiers. Pure: no I/O, no clock unless `today` is passed.
// The server is the authority; the browser runs the same functions only to avoid useless round trips.
import { evaluateExpression, fieldTypeMap } from './expressions.js'

const CONTEXT_TYPES = { record_id: 'text', user_id: 'text', user_name: 'text', user_is_admin: 'boolean', company_id: 'text', today: 'date', selected_count: 'number' }

// Field types of an action context (entity fields + allowed context names + parameters).
export function actionFieldTypes(fields, params = []) {
  const map = fieldTypeMap(fields)
  // A relation is readable as the id of the related record (e.g. to copy it into a new record).
  for (const field of fields) if (field.type === 'relation') map.set(field.name, 'text')
  for (const [name, type] of Object.entries(CONTEXT_TYPES)) map.set(name, type)
  for (const param of params) map.set(`param_${param.key}`, ['number', 'decimal'].includes(param.type) ? 'number' : param.type === 'boolean' ? 'boolean' : param.type === 'date' ? 'date' : 'text')
  return map
}

// Values an expression of an action may read. Only whitelisted user properties exist; fields in
// `hidden` (restricted derived values) read as null so a condition cannot reveal them.
export function actionContext({ record = {}, user = {}, companyId = null, params = {}, selectedCount = 1, today = null, hidden = [] } = {}) {
  const context = { ...record }
  for (const name of hidden) context[name] = null
  Object.assign(context, {
    record_id: record?.id ?? null, user_id: user.id ?? null, user_name: user.name ?? null, user_is_admin: Boolean(user.isAdmin),
    company_id: companyId, today, selected_count: selectedCount,
  })
  for (const [key, value] of Object.entries(params)) context[`param_${key}`] = value ?? null
  return context
}

// true | false | null (null: the expression failed; callers treat it as "not available").
export function evaluateCondition(tree, context, types) {
  if (!tree) return true
  try { return evaluateExpression(tree, context, { fieldTypes: types }) === true } catch { return null }
}

export function renderTemplate(parts, context, types) {
  if (!parts) return null
  return parts.map((part) => {
    if (part.tree === undefined) return part.text
    try {
      const value = evaluateExpression(part.tree, context, { fieldTypes: types })
      return value === null || value === undefined ? '' : typeof value === 'boolean' ? (value ? 'Sí' : 'No') : String(value)
    } catch { return '' }
  }).join('')
}

// Validates and normalizes user-entered parameters. Returns { ok, values, errors: { key: message } }.
export function validateActionParams(defs, input = {}) {
  const values = {}
  const errors = {}
  for (const def of defs ?? []) {
    let value = input?.[def.key]
    if (typeof value === 'string' && def.type !== 'textarea') value = value.trim()
    const empty = value === undefined || value === null || value === '' || (typeof value === 'string' && value.trim() === '')
    if (empty) { if (def.required) errors[def.key] = `${def.label} es obligatorio.`; else values[def.key] = null; continue }
    if (['number', 'decimal'].includes(def.type)) {
      const n = typeof value === 'number' ? value : Number(String(value).replace(',', '.'))
      if (!Number.isFinite(n)) errors[def.key] = `${def.label} debe ser un número.`
      else if (def.type === 'number' && !Number.isInteger(n)) errors[def.key] = `${def.label} debe ser un entero.`
      else values[def.key] = n
    } else if (def.type === 'boolean') {
      if (typeof value === 'boolean') values[def.key] = value
      else if (value === 'true' || value === 'false') values[def.key] = value === 'true'
      else errors[def.key] = `${def.label} debe ser Sí o No.`
    } else if (def.type === 'date') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(value)) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))) values[def.key] = String(value)
      else errors[def.key] = `${def.label} debe ser una fecha AAAA-MM-DD.`
    } else if (def.type === 'select') {
      const allowed = (def.options ?? []).map((o) => String(typeof o === 'object' ? o.value : o))
      if (allowed.includes(String(value))) values[def.key] = String(value)
      else errors[def.key] = `${def.label} no es una opción válida.`
    } else if (typeof value !== 'string') errors[def.key] = `${def.label} debe ser texto.`
    else if (value.length > 2000) errors[def.key] = `${def.label} es demasiado largo.`
    else values[def.key] = value
  }
  return { ok: Object.keys(errors).length === 0, values, errors }
}

// RFC 9562 UUID v7 (time-ordered) for execution identifiers.
export function uuidv7(now = Date.now(), random = () => globalThis.crypto.getRandomValues(new Uint8Array(10))) {
  const bytes = new Uint8Array(16)
  bytes.set(random(), 6)
  let time = BigInt(now)
  for (let i = 5; i >= 0; i--) { bytes[i] = Number(time & 0xffn); time >>= 8n }
  bytes[6] = (bytes[6] & 0x0f) | 0x70
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
