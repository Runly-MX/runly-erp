import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matches, buildArgs, render, runSteps, evaluateTree } from '../automation-runtime.js'
import { parseExpression } from '../expressions.js'

test('portable automation rules keep condition, interpolation, array and idempotency semantics', () => {
  assert.equal(matches({ field: 'name', op: 'changed' }, { name: 'B' }, { name: 'A' }), true)
  assert.equal(matches({ field: 'name', op: 'changed' }, { name: 'B' }), false)
  assert.equal(matches({ field: 'name', op: 'filled' }, { name: '' }), false)
  assert.equal(matches({ field: 'state', op: 'equals', value: '1' }, { state: 1 }), true)
  assert.equal(render('Hola {{name}} {{missing}}', { name: 'Fixture' }), 'Hola Fixture ')
  const automation = { action: { args: { userIds: { from: 'actor' }, title: { from: 'template', template: '{{name}}' }, empty: { from: 'field', field: 'missing' } } }, runtime: { arrayArgs: ['userIds'], acceptsSource: true } }
  assert.deepEqual(buildArgs(automation, { data: { name: 'Fixture' }, actorId: 'actor', recordId: 'record', idempotencyKey: 'key' }), { userIds: ['actor'], title: 'Fixture', sourceEntityId: 'record', idempotencyKey: 'key' })
})

test('condition lists require every condition; new operators compare text and numbers', () => {
  const data = { name: 'Orden OS-7', total: 120 }
  assert.equal(matches([{ field: 'name', op: 'contains', value: 'os-7' }, { field: 'total', op: 'gt', value: 100 }], data), true)
  assert.equal(matches([{ field: 'name', op: 'contains', value: 'os-7' }, { field: 'total', op: 'lt', value: 100 }], data), false)
  assert.equal(matches({ field: 'name', op: 'not_equals', value: 'X' }, data), true)
  assert.equal(matches({ field: 'missing', op: 'gt', value: 1 }, data), false)
})

test('a run that stops at a failed step says where and with what data, so it can resume there', async () => {
  const { runSteps } = await import('../automation-runtime.js')
  const runtime = { arrayArgs: [], acceptsSource: false }
  const automation = { key: 'a', steps: [
    { service: 's:one', args: {}, outputs: ['id'], runtime },
    { service: 's:two', args: {}, outputs: [], runtime },
    { service: 's:three', args: {}, outputs: [], runtime },
  ] }
  const services = { call: async (service) => { if (service === 's:two') throw Object.assign(new Error('caído'), { status: 503 }); return { id: 'x1' } } }
  const result = await runSteps({ automation, services, base: 'a:e1', data: { name: 'N' } })
  assert.equal(result.stoppedAt, 1)
  assert.deepEqual(result.scope, { name: 'N', paso1_id: 'x1', 'steps.paso1.id': 'x1', 'steps.paso1.ok': true, 'steps.paso2.ok': false })
  assert.equal(result.steps[1].status, 503)
  assert.equal(result.steps[2].skipped, true)
  const tolerant = await runSteps({ automation: { ...automation, onError: 'continue' }, services, base: 'a:e1', data: {} })
  assert.equal(tolerant.stoppedAt, null)
})

const svc = (log, impl = {}) => ({ call: async (key, args) => { log.push({ key, args }); return impl[key]?.(args) ?? {} } })
const step = (id, service, args, outputs = []) => ({ id, service, args, outputs, runtime: { arrayArgs: [], acceptsSource: false } })

test('steps.<id>.<key> references keep the original type and render inside text', async () => {
  const calls = []
  const automation = { key: 'a', steps: [
    step('crear', 'x:create', { name: { from: 'field', field: 'name' } }, ['recordId', 'total']),
    step('usar', 'x:use', { id: { from: 'ref', ref: 'steps.crear.recordId' }, total: { from: 'ref', ref: 'steps.crear.total' }, note: { from: 'template', template: 'Total {{steps.crear.total}} de {{name}}' } }),
  ] }
  const result = await runSteps({ automation, services: svc(calls, { 'x:create': () => ({ recordId: 'r-1', total: 12.5 }) }), data: { name: 'N' } })
  assert.equal(result.ok, true)
  assert.deepEqual(calls[1].args, { id: 'r-1', total: 12.5, note: 'Total 12.5 de N' })
  assert.equal(typeof calls[1].args.total, 'number')
  assert.equal(result.scope['steps.crear.ok'], true)
})

test('a reference to a result that does not exist fails loudly instead of passing empty', async () => {
  const calls = []
  const automation = { key: 'a', steps: [step('uno', 'x:one', { id: { from: 'ref', ref: 'steps.nadie.recordId' } })] }
  const result = await runSteps({ automation, services: svc(calls), data: {} })
  assert.equal(result.ok, false)
  assert.match(result.error, /no está disponible/)
  assert.equal(calls.length, 0, 'the service is never called with a missing reference')
})

test('expression conditions choose a branch from earlier results; the other lane has no effects and its results stay unavailable', async () => {
  const calls = []
  const when = { tree: parseExpression('steps.consulta.total > 100') }
  const base = (total) => ({ key: 'a', steps: [
    step('consulta', 'x:read', {}, ['total']),
    { type: 'branch', when, yes: 1, no: 1 },
    step('grande', 'x:big', {}),
    step('pequena', 'x:small', {}),
    step('final', 'x:end', { n: { from: 'ref', ref: 'steps.consulta.total' } }),
  ], total })
  const run = async (total) => { calls.length = 0; const a = base(total); return runSteps({ automation: a, services: svc(calls, { 'x:read': () => ({ total }) }), data: {} }) }
  let result = await run(500)
  assert.deepEqual(calls.map((c) => c.key), ['x:read', 'x:big', 'x:end'])
  assert.equal(result.steps.find((s) => s.index === 1).path, 'yes')
  assert.equal(result.steps.find((s) => s.index === 3).skipped, true)
  result = await run(5)
  assert.deepEqual(calls.map((c) => c.key), ['x:read', 'x:small', 'x:end'], 'the flow continues after the fork')
  assert.equal(evaluateTree(when.tree, { 'steps.consulta.total': 'abc' }), false, 'a comparison with the wrong type does not hold')
  assert.equal(evaluateTree(parseExpression('steps.x.y > 1'), {}), false, 'an absent value never satisfies a condition')
})

test('waits carry the guard so the continuation can recheck permissions', async () => {
  const jobs = []
  const automation = { key: 'a', steps: [step('uno', 'x:one', {}), { type: 'delay', amount: 1, unit: 'minutes', ms: 60000 }, step('dos', 'x:two', {})] }
  await runSteps({ automation, services: svc([]), data: {}, actorId: 'u', base: 'b', guard: { requires: ['m.e.update'], entity: 'e' }, enqueue: async (job) => jobs.push(job) })
  assert.deepEqual(jobs[0].payload.guard, { requires: ['m.e.update'], entity: 'e' })
  assert.equal(jobs[0].payload.data['steps.uno.ok'], true, 'results persist inside the saved scope')
})

test('evaluateTree reads stored decimals (text) used as numbers', () => {
  const tree = { op: 'gt', args: [{ field: 'importe' }, { value: 1000 }] }
  assert.equal(evaluateTree(tree, { importe: '1500.00000000' }), true)
  assert.equal(evaluateTree(tree, { importe: '900' }), false)
})
