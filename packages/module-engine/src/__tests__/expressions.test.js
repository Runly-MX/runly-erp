import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ExpressionError, EXPRESSION_LIMITS, parseExpression, printExpression, analyzeExpression, validateExpression, evaluateExpression,
  fieldTypeMap, renameFieldInExpression, analyzeFormulaFields, computeFormulaFields, coerceResult, roundHalfAway,
} from '../expressions.js'

const FIELDS = [
  { name: 'cantidad', type: 'number' }, { name: 'precio', type: 'decimal' }, { name: 'descuento', type: 'decimal' },
  { name: 'ini', type: 'date' }, { name: 'fin', type: 'date' }, { name: 'nombre', type: 'text' }, { name: 'activo', type: 'boolean' },
]
const types = fieldTypeMap(FIELDS)
const RECORD = { cantidad: 3, precio: '19.99', descuento: 10, ini: '2026-01-01', fin: '2026-03-01', nombre: 'Ana', activo: true }
const run = (source, record = RECORD) => {
  const tree = parseExpression(source)
  analyzeExpression(tree, { fields: types })
  return evaluateExpression(tree, record, { fieldTypes: types })
}

test('arithmetic is exact for money and follows precedence', () => {
  assert.equal(run('0.1 + 0.2'), 0.3)
  assert.equal(run('cantidad * precio * (1 - descuento / 100)'), 53.973)
  assert.equal(run('ROUND(precio * 1.16, 2)'), 23.19)
  assert.equal(run('2 + 3 * 4'), 14)
  assert.equal(run('-cantidad + 5'), 2)
  assert.equal(roundHalfAway(1.005, 2), 1.01)
  assert.equal(roundHalfAway(-2.5, 0), -3)
})

test('null propagates, division by zero is null, comparisons need same types', () => {
  assert.equal(run('cantidad * precio', { ...RECORD, precio: null }), null)
  assert.equal(run('cantidad / 0'), null)
  assert.equal(run('cantidad > 2'), true)
  assert.equal(run('nombre == "Ana"'), true)
  assert.equal(run('empty(nombre)', { ...RECORD, nombre: '' }), true)
  assert.equal(run('IF(cantidad > 10 AND precio > 0, "alto", "bajo")'), 'bajo')
  assert.equal(run('IF(cantidad > 1 || precio > 100, "si", "no")'), 'si')
  assert.equal(run('COALESCE(nombre, "x")', { ...RECORD, nombre: null }), 'x')
})

test('dates and text functions', () => {
  assert.equal(run('DAYS_BETWEEN(ini, fin)'), 59)
  assert.equal(run('ADD_DAYS(ini, 30)'), '2026-01-31')
  assert.equal(run('YEAR(fin)'), 2026)
  assert.equal(run('nombre & "-" & cantidad'), 'Ana-3')
  assert.equal(run('UPPER(nombre)'), 'ANA')
  assert.equal(run('CONTAINS(nombre, "an")'), true)
  assert.equal(run('DAYS_BETWEEN(ini, fin)', { ...RECORD, fin: 'no-fecha' }), null)
})

test('print round-trips through parse', () => {
  for (const source of ['cantidad * (precio - 1)', 'IF(activo, 1, 0)', 'ROUND(precio, 2)', 'nombre & "x"']) {
    const tree = parseExpression(source)
    assert.deepEqual(parseExpression(printExpression(tree)), tree)
  }
})

test('structured errors: syntax, unknown function and field, arity, types', () => {
  const code = (source) => { try { analyzeExpression(parseExpression(source), { fields: types }); return null } catch (e) { assert.ok(e instanceof ExpressionError); return e.code } }
  assert.equal(code('1 +'), 'EXPR_SYNTAX')
  assert.equal(code('"abc'), 'EXPR_SYNTAX')
  assert.equal(code('FOO(1)'), 'EXPR_UNKNOWN_FUNCTION')
  assert.equal(code('desconocido + 1'), 'EXPR_UNKNOWN_FIELD')
  assert.equal(code('ROUND()'), 'EXPR_ARITY')
  assert.equal(code('nombre + 1'), 'EXPR_TYPE')
  assert.equal(code('IF(cantidad, 1, 2)'), 'EXPR_TYPE')
  assert.equal(code('IF(activo, 1, "a")'), 'EXPR_TYPE')
  assert.equal(code('ini - fin'), 'EXPR_TYPE')
  assert.equal(code('cantidad @ 2'), 'EXPR_SYNTAX')
})

test('limits bound size, depth and steps; hostile trees are rejected', () => {
  assert.throws(() => parseExpression('1' + '+1'.repeat(600)), { code: 'EXPR_LIMIT' })
  const deep = '('.repeat(EXPRESSION_LIMITS.maxDepth + 2) + '1' + ')'.repeat(EXPRESSION_LIMITS.maxDepth + 2)
  assert.throws(() => parseExpression(deep), { code: 'EXPR_LIMIT' })
  const wide = { op: 'add', args: Array.from({ length: 8 }, () => ({ value: 1 })) }
  let tree = wide
  for (let i = 0; i < 40; i++) tree = { op: 'add', args: [tree, { value: 1 }] }
  assert.equal(validateExpression(tree, { fields: types }).valid, false)
  for (const bad of [{ op: 'constructor', args: [] }, { field: '__proto__' }, { op: 'add', args: [{ value: 1 }, { value: 2 }], extra: 1 }, { value: { a: 1 } }, null, []]) {
    assert.equal(validateExpression(bad, { fields: types }).valid, false)
  }
  assert.throws(() => evaluateExpression({ op: 'add', args: [{ value: 1 }, { value: 1 }] }, {}, { limits: { ...EXPRESSION_LIMITS, maxSteps: 2 } }), { code: 'EXPR_LIMIT' })
})

test('rename rewrites references without touching others', () => {
  const tree = parseExpression('a + b * a')
  assert.equal(printExpression(renameFieldInExpression(tree, 'a', 'z')), '(z + (b * z))')
})

const formula = (name, source, resultType) => ({ name, type: 'formula', resultType, formula: { tree: parseExpression(source) } })

test('formula sets resolve in stable dependency order and detect cycles', () => {
  const fields = [...FIELDS, formula('total', 'subtotal * 1.16', 'number'), formula('subtotal', 'cantidad * precio', 'number')]
  const { order, errors } = analyzeFormulaFields(fields)
  assert.deepEqual(errors, [])
  assert.deepEqual(order, ['subtotal', 'total'])
  assert.deepEqual(computeFormulaFields(fields, RECORD, order), { subtotal: 59.97, total: 69.5652 })

  const cyc = analyzeFormulaFields([{ name: 'n', type: 'number' }, formula('a', 'b + n', 'number'), formula('b', 'c + 1', 'number'), formula('c', 'a + 1', 'number')])
  assert.ok(cyc.errors.some((e) => e.code === 'EXPR_CYCLE' && e.message.includes('→')))
  assert.ok(analyzeFormulaFields([formula('a', 'a + 1', 'number')]).errors.some((e) => e.code === 'EXPR_CYCLE'))
})

test('formula validation: references, result type, unsupported field types', () => {
  const codes = (fields) => analyzeFormulaFields(fields).errors.map((e) => e.code)
  assert.deepEqual(codes([...FIELDS, formula('x', 'borrado + 1', 'number')]), ['EXPR_UNKNOWN_FIELD'])
  assert.deepEqual(codes([...FIELDS, formula('x', 'nombre', 'number')]), ['EXPR_RESULT_MISMATCH'])
  assert.deepEqual(codes([...FIELDS, { name: 'x', type: 'formula', formula: { tree: { value: 1 } } }]), ['EXPR_RESULT_TYPE'])
  assert.deepEqual(codes([...FIELDS, { name: 'tags', type: 'multiselect' }, formula('x', 'tags', 'text')]), ['EXPR_FIELD_TYPE'])
})

test('coerceResult normalizes to the stored column', () => {
  assert.equal(coerceResult(1.23456, 'number'), 1.2346)
  assert.equal(coerceResult(undefined, 'number'), null)
  assert.equal(coerceResult('abcdef', 'text', { maxLength: 3 }), 'abc')
  assert.equal(coerceResult('2026-02-30', 'date'), null)
  assert.equal(coerceResult(null, 'boolean'), null)
})

test('decimal semantics: exact fixed-point, explicit rounding, overflow and division', () => {
  const run = (s, record = {}) => evaluateExpression(parseExpression(s), record)
  assert.equal(run('0.1 + 0.2'), 0.3)
  assert.equal(run('1.005 * 1000 - 1005'), 0)
  assert.equal(run('ROUND(2.675, 2)'), 2.68, 'half rounds away from zero; no binary artifacts (2.675 is not 2.67499...)')
  assert.equal(run('ROUND(-2.675, 2)'), -2.68)
  assert.equal(run('1 / 3'), 0.33333333, 'division keeps 8 places')
  assert.equal(run('ROUND(10 / 3, 2)'), 3.33)
  assert.equal(run('FLOOR(-1.5)'), -2)
  assert.equal(run('CEIL(-1.5)'), -1)
  assert.equal(run('-7 % 3'), -1, 'modulo keeps the sign of the dividend')
  assert.equal(run('1 / 0'), null)
  assert.equal(run('99999999999 + 2'), null, 'beyond +/-99,999,999,999 is overflow (null)')
  assert.equal(run('99999999999 * 1'), 99999999999)
  // stored NUMERIC arrives as text and must not pass through a double
  assert.equal(evaluateExpression(parseExpression('a + 0.0001'), { a: '12345678901.1234' }, { fieldTypes: new Map([['a', 'number']]) }), 12345678901.1235)
  assert.equal(run('ROUND(a * b, 2)', { a: 19.99, b: 3 }), 59.97)
  assert.equal(roundHalfAway(1.005, 2), 1.01)
  assert.equal(coerceResult(0.12345, 'number'), 0.1235)
  assert.equal(coerceResult(-0.12345, 'number'), -0.1235)
})
