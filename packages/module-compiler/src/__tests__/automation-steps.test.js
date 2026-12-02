import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileModule, validateModuleDefinition } from '../index.js'
import { solicitudes } from './fixtures/acciones-demo.js'

// Purchase requests whose "aprobar" button starts a connected flow:
//   1 read the requester contact  2 branch on its result  3a create a purchase request / 3b notify  4 notify (join, refers to step 1)
const flow = (overrides = {}) => {
  const d = solicitudes()
  delete d.automations
  const entity = d.entities[0]
  entity.fields.push({ key: 'contacto', type: 'text', label: 'Contacto' })
  entity.actions = entity.actions.map((a) => (a.key === 'aprobar' ? { ...a, params: [{ key: 'nota', label: 'Nota', type: 'text' }], steps: [...a.steps, { op: 'automation', key: 'flujo' }] } : a))
  d.automations = [{
    key: 'flujo', label: 'Flujo de aprobación', enabled: true,
    trigger: { type: 'action', entity: 'solicitud', action: 'aprobar' },
    steps: [
      { id: 'contacto', service: 'runly.contacts:contacts.read', args: { id: { from: 'field', field: 'contacto' } } },
      { type: 'branch', when: { expression: 'steps.contacto.type == "company" AND importe > 1000' }, yes: 1, no: 1 },
      { id: 'compra', service: 'runly.purchases:requests.create', args: { title: { from: 'template', template: 'Compra {{folio}} de {{steps.contacto.name}}' }, justification: { from: 'template', template: '{{input.nota}}' }, sourceEntityId: { from: 'recordId' } } },
      { id: 'aviso', service: 'runly.notifications:notifications.send', args: { userIds: { from: 'actor' }, title: { from: 'template', template: 'Sin compra automática para {{folio}}' } } },
      { id: 'cierre', service: 'runly.notifications:notifications.send', args: { userIds: { from: 'actor' }, title: { from: 'template', template: 'Contacto {{steps.contacto.name}} ({{selected.count}})' } } },
    ],
    ...overrides,
  }]
  return d
}
const codes = (d) => validateModuleDefinition(d).errors.map((e) => e.code)

test('a connected flow started by a button validates; ids, references and the action link are checked', () => {
  assert.deepEqual(codes(flow()), [])
  const withStep = (index, patch) => { const d = flow(); Object.assign(d.automations[0].steps[index], patch); return d }
  assert.ok(codes(withStep(0, { id: 'Bad Id' })).includes('AUTOMATION_STEP_ID_INVALID'))
  assert.ok(codes(withStep(2, { id: 'contacto' })).includes('AUTOMATION_STEP_ID_INVALID'), 'ids are unique')
  assert.ok(codes(withStep(2, { id: 'paso9' })).includes('AUTOMATION_STEP_ID_INVALID'), 'paso<N> of another position is reserved')
  const missing = withStep(0, { args: { id: { from: 'ref', ref: 'steps.fantasma.id' } } })
  assert.ok(codes(missing).includes('AUTOMATION_REF_UNAVAILABLE'), 'a step that does not exist')
  const future = flow(); future.automations[0].steps[0].args = { id: { from: 'ref', ref: 'steps.compra.id' } }
  assert.ok(codes(future).includes('AUTOMATION_REF_UNAVAILABLE'), 'a step that runs later')
  const lane = flow(); lane.automations[0].steps[4].args.title = { from: 'template', template: 'Compra {{steps.compra.number}}' }
  assert.ok(codes(lane).includes('AUTOMATION_FIELD_NOT_FOUND'), 'a result of a path that may not have run is out of scope after the join')
  const noOutput = flow(); noOutput.automations[0].steps[4].args.title = { from: 'template', template: '{{steps.contacto.inexistente}}' }
  assert.ok(codes(noOutput).includes('AUTOMATION_FIELD_NOT_FOUND') || codes(noOutput).includes('AUTOMATION_REF_UNAVAILABLE'), 'an output the service does not return')
  const badInput = flow(); badInput.automations[0].steps[2].args.justification = { from: 'template', template: '{{input.otro}}' }
  assert.ok(codes(badInput).includes('AUTOMATION_FIELD_NOT_FOUND'), 'input not declared by the action')
  const badExpression = flow(); badExpression.automations[0].steps[1].when = { expression: 'steps.contacto.type + 1' }
  assert.ok(codes(badExpression).includes('AUTOMATION_CONDITION_INVALID') || codes(badExpression).includes('AUTOMATION_REF_UNAVAILABLE'))
  const unlinked = flow(); unlinked.entities[0].actions = unlinked.entities[0].actions.map((a) => (a.key === 'aprobar' ? { ...a, steps: a.steps.filter((s) => s.op !== 'automation') } : a))
  assert.ok(codes(unlinked).includes('AUTOMATION_ACTION_NOT_LINKED'))
  const unknownAction = flow(); unknownAction.automations[0].trigger.action = 'nada'
  assert.ok(codes(unknownAction).includes('AUTOMATION_ACTION_NOT_FOUND'))
})

test('the generated flow runs from the action with typed references, takes one branch and guards its waits', async () => {
  const compiled = compileModule(flow())
  const text = compiled.files.find((f) => f.path === 'api/automations.js').content
  assert.match(text, /"guard": \{/)
  assert.match(text, /"tree"/)
  const dir = await mkdtemp(join(process.cwd(), '.tmp-flow-'))
  try {
    await writeFile(join(dir, 'automations.mjs'), text)
    const { runAutomationByKey, AUTOMATIONS } = await import(pathToFileURL(join(dir, 'automations.mjs')))
    assert.deepEqual(AUTOMATIONS[0].guard.requires.sort(), ['solicitudes_demo.solicitud.read', 'solicitudes_demo.solicitud.update'])
    const run = async (contact, importe) => {
      const calls = []
      const services = { call: async (key, args) => { calls.push({ key, args }); return key.endsWith('contacts.read') ? contact : key.endsWith('requests.create') ? { id: 'pr-1', number: 'C-9', status: 'draft' } : { sent: 1 } } }
      const c = { get: (k) => ({ userId: 'u1', companyId: 'co1' })[k] }
      const out = await runAutomationByKey({ c, moduleContext: { services: { forRequest: () => services } }, key: 'flujo', record: { id: 'rec1', folio: 'S-1', importe, contacto: 'ct1' }, executionId: 'ex1', action: 'aprobar', input: { nota: 'Urgente' }, selectedCount: 3 })
      return { out, calls }
    }
    let { out, calls } = await run({ id: 'ct1', name: 'Acme', type: 'company' }, 5000)
    assert.equal(out[0].ok, true, JSON.stringify(out))
    assert.deepEqual(calls.map((x) => x.key), ['runly.contacts:contacts.read', 'runly.purchases:requests.create', 'runly.notifications:notifications.send'])
    assert.equal(calls[1].args.title, 'Compra S-1 de Acme')
    assert.equal(calls[1].args.justification, 'Urgente')
    assert.equal(calls[2].args.title, 'Contacto Acme (3)')
    ;({ out, calls } = await run({ id: 'ct1', name: 'Pedro', type: 'person' }, 5000))
    assert.deepEqual(calls.map((x) => x.key), ['runly.contacts:contacts.read', 'runly.notifications:notifications.send', 'runly.notifications:notifications.send'])
    assert.equal(calls[1].args.title, 'Sin compra automática para S-1')
    const failed = await runAutomationByKey({ c: { get: () => null }, moduleContext: { services: { forRequest: () => ({ call: async () => ({ id: 'x' }) }) } }, key: 'flujo', record: { id: 'rec1', folio: 'S-1', importe: 1, contacto: 'ct1' }, executionId: 'ex2', action: 'otra', input: {} })
    assert.equal(failed[0].ok, false, 'a flow is only available to the button it is linked to')
  } finally { await rm(dir, { recursive: true, force: true }) }
})
