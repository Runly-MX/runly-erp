// Runly declarative expression language (version 1).
//
// Two representations, deliberately separate:
//   * source: what a person writes ("cantidad * precio * (1 - descuento / 100)").
//   * tree:   the internal, serializable form the engine evaluates and stores.
//       { field: 'x' } | { value: literal } | { op: 'mul', args: [tree, ...] }
// Names may be dotted (steps.consulta.total, input.motivo): scopes of automations and actions. parseExpression() turns source into a tree; printExpression() does the reverse.
// Only trees are ever evaluated. There is no eval, no Function and no property
// access: a tree can read declared record fields and call allowlisted operations.
//
// Semantics (deterministic, no clock, no randomness):
//   * Types: number, text, boolean, date (ISO yyyy-mm-dd; datetime values use their date part).
//   * null propagates through arithmetic; division/modulo by zero yield null.
//   * Arithmetic results are normalized to 8 decimal digits so 0.1 + 0.2 is 0.3; storing a
//     result rounds half away from zero to the field scale (see coerceResult).
//   * Comparisons need two values of the same type, otherwise false (null == null is true).
//   * and/or/not read only a true boolean as true (null counts as false).
// Limits bound size, depth and evaluation steps; every failure is an ExpressionError
// with a stable `code` and, when known, the source `position` or tree `path`.

export const EXPRESSION_VERSION = 1
export const EXPRESSION_LIMITS = Object.freeze({ maxSource: 1000, maxNodes: 200, maxDepth: 32, maxString: 500, maxSteps: 1000, maxList: 32 })
export const EXPRESSION_TYPES = Object.freeze(['number', 'text', 'boolean', 'date'])

export class ExpressionError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'ExpressionError'
    this.code = code
    Object.assign(this, details)
  }
  toJSON() { return { code: this.code, message: this.message, ...(this.position !== undefined ? { position: this.position } : {}), ...(this.path ? { path: this.path } : {}) } }
}

const ANY = 'any'
const N = 'number', T = 'text', B = 'boolean', D = 'date'
const compat = (a, b) => a === ANY || b === ANY || a === b
const join = (a, b) => (a === ANY ? b : a)

// name -> { min, max, check(types, node) => result type }. Type errors throw 'EXPR_TYPE'.
const need = (op, types, expected, label) => types.forEach((t, i) => {
  if (t !== ANY && !expected.includes(t)) throw new ExpressionError('EXPR_TYPE', `${op}: el argumento ${i + 1} es ${typeName(t)} y se esperaba ${label ?? expected.map(typeName).join(' o ')}.`)
})
const typeName = (t) => ({ number: 'número', text: 'texto', boolean: 'booleano', date: 'fecha', any: 'valor nulo' })[t] ?? t
const numeric = (ret) => (types, op) => { need(op, types, [N]); return ret }

export const OPS = Object.freeze({
  and: { min: 1, max: 8, check: (t, op) => { need(op, t, [B]); return B } },
  or: { min: 1, max: 8, check: (t, op) => { need(op, t, [B]); return B } },
  not: { min: 1, max: 1, check: (t, op) => { need(op, t, [B]); return B } },
  eq: { min: 2, max: 2, check: (t, op) => { if (!compat(t[0], t[1])) throw new ExpressionError('EXPR_TYPE', `${op}: no se pueden comparar ${typeName(t[0])} y ${typeName(t[1])}.`); return B } },
  ne: { min: 2, max: 2, check: (t, op) => OPS.eq.check(t, op) },
  gt: { min: 2, max: 2, check: (t, op) => { OPS.eq.check(t, op); need(op, t, [N, T, D]); return B } },
  gte: { min: 2, max: 2, check: (t, op) => OPS.gt.check(t, op) },
  lt: { min: 2, max: 2, check: (t, op) => OPS.gt.check(t, op) },
  lte: { min: 2, max: 2, check: (t, op) => OPS.gt.check(t, op) },
  in: { min: 2, max: 2, check: () => B },
  empty: { min: 1, max: 1, check: () => B },
  len: { min: 1, max: 1, check: (t, op) => { need(op, t, [T]); return N } },
  add: { min: 2, max: 8, check: numeric(N) },
  sub: { min: 2, max: 2, check: numeric(N) },
  mul: { min: 2, max: 8, check: numeric(N) },
  div: { min: 2, max: 2, check: numeric(N) },
  mod: { min: 2, max: 2, check: numeric(N) },
  neg: { min: 1, max: 1, check: numeric(N) },
  abs: { min: 1, max: 1, check: numeric(N) },
  floor: { min: 1, max: 1, check: numeric(N) },
  ceil: { min: 1, max: 1, check: numeric(N) },
  round: { min: 1, max: 2, check: numeric(N) },
  min: { min: 2, max: 8, check: numeric(N) },
  max: { min: 2, max: 8, check: numeric(N) },
  concat: { min: 2, max: 8, check: () => T },
  upper: { min: 1, max: 1, check: (t, op) => { need(op, t, [T]); return T } },
  lower: { min: 1, max: 1, check: (t, op) => { need(op, t, [T]); return T } },
  trim: { min: 1, max: 1, check: (t, op) => { need(op, t, [T]); return T } },
  contains: { min: 2, max: 2, check: (t, op) => { need(op, t, [T]); return B } },
  text: { min: 1, max: 1, check: () => T },
  number: { min: 1, max: 1, check: (t, op) => { need(op, t, [N, T]); return N } },
  if: { min: 3, max: 3, check: (t, op) => {
    need(op, [t[0]], [B], 'una condición booleana')
    if (!compat(t[1], t[2])) throw new ExpressionError('EXPR_TYPE', `${op}: las dos ramas deben tener el mismo tipo (${typeName(t[1])} y ${typeName(t[2])}).`)
    return join(t[1], t[2])
  } },
  coalesce: { min: 2, max: 8, check: (t, op) => {
    const known = t.find((x) => x !== ANY) ?? ANY
    if (t.some((x) => !compat(x, known))) throw new ExpressionError('EXPR_TYPE', `${op}: todos los valores deben tener el mismo tipo.`)
    return known
  } },
  days_between: { min: 2, max: 2, check: (t, op) => { need(op, t, [D]); return N } },
  add_days: { min: 2, max: 2, check: (t, op) => { need(op, [t[0]], [D]); need(op, [t[1]], [N]); return D } },
  year: { min: 1, max: 1, check: (t, op) => { need(op, t, [D]); return N } },
  month: { min: 1, max: 1, check: (t, op) => { need(op, t, [D]); return N } },
  day: { min: 1, max: 1, check: (t, op) => { need(op, t, [D]); return N } },
})

// Field type -> expression type; absent means the field cannot be used in an expression.
export const FIELD_EXPRESSION_TYPE = Object.freeze({
  text: T, textarea: T, email: T, phone: T, select: T, markdown: T, richtext: T, color: T,
  number: N, decimal: N, boolean: B, date: D, datetime: D,
})

// ---- source -> tree -------------------------------------------------------

const FUNCTION_NAMES = Object.freeze({
  ...Object.fromEntries(Object.keys(OPS).map((name) => [name, name])),
  si: 'if', y: 'and', o: 'or', no: 'not', redondear: 'round', concatenar: 'concat', vacio: 'empty', dias_entre: 'days_between', sumar_dias: 'add_days', texto: 'text', numero: 'number', abs: 'abs', suma: 'add',
})
const WORD_OPERATORS = { and: '&&', or: '||', not: '!', y: '&&', o: '||' }
const LITERALS = { true: true, false: false, null: null, verdadero: true, falso: false, nulo: null }
const BINARY = [
  { ops: { '||': 'or' } },
  { ops: { '&&': 'and' } },
  { ops: { '==': 'eq', '=': 'eq', '!=': 'ne', '<>': 'ne' } },
  { ops: { '<': 'lt', '<=': 'lte', '>': 'gt', '>=': 'gte' } },
  { ops: { '+': 'add', '-': 'sub', '&': 'concat' } },
  { ops: { '*': 'mul', '/': 'div', '%': 'mod' } },
]

function tokenize(source) {
  const tokens = []
  let i = 0
  while (i < source.length) {
    const ch = source[i]
    if (/\s/.test(ch)) { i++; continue }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(source[i + 1] ?? ''))) {
      const m = /^(?:\d+\.?\d*|\.\d+)/.exec(source.slice(i))
      tokens.push({ t: 'num', v: Number(m[0]), p: i }); i += m[0].length; continue
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1, out = ''
      while (j < source.length && source[j] !== ch) { if (source[j] === '\\' && j + 1 < source.length) j++; out += source[j++] }
      if (source[j] !== ch) throw new ExpressionError('EXPR_SYNTAX', 'Texto sin cerrar: falta la comilla de cierre.', { position: i })
      tokens.push({ t: 'str', v: out, p: i }); i = j + 1; continue
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*/.exec(source.slice(i))
      tokens.push({ t: 'id', v: m[0], p: i }); i += m[0].length; continue
    }
    const two = source.slice(i, i + 2)
    if (['==', '!=', '<>', '<=', '>=', '&&', '||'].includes(two)) { tokens.push({ t: 'op', v: two, p: i }); i += 2; continue }
    if ('+-*/%&<>=!(),'.includes(ch)) { tokens.push({ t: 'op', v: ch, p: i }); i++; continue }
    throw new ExpressionError('EXPR_SYNTAX', `Carácter no permitido: «${ch}».`, { position: i })
  }
  return tokens
}

export function parseExpression(source, limits = EXPRESSION_LIMITS) {
  if (typeof source !== 'string' || !source.trim()) throw new ExpressionError('EXPR_SYNTAX', 'La expresión está vacía.', { position: 0 })
  if (source.length > limits.maxSource) throw new ExpressionError('EXPR_LIMIT', `La expresión excede ${limits.maxSource} caracteres.`)
  // AND / OR / NOT (and Y / O / NO) act as operators unless used as a call: AND(a, b) stays valid.
  const raw = tokenize(source)
  const tokens = raw.map((tok, i) => (tok.t === 'id' && WORD_OPERATORS[tok.v.toLowerCase()] && !(raw[i + 1]?.t === 'op' && raw[i + 1].v === '(') ? { t: 'op', v: WORD_OPERATORS[tok.v.toLowerCase()], p: tok.p } : tok))
  let pos = 0
  const peek = () => tokens[pos]
  const isOp = (v) => peek()?.t === 'op' && peek().v === v
  const expect = (v) => { if (!isOp(v)) throw syntax(`Se esperaba «${v}».`); pos++ }
  const syntax = (message) => new ExpressionError('EXPR_SYNTAX', message, { position: peek()?.p ?? source.length })
  let depth = 0
  const level = (n) => {
    if (n === BINARY.length) return unary()
    let left = level(n + 1)
    while (peek()?.t === 'op' && Object.hasOwn(BINARY[n].ops, peek().v)) {
      const op = BINARY[n].ops[tokens[pos++].v]
      const right = level(n + 1)
      left = { op, args: [left, right] }
    }
    return left
  }
  const unary = () => {
    if (isOp('-')) { pos++; const arg = unary(); return arg.value !== undefined && typeof arg.value === 'number' ? { value: -arg.value } : { op: 'neg', args: [arg] } }
    if (isOp('!')) { pos++; return { op: 'not', args: [unary()] } }
    return primary()
  }
  const primary = () => {
    if (++depth > limits.maxDepth) throw new ExpressionError('EXPR_LIMIT', 'La expresión tiene demasiados niveles anidados.', { position: peek()?.p })
    const tok = tokens[pos++]
    let node
    if (!tok) throw syntax('La expresión termina de forma inesperada.')
    if (tok.t === 'num' || tok.t === 'str') node = { value: tok.v }
    else if (tok.t === 'id') {
      const key = tok.v.toLowerCase()
      if (isOp('(')) {
        pos++
        const name = FUNCTION_NAMES[key]
        if (!name) throw new ExpressionError('EXPR_UNKNOWN_FUNCTION', `La función «${tok.v}» no existe.`, { position: tok.p })
        const args = []
        if (!isOp(')')) { do { args.push(level(0)) } while (isOp(',') && ++pos) }
        expect(')')
        node = { op: name, args }
      } else if (Object.hasOwn(LITERALS, key)) node = { value: LITERALS[key] }
      else node = { field: tok.v }
    } else if (tok.t === 'op' && tok.v === '(') { node = level(0); expect(')') }
    else { pos--; throw syntax(`No se esperaba «${tok.v}».`) }
    depth--
    return node
  }
  const tree = level(0)
  if (pos < tokens.length) throw syntax(`No se esperaba «${peek().v}».`)
  return tree
}
// ---- tree -> source -------------------------------------------------------

const INFIX = { or: '||', and: '&&', eq: '==', ne: '!=', lt: '<', lte: '<=', gt: '>', gte: '>=', add: '+', sub: '-', mul: '*', div: '/', mod: '%' }
export function printExpression(node) {
  if (Object.hasOwn(node, 'field')) return node.field
  if (Object.hasOwn(node, 'value')) return typeof node.value === 'string' ? JSON.stringify(node.value) : Array.isArray(node.value) ? `[${node.value.map((v) => JSON.stringify(v)).join(', ')}]` : String(node.value)
  const args = node.args.map(printExpression)
  if (INFIX[node.op] && args.length >= 2) return `(${args.join(` ${INFIX[node.op]} `)})`
  if (node.op === 'neg') return `-${args[0]}`
  if (node.op === 'not') return `!${args[0]}`
  return `${node.op.toUpperCase()}(${args.join(', ')})`
}

// ---- tree validation and typing --------------------------------------------

// Validates shape, operations, limits, field references and types.
// `fields` is a Map<name, expressionType> (use fieldTypeMap()) or a Set<name> (untyped: any).
// Returns { type, dependencies }. Throws ExpressionError.
export function analyzeExpression(tree, { fields, limits = EXPRESSION_LIMITS, ops = OPS, typed = true } = {}) {
  const known = fields instanceof Map ? fields : new Map([...(fields ?? [])].map((name) => [name, ANY]))
  const dependencies = new Set()
  let count = 0
  const walk = (n, depth, path) => {
    const fail = (code, message) => new ExpressionError(code, message, { path })
    if (++count > limits.maxNodes) throw fail('EXPR_LIMIT', 'Expresión demasiado grande.')
    if (depth > limits.maxDepth) throw fail('EXPR_LIMIT', 'Expresión demasiado profunda.')
    if (!n || typeof n !== 'object' || Array.isArray(n)) throw fail('EXPR_INVALID_NODE', 'Nodo de expresión inválido.')
    const keys = Object.keys(n)
    if (keys.length === 1 && keys[0] === 'field') {
      if (typeof n.field !== 'string' || !known.has(n.field)) throw fail('EXPR_UNKNOWN_FIELD', `Campo desconocido en expresión: ${String(n.field).slice(0, 40)}`)
      const type = known.get(n.field)
      if (!type) throw fail('EXPR_FIELD_TYPE', `El campo «${n.field}» no se puede usar en expresiones.`)
      dependencies.add(n.field)
      return typed ? type : ANY
    }
    if (keys.length === 1 && keys[0] === 'value') {
      const v = n.value
      const scalar = (x) => ['string', 'number', 'boolean'].includes(typeof x)
      const ok = v === null || (scalar(v) && (typeof v !== 'string' || v.length <= limits.maxString) && (typeof v !== 'number' || Number.isFinite(v)))
        || (Array.isArray(v) && v.length <= (limits.maxList ?? 32) && v.every((x) => scalar(x) && String(x).length <= limits.maxString))
      if (!ok) throw fail('EXPR_INVALID_NODE', 'Valor literal no permitido.')
      if (Array.isArray(v)) return ANY
      return v === null ? ANY : typeof v === 'number' ? N : typeof v === 'boolean' ? B : T
    }
    if (keys.slice().sort().join(',') !== 'args,op' || typeof n.op !== 'string' || !Object.hasOwn(ops, n.op) || !Array.isArray(n.args)) throw fail('EXPR_INVALID_NODE', 'Operación no permitida.')
    const { min, max } = ops[n.op]
    if (n.args.length < min || n.args.length > max) throw fail('EXPR_ARITY', `Número de argumentos inválido para ${n.op}: se esperan de ${min} a ${max}.`)
    const types = n.args.map((arg, i) => walk(arg, depth + 1, `${path}.args[${i}]`))
    if (!typed) return ANY
    try { return OPS[n.op].check(types, n.op) } catch (error) { if (error instanceof ExpressionError && !error.path) error.path = path; throw error }
  }
  const type = walk(tree, 0, '$')
  return { type, dependencies: [...dependencies].sort() }
}

// Same as analyzeExpression, but returns { valid, type, dependencies, error } instead of throwing.
export function validateExpression(tree, options) {
  try { return { valid: true, ...analyzeExpression(tree, options) } } catch (error) {
    if (error instanceof ExpressionError) return { valid: false, dependencies: [], error: error.toJSON() }
    throw error
  }
}

// Builds the Map<name, expressionType> analyzeExpression needs from field definitions.
// Formula fields contribute their declared result type; unsupported types map to null.
export function fieldTypeMap(fields) {
  return new Map((fields ?? []).map((f) => [f.name ?? f.key, f.type === 'formula' || f.type === 'rollup' ? (f.resultType ?? (f.type === 'rollup' ? N : null)) : FIELD_EXPRESSION_TYPE[f.type] ?? null]))
}

export function expressionDependencies(tree) {
  const out = new Set()
  const walk = (n) => { if (!n || typeof n !== 'object') return; if (typeof n.field === 'string') out.add(n.field); (n.args ?? []).forEach(walk) }
  walk(tree)
  return [...out].sort()
}

// Rewrites field references (a field renamed in the Builder); returns a new tree.
export function renameFieldInExpression(tree, from, to) {
  if (!tree || typeof tree !== 'object') return tree
  if (Object.hasOwn(tree, 'field')) return tree.field === from ? { field: to } : tree
  if (Array.isArray(tree.args)) return { ...tree, args: tree.args.map((arg) => renameFieldInExpression(arg, from, to)) }
  return tree
}

// Source <-> tree helper used by definitions: validates and returns the normalized formula body.
export function compileExpressionSource(source, options) {
  const tree = parseExpression(source, options?.limits)
  return { tree, ...analyzeExpression(tree, options) }
}

// ---- evaluation --------------------------------------------------------------
// Decimal semantics (explicit, deterministic): numbers are exact fixed-point values with 8 decimal
// places held in BigInt, never binary floating point. +, - are exact; * and / round half away from
// zero to 8 places; ROUND(x, n) rounds half away from zero to n places (0 to 8); % keeps the sign of
// the dividend. Division or modulo by zero and any result beyond +/-99,999,999,999 (overflow) are
// null, and null propagates. Storing a result rounds half away from zero to the field scale (4).
// JS numbers enter only as the shortest decimal text that identifies them (19.99 is 19.99), and a
// numeric result leaves as the double nearest to its exact value (exact to 15 significant digits).
const UNIT = 10n ** 8n
const OVERFLOW = 10n ** 11n * UNIT
const ZERO = 0n

// number | decimal string -> fixed-point BigInt (rounded half away at 8 places), or null.
export function toFixedDecimal(value) {
  if (typeof value === 'bigint') return value
  let text
  if (typeof value === 'number') { if (!Number.isFinite(value)) return null; text = String(value) } else if (typeof value === 'string') text = value.trim(); else return null
  const m = /^([+-]?)(\d*)\.?(\d*)(?:[eE]([+-]?\d+))?$/.exec(text)
  if (!m || (m[2] === '' && m[3] === '')) return null
  let digits = `${m[2]}${m[3]}`
  let exponent = (m[4] ? Number(m[4]) : 0) - m[3].length + 8
  if (exponent < -40 || exponent > 40) return null
  let big = BigInt(digits || '0')
  if (exponent >= 0) big *= 10n ** BigInt(exponent)
  else { const div = 10n ** BigInt(-exponent); big = (big + div / 2n) / div }
  return m[1] === '-' ? -big : big
}
const bound = (b) => (b === null || b > OVERFLOW || b < -OVERFLOW ? null : b)
function fxToString(b) {
  const negative = b < ZERO
  const abs = negative ? -b : b
  const frac = String(abs % UNIT).padStart(8, '0').replace(/0+$/, '')
  return `${negative ? '-' : ''}${abs / UNIT}${frac ? `.${frac}` : ''}`
}
export const fixedToNumber = (b) => Number(fxToString(b))
function roundDiv(n, d) {
  const negative = (n < ZERO) !== (d < ZERO)
  const an = n < ZERO ? -n : n
  const ad = d < ZERO ? -d : d
  const q = (an * 2n + ad) / (ad * 2n)
  return negative ? -q : q
}
const fxRound = (b, digits) => { const unit = 10n ** BigInt(8 - digits); return roundDiv(b, unit) * unit }
const fxMul = (a, b) => bound(roundDiv(a * b, UNIT))
const fxDiv = (a, b) => (b === ZERO ? null : bound(roundDiv(a * UNIT, b)))
const fxFloor = (b) => { const r = b % UNIT; return b - (r < ZERO ? r + UNIT : r) }

export function roundHalfAway(x, digits = 0) {
  const fx = toFixedDecimal(x)
  if (fx === null) return null
  return fixedToNumber(fxRound(fx, Math.max(0, Math.min(8, Math.trunc(digits)))))
}
const fx = (n) => BigInt(n) * UNIT
const num = (v) => (typeof v === 'bigint' ? v : null)
const cmp = (a, b, fn) => (a !== null && typeof a === typeof b && ['bigint', 'string'].includes(typeof a) ? fn(a, b) : false)
const MS_DAY = 86400000
function dateMs(v) {
  if (typeof v !== 'string') return null
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v)
  if (!m) return null
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return new Date(ms).getUTCDate() === Number(m[3]) ? ms : null
}
// Calendar dates are plain dates: UTC components, never the machine's time zone.
const isoDate = (ms) => { const d = new Date(ms); return `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}` }
const textOf = (v) => (v === null ? '' : typeof v === 'bigint' ? fxToString(v) : typeof v === 'number' ? fxToString(toFixedDecimal(v) ?? ZERO) : String(v))

// Converts a stored value (Prisma Decimal, string, Date) to the plain value the evaluator expects.
export function coerceValue(value, fieldType) {
  if (value === undefined || value === null) return null
  const t = FIELD_EXPRESSION_TYPE[fieldType] ?? fieldType
  if (t === N) { const n = typeof value === 'number' ? value : Number(String(value)); return Number.isFinite(n) ? n : null }
  if (t === D) { if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : isoDate(value.getTime()); return String(value).slice(0, 10) }
  if (t === B) return value === true || value === 'true'
  if (t === T) return String(value)
  return value
}

export function evaluateExpression(tree, record = {}, { limits = EXPRESSION_LIMITS, fieldTypes = null } = {}) {
  let steps = 0
  const read = (name) => {
    if (!Object.hasOwn(record, name)) return null
    const value = record[name] ?? null
    if (value === null) return null
    const type = fieldTypes?.has(name) ? (FIELD_EXPRESSION_TYPE[fieldTypes.get(name)] ?? fieldTypes.get(name)) : null
    // Stored decimals arrive as text or Decimal objects: parse them exactly, never through a double.
    if (type === N) return toFixedDecimal(typeof value === 'number' ? value : String(value))
    if (type) return coerceValue(value, fieldTypes.get(name))
    return typeof value === 'number' ? toFixedDecimal(value) : value
  }
  const literal = (v) => (typeof v === 'number' ? toFixedDecimal(v) : Array.isArray(v) ? v.map((x) => (typeof x === 'number' ? toFixedDecimal(x) : x)) : v)
  const ev = (n) => {
    if (++steps > limits.maxSteps) throw new ExpressionError('EXPR_LIMIT', 'Evaluación excedió el límite.')
    if (Object.hasOwn(n, 'field')) return read(n.field)
    if (Object.hasOwn(n, 'value')) return literal(n.value)
    const a = n.args
    switch (n.op) {
      case 'and': return a.every((x) => ev(x) === true)
      case 'or': return a.some((x) => ev(x) === true)
      case 'not': return ev(a[0]) !== true
      case 'eq': return ev(a[0]) === ev(a[1])
      case 'ne': return ev(a[0]) !== ev(a[1])
      case 'gt': return cmp(ev(a[0]), ev(a[1]), (x, y) => x > y)
      case 'gte': return cmp(ev(a[0]), ev(a[1]), (x, y) => x >= y)
      case 'lt': return cmp(ev(a[0]), ev(a[1]), (x, y) => x < y)
      case 'lte': return cmp(ev(a[0]), ev(a[1]), (x, y) => x <= y)
      case 'in': { const list = ev(a[1]); return Array.isArray(list) && list.includes(ev(a[0])) }
      case 'empty': { const v = ev(a[0]); return v === null || v === '' || (Array.isArray(v) && v.length === 0) }
      case 'len': { const v = ev(a[0]); return fx(typeof v === 'string' || Array.isArray(v) ? v.length : 0) }
      case 'add': { const vs = a.map(ev).map(num); return vs.includes(null) ? null : bound(vs.reduce((x, y) => x + y, ZERO)) }
      case 'sub': { const [x, y] = a.map(ev).map(num); return x === null || y === null ? null : bound(x - y) }
      case 'mul': { const vs = a.map(ev).map(num); return vs.includes(null) ? null : vs.reduce((x, y) => (x === null ? null : fxMul(x, y)), UNIT) }
      case 'div': { const [x, y] = a.map(ev).map(num); return x === null || y === null ? null : fxDiv(x, y) }
      case 'mod': { const [x, y] = a.map(ev).map(num); return x === null || y === null || y === ZERO ? null : x % y }
      case 'neg': { const x = num(ev(a[0])); return x === null ? null : -x }
      case 'abs': { const x = num(ev(a[0])); return x === null ? null : (x < ZERO ? -x : x) }
      case 'floor': { const x = num(ev(a[0])); return x === null ? null : fxFloor(x) }
      case 'ceil': { const x = num(ev(a[0])); return x === null ? null : -fxFloor(-x) }
      case 'round': { const x = num(ev(a[0])); const d = a[1] ? num(ev(a[1])) : ZERO; return x === null || d === null ? null : fxRound(x, Math.max(0, Math.min(8, Number(d / UNIT)))) }
      case 'min': { const vs = a.map(ev).map(num); return vs.includes(null) ? null : vs.reduce((x, y) => (y < x ? y : x)) }
      case 'max': { const vs = a.map(ev).map(num); return vs.includes(null) ? null : vs.reduce((x, y) => (y > x ? y : x)) }
      case 'concat': return a.map(ev).map(textOf).join('').slice(0, limits.maxString)
      case 'upper': { const v = ev(a[0]); return typeof v === 'string' ? v.toUpperCase() : null }
      case 'lower': { const v = ev(a[0]); return typeof v === 'string' ? v.toLowerCase() : null }
      case 'trim': { const v = ev(a[0]); return typeof v === 'string' ? v.trim() : null }
      case 'contains': { const [x, y] = a.map(ev); return typeof x === 'string' && typeof y === 'string' ? x.toLowerCase().includes(y.toLowerCase()) : false }
      case 'text': return textOf(ev(a[0]))
      case 'number': { const v = ev(a[0]); return typeof v === 'bigint' ? v : typeof v === 'string' ? bound(toFixedDecimal(v)) : null }
      case 'if': return ev(a[0]) === true ? ev(a[1]) : ev(a[2])
      case 'coalesce': { for (const x of a) { const v = ev(x); if (v !== null && v !== undefined) return v } return null }
      case 'days_between': { const x = dateMs(ev(a[0])), y = dateMs(ev(a[1])); return x === null || y === null ? null : fx(Math.round((y - x) / MS_DAY)) }
      case 'add_days': { const x = dateMs(ev(a[0])), d = num(ev(a[1])); return x === null || d === null ? null : isoDate(x + Number(d / UNIT) * MS_DAY) }
      case 'year': { const x = dateMs(ev(a[0])); return x === null ? null : fx(new Date(x).getUTCFullYear()) }
      case 'month': { const x = dateMs(ev(a[0])); return x === null ? null : fx(new Date(x).getUTCMonth() + 1) }
      case 'day': { const x = dateMs(ev(a[0])); return x === null ? null : fx(new Date(x).getUTCDate()) }
      default: throw new ExpressionError('EXPR_INVALID_NODE', 'Operación no permitida.')
    }
  }
  const out = ev(tree)
  return typeof out === 'bigint' ? fixedToNumber(out) : out
}

// Normalizes an evaluated value to what the stored column holds.
export const RESULT_SCALE = 4
export function coerceResult(value, resultType, { maxLength = 255 } = {}) {
  if (value === undefined || value === null) return null
  if (resultType === N) return typeof value === 'number' ? roundHalfAway(value, RESULT_SCALE) : null
  if (resultType === B) return value === true
  if (resultType === D) return typeof value === 'string' && dateMs(value) !== null ? value.slice(0, 10) : null
  return typeof value === 'string' ? value.slice(0, maxLength) : textOf(value).slice(0, maxLength)
}

// ---- formula sets (fields that read other fields) -----------------------------

// fields: [{ name, type, resultType?, formula?: { tree } }]. Validates every formula field
// against the other fields and returns { order, errors }. `order` lists formula field names so
// every formula appears after the formulas it reads (stable: declaration order breaks ties).
// errors: [{ field, code, message, path? }]
export function analyzeFormulaFields(fields) {
  const errors = []
  const list = (fields ?? []).filter((f) => f.type === 'formula')
  const byName = new Map(list.map((f) => [f.name ?? f.key, f]))
  const types = fieldTypeMap(fields)
  const deps = new Map()
  for (const f of list) {
    const name = f.name ?? f.key
    const tree = f.formula?.tree
    if (!EXPRESSION_TYPES.includes(f.resultType)) errors.push({ field: name, code: 'EXPR_RESULT_TYPE', message: 'El campo calculado requiere un tipo de resultado (número, texto, booleano o fecha).' })
    if (!tree) { errors.push({ field: name, code: 'EXPR_MISSING', message: 'El campo calculado no tiene expresión.' }); deps.set(name, []); continue }
    const d = expressionDependencies(tree)
    deps.set(name, d.filter((x) => byName.has(x)))
    if (d.includes(name)) errors.push({ field: name, code: 'EXPR_CYCLE', message: `El campo «${name}» se referencia a sí mismo.` })
  }
  const order = []
  const state = new Map()
  const visit = (name, stack) => {
    if (state.get(name) === 2) return
    if (state.get(name) === 1) {
      const cycle = [...stack.slice(stack.indexOf(name)), name]
      if (cycle.length > 2) errors.push({ field: name, code: 'EXPR_CYCLE', message: `Dependencia circular entre campos calculados: ${cycle.join(' → ')}.` })
      return
    }
    state.set(name, 1)
    for (const dep of deps.get(name) ?? []) if (dep !== name) visit(dep, [...stack, name])
    state.set(name, 2)
    order.push(name)
  }
  for (const name of byName.keys()) visit(name, [])
  if (errors.some((e) => e.code === 'EXPR_CYCLE')) return { order, errors }
  for (const name of order) {
    const f = byName.get(name)
    if (!f.formula?.tree) continue
    const result = validateExpression(f.formula.tree, { fields: types })
    if (!result.valid) { errors.push({ field: name, ...result.error }); continue }
    if (EXPRESSION_TYPES.includes(f.resultType) && result.type !== ANY && result.type !== f.resultType) {
      errors.push({ field: name, code: 'EXPR_RESULT_MISMATCH', message: `La expresión devuelve ${typeName(result.type)} pero el campo declara ${typeName(f.resultType)}.` })
    }
  }
  return { order, errors }
}

// Computes every formula field of a record in dependency order. `values` holds the merged
// record (stored values plus the pending change). Returns { [name]: storedValue }.
export function computeFormulaFields(fields, values, order) {
  const types = fieldTypeMap(fields)
  const byName = new Map((fields ?? []).filter((f) => f.type === 'formula').map((f) => [f.name ?? f.key, f]))
  const working = { ...values }
  const out = {}
  for (const name of order ?? analyzeFormulaFields(fields).order) {
    const f = byName.get(name)
    if (!f?.formula?.tree) continue
    let value
    try { value = evaluateExpression(f.formula.tree, working, { fieldTypes: types }) } catch { value = null }
    out[name] = coerceResult(value, f.resultType, { maxLength: f.maxLength })
    working[name] = out[name]
  }
  return out
}
