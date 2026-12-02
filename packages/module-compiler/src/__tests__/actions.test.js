import test from 'node:test'
import assert from 'node:assert/strict'
import { compileModule, validateModuleDefinition } from '../index.js'
import { solicitudes, proyectosAcciones } from './fixtures/acciones-demo.js'
import { validateActionParams, renderTemplate, evaluateCondition, actionContext, actionFieldTypes, uuidv7 } from '@runly/module-engine'

const withActions = (actions, make = solicitudes) => { const d = make(); d.entities[0].actions = actions; return d }
const codes = (definition) => validateModuleDefinition(definition).errors.map((e) => e.code)
const act = (extra) => ({ key: 'a', label: 'A', placements: ['row'], steps: [{ op: 'refresh' }], ...extra })

test('the demo modules validate and compile with their actions module, routes and manifest requirement', () => {
  for (const make of [solicitudes, proyectosAcciones]) assert.deepEqual(codes(make()), [])
  const files = compileModule(solicitudes()).files
  const runtime = files.find((f) => f.path === 'api/solicitud-actions.js').content
  assert.match(runtime, /createActionRunner/)
  assert.doesNotMatch(runtime, /eval\(|new Function|prisma\./, 'steps are data; no code and no direct Prisma access')
  assert.match(files.find((f) => f.path === 'api/solicitud-routes.js').content, /\/actions\/:key/)
  assert.match(files.find((f) => f.path === 'module.manifest.js').content, /"actions":1/)
})

test('invalid action definitions are rejected with the place and the reason', () => {
  assert.ok(codes(withActions([act({ key: 'Bad Key' })])).includes('INVALID_ACTION_KEY'))
  assert.ok(codes(withActions([act({ placements: ['modal'] })])).includes('INVALID_ACTION_PLACEMENT'))
  assert.ok(codes(withActions([act({ variant: 'rainbow' })])).includes('INVALID_ACTION_VARIANT'))
  assert.ok(codes(withActions([act({ icon: 'NoExiste' })])).includes('INVALID_ACTION_ICON'))
  assert.ok(codes(withActions([act({ permission: 'otro.permiso' })])).includes('ACTION_PERMISSION_NOT_FOUND'))
  assert.ok(codes(withActions([act({ steps: [{ op: 'eval', code: '1' }] })])).includes('INVALID_STEP_OP'))
  assert.ok(codes(withActions([act({ steps: [{ op: 'refresh' }, { op: 'update', set: { aprobada_por: '"x"' } }] })])).includes('ACTION_MIXED_KINDS'))
  assert.ok(codes(withActions([act({ placements: ['bulk'] })])).includes('ACTION_BULK_PRESENTATION'))
  assert.ok(codes(withActions([act({ visibleWhen: 'desconocido > 1', steps: [{ op: 'delete' }] })])).includes('EXPR_UNKNOWN_FIELD'))
  assert.ok(codes(withActions([act({ enabledWhen: 'cantidad + 1', steps: [{ op: 'delete' }] })])).includes('EXPR_RESULT_MISMATCH'))
  assert.ok(codes(withActions([act({ visibleWhen: 'password > 1', steps: [{ op: 'delete' }] })])).includes('EXPR_UNKNOWN_FIELD'), 'no access to anything outside the declared context')
  assert.ok(codes(withActions([act({ steps: [{ op: 'update', set: { importe: '5' } }] })])).includes('ACTION_COMPUTED_FIELD'))
  assert.ok(codes(withActions([act({ steps: [{ op: 'update', set: { cantidad: '"x"' } }] })])).includes('EXPR_RESULT_MISMATCH'))
  assert.ok(codes(withActions([act({ steps: [{ op: 'update', set: { nada: '1' } }] })])).includes('ACTION_UNKNOWN_FIELD'))
  assert.ok(codes(withActions([act({ steps: [{ op: 'transition', field: 'estado', to: 'inventada' }] })])).includes('INVALID_TRANSITION_VALUE'))
  assert.ok(codes(withActions([act({ steps: [{ op: 'create', entity: 'solicitud', set: { solicitante: '"x"' } }] })])).includes('ACTION_REQUIRED_FIELD'))
  assert.ok(codes(withActions([act({ steps: [{ op: 'automation', key: 'fantasma' }] })])).includes('ACTION_AUTOMATION_NOT_FOUND'))
  assert.ok(codes(withActions([act({ steps: [{ op: 'update', set: { motivo: 'param_otro' } }], params: [] })])).includes('EXPR_UNKNOWN_FIELD'), 'unknown parameter')
  assert.ok(codes(withActions([act({ confirm: { message: 'Hola {{desconocido}}' } })])).includes('EXPR_UNKNOWN_FIELD'))
  assert.ok(codes(withActions([act({ bulk: { mode: 'maybe' }, steps: [{ op: 'delete' }] })])).includes('INVALID_BULK_MODE'))
  assert.ok(codes(withActions([act({ bulk: { max: 5000 }, steps: [{ op: 'delete' }] })])).includes('INVALID_BULK_MAX'))
  assert.ok(codes(withActions([act({ params: [{ key: 'x', label: 'X', type: 'select' }] })])).includes('INVALID_PARAM_OPTIONS'))
})

test('navigation stays inside the module and views must exist', () => {
  for (const path of ['https://evil.example', '//evil.example', '/app/m/custom.otro/x', '/app/m/custom.solicitudes_demo/../../admin', 'javascript:alert(1)']) {
    assert.ok(codes(withActions([act({ steps: [{ op: 'navigate', path }] })])).includes('UNSAFE_ROUTE_PATH'), path)
  }
  assert.deepEqual(codes(withActions([act({ steps: [{ op: 'navigate', path: '/app/m/custom.solicitudes_demo/solicitudes-solicituds' }] })])), [])
  assert.ok(codes(withActions([act({ steps: [{ op: 'openView', view: 'no.existe' }] })])).includes('ACTION_VIEW_NOT_FOUND'))
  assert.deepEqual(codes(withActions([act({ steps: [{ op: 'openView', view: 'solicitudes_demo.solicitud.table' }] })])), [])
})

test('a button never needs less than the permissions of what it does', async () => {
  const { requiredPermissions } = await import('../actions.js')
  const needs = (action) => requiredPermissions(action, 'demo', 'orden').sort()
  assert.deepEqual(needs({ steps: [{ op: 'update', set: {} }] }), ['demo.orden.read', 'demo.orden.update'])
  assert.deepEqual(needs({ steps: [{ op: 'setEnabled', enabled: false }] }), ['demo.orden.delete', 'demo.orden.read'])
  assert.deepEqual(needs({ steps: [{ op: 'create', entity: 'linea', set: {} }], permission: 'demo.aprobar' }), ['demo.aprobar', 'demo.linea.create', 'demo.orden.read'])
})

test('shared runtime helpers: parameters, conditions, templates, identifiers', () => {
  const defs = [
    { key: 'motivo', label: 'Motivo', type: 'textarea', required: true }, { key: 'n', label: 'N', type: 'number' }, { key: 'd', label: 'D', type: 'date' },
    { key: 's', label: 'S', type: 'select', options: [{ value: 'a' }, 'b'] }, { key: 'ok', label: 'Ok', type: 'boolean' },
  ]
  assert.equal(validateActionParams(defs, {}).ok, false)
  const good = validateActionParams(defs, { motivo: 'x', n: '3', d: '2026-01-31', s: 'b', ok: 'true' })
  assert.deepEqual([good.ok, good.values], [true, { motivo: 'x', n: 3, d: '2026-01-31', s: 'b', ok: true }])
  assert.deepEqual(Object.keys(validateActionParams(defs, { motivo: 'x', n: '3.5', d: '2026-13-40', s: 'z' }).errors).sort(), ['d', 'n', 's'])
  const types = actionFieldTypes([{ name: 'estado', type: 'text' }, { name: 'rel', type: 'relation' }], [{ key: 'motivo', type: 'text' }])
  const context = actionContext({ record: { id: 'r1', estado: 'abierta' }, user: { id: 'u', name: 'Ana', isAdmin: false }, companyId: 'c', params: { motivo: 'm' }, selectedCount: 3, today: '2026-01-01', hidden: ['estado'] })
  assert.equal(context.estado, null, 'hidden derived values read as null')
  assert.equal(context.param_motivo, 'm')
  assert.equal(evaluateCondition({ op: 'eq', args: [{ field: 'selected_count' }, { value: 3 }] }, context, types), true)
  assert.equal(evaluateCondition({ field: 'no_existe_en_contexto' }, context, types), false)
  assert.equal(renderTemplate([{ text: 'Hola ' }, { tree: { field: 'user_name' } }, { text: ' (' }, { tree: { field: 'selected_count' } }, { text: ')' }], context, types), 'Hola Ana (3)')
  const id = uuidv7(1700000000000)
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.ok(uuidv7(1700000000001) > id, 'time ordered')
})

test('generated list views opt in to actions and openView is resolved to a module route', () => {
  const definition = withActions([act({ key: 'ir', steps: [{ op: 'openView', view: 'solicitudes_demo.solicitud.page' }] })])
  const files = compileModule(definition).files
  assert.match(files.find((f) => f.path === 'views/solicitud.table.js').content, /entityActions: true/)
  const runtime = files.find((f) => f.path === 'api/solicitud-actions.js').content
  assert.match(runtime, /"path": "\/app\/m\/custom\.solicitudes_demo\/solicitudes_demo-solicituds"/)
  const plain = compileModule(compileFixtureWithoutActions()).files
  assert.doesNotMatch(plain.find((f) => f.path === 'views/solicitud.table.js').content, /entityActions/)
})
function compileFixtureWithoutActions() { const d = solicitudes(); delete d.entities[0].actions; return d }

test('openRecord can open the related record of a relation; it resolves its route and needs the right to read it', () => {
  const definition = proyectosAcciones()
  definition.entities[1].actions.push({ key: 'ver_proyecto', label: 'Ver proyecto', placements: ['row'], steps: [{ op: 'openRecord', field: 'proyecto' }] })
  assert.deepEqual(codes(definition), [])
  const runtime = compileModule(definition).files.find((f) => f.path === 'api/tarea-actions.js').content
  const compiled = JSON.parse(runtime.slice(runtime.indexOf('export const ACTIONS = ') + 'export const ACTIONS = '.length, runtime.indexOf('\n\nexport function')))
  const action = compiled.find((a) => a.key === 'ver_proyecto')
  assert.equal(action.steps[0].path, '/app/m/custom.proyectos_acc/proyectos_acc-proyectos')
  assert.ok(action.requires.includes('proyectos_acc.proyecto.read'))
  definition.entities[1].actions.at(-1).steps[0].field = 'titulo'
  assert.ok(codes(definition).includes('INVALID_STEP'), 'only a relation to another entity of the module')
})

test('custom events: declared by the producer, emitted by an action step, consumed through a namespaced trigger', () => {
  const producer = solicitudes()
  producer.customEvents.push({ key: 'solicitud_aprobada', label: 'Solicitud aprobada', version: 1, payload: { folio: 'text', importe: 'number' } })
  producer.entities[0].actions = producer.entities[0].actions.map((a) => (a.key === 'aprobar' ? { ...a, steps: [...a.steps, { op: 'emit', event: 'solicitud_aprobada', payload: { folio: 'folio', importe: 'importe' } }] } : a))
  assert.deepEqual(codes(producer), [])
  const files = compileModule(producer).files
  assert.match(files.find((f) => f.path === 'module.manifest.js').content, /events: \{[^}]*emits: \[[^\]]*"custom\.solicitudes_demo:solicitud_aprobada"[^\]]*\]/)
  assert.match(files.find((f) => f.path === 'api/solicitud-actions.js').content, /"name":"custom\.solicitudes_demo:solicitud_aprobada"/)
  const bad = (mutate) => { const d = structuredClone(producer); mutate(d); return codes(d) }
  assert.ok(bad((d) => { d.customEvents[0].key = 'Bad Key' }).includes('INVALID_EVENT_KEY'))
  assert.ok(bad((d) => { d.customEvents[0].payload.x = 'object' }).includes('INVALID_EVENT_PAYLOAD'))
  assert.ok(bad((d) => { delete d.entities[0].actions.find((a) => a.key === 'aprobar').steps.at(-1).payload.importe }).includes('ACTION_EVENT_PAYLOAD'), 'every declared field must be filled')
  assert.ok(bad((d) => { d.entities[0].actions.find((a) => a.key === 'aprobar').steps.at(-1).payload.folio = 'importe' }).includes('EXPR_RESULT_MISMATCH'), 'types follow the declaration')
  assert.ok(bad((d) => { d.entities[0].actions.find((a) => a.key === 'aprobar').steps.at(-1).event = 'otro' }).includes('ACTION_EVENT_NOT_FOUND'), 'only declared events can be emitted')

  const consumer = solicitudes()
  delete consumer.automations
  consumer.key = 'custom.consumidor'
  consumer.automations = [{ key: 'al_aprobar', label: 'Al aprobar', enabled: true, trigger: { type: 'event', event: 'custom.solicitudes_demo:solicitud_aprobada', fields: ['folio', 'importe'] },
    steps: [{ service: 'runly.notifications:notifications.send', args: { userIds: { from: 'value', value: ['0192f000-0000-7000-8000-0000000000aa'] }, title: { from: 'template', template: 'Aprobada {{folio}} por {{importe}}' } } }] }]
  assert.deepEqual(codes(consumer), [])
  assert.match(compileModule(consumer).files.find((f) => f.path === 'module.manifest.js').content, /subscribes: \["custom\.solicitudes_demo:solicitud_aprobada"\]/)
  consumer.automations[0].trigger.fields = []
  assert.ok(codes(consumer).includes('AUTOMATION_TRIGGER_INVALID'))
  consumer.automations[0].trigger = { type: 'event', event: 'custom.solicitudes_demo:no es un nombre', fields: ['x'] }
  assert.ok(codes(consumer).includes('AUTOMATION_EVENT_UNKNOWN'), 'only official or namespaced events')
})
