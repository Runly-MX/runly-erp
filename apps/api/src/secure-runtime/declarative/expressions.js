// Declarative expressions for the (experimental) Secure Runtime. The language lives in
// @runly/module-engine (expressions.js); this file only pins the Secure Runtime v1 subset:
// the original operation set, arities and limits, so existing declarative schemas keep working.
import { EXPRESSION_OPS as OPS, ExpressionError, analyzeExpression, evaluateExpression as evaluate } from '@runly/module-engine'

export { ExpressionError }
export const EXPRESSION_LIMITS = Object.freeze({ maxNodes: 64, maxDepth: 8, maxString: 500, maxSteps: 256, maxList: 32 })

const ARITY = {
  and: [1, 8], or: [1, 8], not: [1, 1], eq: [2, 2], ne: [2, 2], gt: [2, 2], gte: [2, 2], lt: [2, 2], lte: [2, 2],
  in: [2, 2], empty: [1, 1], len: [1, 1], add: [2, 4], sub: [2, 2], mul: [2, 2], concat: [2, 4],
}
const LEGACY_OPS = Object.freeze(Object.fromEntries(Object.entries(ARITY).map(([name, [min, max]]) => [name, { ...OPS[name], min, max }])))

// Static check at definition load: shape, ops, limits, and field references (untyped).
export function checkExpression(node, { fields }) {
  analyzeExpression(node, { fields, limits: EXPRESSION_LIMITS, ops: LEGACY_OPS, typed: false })
  return true
}

export function evaluateExpression(node, record) {
  return evaluate(node, record, { limits: EXPRESSION_LIMITS })
}
