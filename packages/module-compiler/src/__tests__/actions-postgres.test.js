import test from 'node:test'
import assert from 'node:assert/strict'
import { solicitudes, inventarioAcciones, proyectosAcciones } from './fixtures/acciones-demo.js'
import { A, B, url, mount, withPool } from './fixtures/pg-harness.js'

const slug = 'solicitudes_demo'
const READ_UPDATE = [`${slug}.solicitud.read`, `${slug}.solicitud.update`]
const make = (api, n, extra = {}) => api('POST', '', { folio: `S-${n}`, solicitante: 'Luis', cantidad: 2, precio: 100, estado: 'pendiente', ...extra }).then((r) => r.body.data)
const run = (api, key, body) => api('POST', `/actions/${key}`, body)

test('actions: individual, parameters, conditions, permissions, automations and audit', { skip: !url }, withPool(async (pool) => {
  const mounted = await mount(pool, solicitudes())
  try {
    const admin = await mounted.client('solicitud', A)
    const limited = await mounted.client('solicitud', A, READ_UPDATE)
    const readOnly = await mounted.client('solicitud', A, [`${slug}.solicitud.read`])

    // approve: transition + update through the entity service; the automation of the save runs once
    const one = await make(admin, 1)
    assert.equal(Number(one.importe), 200, 'formula computed on create')
    const approved = await run(limited, 'aprobar', { ids: [one.id] })
    assert.equal(approved.status, 200)
    assert.equal(approved.body.data.succeeded, 1)
    assert.equal(approved.body.data.message, 'Solicitud S-1 aprobada.')
    assert.equal(approved.body.data.results[0].record.estado, 'aprobada')
    assert.equal(approved.body.data.results[0].record.aprobada_por, 'Ana Pruebas')
    assert.deepEqual(mounted.calls.map((call) => call.key), ['runly.notifications:notifications.send'], 'one notification, from the normal record automation')

    // conditions are re-evaluated on the server
    const again = await run(limited, 'aprobar', { ids: [one.id] })
    assert.equal(again.status, 422)
    assert.equal(again.body.data.results[0].code, 'NOT_AVAILABLE')
    const expensive = await make(admin, 2, { cantidad: 600, precio: 100 })
    const blocked = await run(limited, 'aprobar', { ids: [expensive.id] })
    assert.equal(blocked.body.data.results[0].message, 'Las solicitudes de más de 50,000 las aprueba un administrador.')
    assert.equal((await run(admin, 'aprobar', { ids: [expensive.id] })).status, 200, 'an administrator passes the enabledWhen condition')

    // permissions: the button grants nothing
    const pending = await make(admin, 3)
    const denied = await run(readOnly, 'aprobar', { ids: [pending.id] })
    assert.equal(denied.status, 403)
    assert.equal((await admin('GET', `/${pending.id}`)).body.data.estado, 'pendiente')
    assert.deepEqual((await readOnly('GET', '/actions')).body.data.actions, [], 'a reader is offered no business actions')
    const offered = (await limited('GET', '/actions')).body.data.actions.map((a) => a.key).sort()
    assert.deepEqual(offered, ['aprobar', 'cancelar', 'editar', 'rechazar'])
    assert.ok((await admin('GET', '/actions')).body.data.actions.some((a) => a.key === 'nueva_rapida'), 'the toolbar action needs create permission: only whoever can create is offered it')
    const quick = await run(admin, 'nueva_rapida', { ids: [], params: { folio: 'T-1' } })
    assert.equal(quick.status, 200)
    assert.equal(quick.body.data.message, 'Solicitud T-1 creada.')
    assert.equal((await run(limited, 'nueva_rapida', { ids: [], params: { folio: 'T-2' } })).status, 403)
    assert.equal((await run(admin, 'nueva_rapida', { ids: [], params: { folio: 'T-1' } })).status, 422, 'unique folio still enforced through the action')
    assert.equal((await limited('GET', '/actions')).body.data.actions.find((a) => a.key === 'editar').steps[0].op, 'openForm')

    // parameters: required, validated on the server, never stored in the audit trail
    assert.equal((await run(limited, 'rechazar', { ids: [pending.id] })).status, 400)
    assert.equal((await run(limited, 'rechazar', { ids: [pending.id], params: { motivo: '   ' } })).body.code, 'INVALID_PARAMS')
    const rejected = await run(limited, 'rechazar', { ids: [pending.id], params: { motivo: 'Presupuesto agotado' } })
    assert.equal(rejected.body.data.results[0].record.motivo, 'Presupuesto agotado')
    assert.ok(!JSON.stringify(mounted.audit.filter((row) => row.entityType === 'ActionExecution')).includes('Presupuesto agotado'), 'the execution audit keeps parameter keys, never their values')
    const auditRow = mounted.audit.find((row) => row.action === 'solicitud.action.rechazar')
    assert.equal(auditRow.actorId, '0192f000-0000-7000-8000-0000000000aa')
    assert.equal(auditRow.companyId, A)
    assert.deepEqual(auditRow.metadata.paramKeys, ['motivo'])
    assert.equal(auditRow.entityId, rejected.body.data.executionId)

    // presentation actions are not executable on the server
    assert.equal((await run(admin, 'editar', { ids: [pending.id] })).body.code, 'ACTION_NOT_EXECUTABLE')
    assert.equal((await run(admin, 'no_existe', { ids: [pending.id] })).status, 404)
  } finally { await mounted.cleanup() }
}))

test('bulk actions: limits, partial results, all-or-nothing, tenant scope and idempotency', { skip: !url }, withPool(async (pool) => {
  const mounted = await mount(pool, solicitudes())
  try {
    const admin = await mounted.client('solicitud', A)
    const other = await mounted.client('solicitud', B)
    const rows = []
    for (let i = 0; i < 4; i++) rows.push(await make(admin, 100 + i))
    const foreign = await make(other, 900)

    // partial: one record is already approved, the rest succeed and the failure is reported, not hidden
    await run(admin, 'aprobar', { ids: [rows[0].id] })
    const partial = await run(admin, 'aprobar', { ids: rows.map((r) => r.id) })
    assert.equal(partial.status, 200)
    assert.deepEqual([partial.body.data.succeeded, partial.body.data.failed, partial.body.data.mode], [3, 1, 'partial'])
    assert.equal(partial.body.data.message, '3 de 4 registros completados; 1 con error.')
    assert.equal(partial.body.data.results.find((r) => r.id === rows[0].id).code, 'NOT_AVAILABLE')

    // atomic: one non-cancelable record rolls everything back
    const fresh = [await make(admin, 200), await make(admin, 201)]
    const rejectedOne = await make(admin, 202, { estado: 'rechazada' })
    const callsBeforeAtomic = mounted.calls.length
    const atomic = await run(admin, 'cancelar', { ids: [...fresh.map((r) => r.id), rejectedOne.id] })
    assert.equal(mounted.calls.length, callsBeforeAtomic, 'a rolled back run emits no notification or automation')
    assert.equal(atomic.status, 422)
    assert.equal(atomic.body.data.mode, 'atomic')
    assert.deepEqual(atomic.body.data.results.map((r) => r.code).sort(), ['NOT_AVAILABLE', 'ROLLED_BACK', 'ROLLED_BACK'])
    for (const row of fresh) assert.equal((await admin('GET', `/${row.id}`)).body.data.estado, 'pendiente', 'nothing was applied')
    assert.deepEqual(await mounted.outbox(), [], 'the rolled back run left no event in the outbox')
    assert.equal((await run(admin, 'cancelar', { ids: fresh.map((r) => r.id) })).body.data.succeeded, 2)
    const emitted = await mounted.outbox()
    assert.deepEqual(emitted.map((row) => row.event), ['custom.solicitudes_demo:solicitud_cancelada', 'custom.solicitudes_demo:solicitud_cancelada'], 'one event per cancelled request, committed with the change')
    assert.deepEqual([emitted[0].payload.folio, Number(emitted[0].payload.importe)], ['S-200', 200])
    assert.equal(emitted[0].payload._event.module, 'custom.solicitudes_demo')
    assert.equal(emitted[0].company_id, A)

    // scope: limits, duplicates, malformed ids and other companies
    const many = Array.from({ length: 21 }, (_, i) => `0192f000-0000-7000-8000-${String(i).padStart(12, '0')}`)
    assert.equal((await run(admin, 'cancelar', { ids: many })).body.code, 'BULK_LIMIT')
    assert.equal((await run(admin, 'aprobar', { ids: ['no-es-uuid'] })).body.code, 'INVALID_IDS')
    assert.equal((await run(admin, 'rechazar', { ids: [rows[1].id, rows[2].id], params: { motivo: 'x' } })).body.code, 'BULK_NOT_ALLOWED')
    const crossTenant = await run(admin, 'aprobar', { ids: [foreign.id] })
    assert.equal(crossTenant.body.data.results[0].code, 'NOT_FOUND')
    assert.equal((await other('GET', `/${foreign.id}`)).body.data.estado, 'pendiente', 'another company\'s record is untouched')
    const dedupe = await make(admin, 300)
    assert.equal((await run(admin, 'aprobar', { ids: [dedupe.id, dedupe.id.toUpperCase(), dedupe.id] })).body.data.total, 1)

    // idempotency: a retry replays the stored result; simultaneous retries execute once
    const before = mounted.calls.length
    const target = await make(admin, 400)
    const key = 'retry-aprobar-400'
    const first = await run(admin, 'aprobar', { ids: [target.id], idempotencyKey: key })
    const replay = await run(admin, 'aprobar', { ids: [target.id], idempotencyKey: key })
    assert.equal(replay.status, 200)
    assert.equal(replay.body.data.replayed, true)
    assert.equal(replay.body.data.executionId, first.body.data.executionId)
    const reused = await run(admin, 'aprobar', { ids: [rows[1].id], idempotencyKey: key })
    assert.equal(reused.status, 422)
    assert.equal(reused.body.code, 'IDEMPOTENCY_KEY_REUSED', 'the same key with another request is refused')
    const racing = await make(admin, 401)
    const race = await Promise.all(Array.from({ length: 6 }, () => run(admin, 'aprobar', { ids: [racing.id], idempotencyKey: 'race-aprobar-401' })))
    const executed = race.filter((r) => r.status === 200 && !r.body.data.replayed)
    assert.equal(executed.length, 1, 'exactly one execution wins')
    assert.ok(race.every((r) => [200, 409].includes(r.status)))
    assert.equal(mounted.audit.filter((row) => row.metadata?.idempotencyKey === 'race-aprobar-401').length, 1)
    assert.equal(mounted.calls.length - before, 2, 'one notification per executed approval, none for replays')
  } finally { await mounted.cleanup() }
}))

test('inventory actions keep unique serials, quantity rules and formulas in force', { skip: !url }, withPool(async (pool) => {
  const mounted = await mount(pool, inventarioAcciones())
  try {
    const api = await mounted.client('articulo', A)
    const item = async (codigo, extra = {}) => (await api('POST', '', { codigo, existencias: 5, costo: 10, ...extra })).body.data
    const a = await item('A', { serie: 'S-A' })
    const b = await item('B', { serie: 'S-B' })
    const c = await item('C')

    const assigned = await run(api, 'asignar', { ids: [a.id, b.id, c.id], params: { responsable: 'Marta' } })
    assert.equal(assigned.body.data.succeeded, 3)
    assert.equal((await api('GET', `/${a.id}`)).body.data.responsable, 'Marta')
    const moved = await run(api, 'mover', { ids: [a.id, b.id], params: { ubicacion: 'sucursal_norte' } })
    assert.equal(moved.body.data.succeeded, 2)
    assert.equal((await run(api, 'mover', { ids: [a.id], params: { ubicacion: 'luna' } })).body.code, 'INVALID_PARAMS')

    const duplicate = await run(api, 'reasignar_serie', { ids: [a.id], params: { serie: 'S-B' } })
    assert.equal(duplicate.status, 422)
    assert.equal(duplicate.body.data.results[0].message, 'Ese número de serie ya está registrado.')
    assert.equal((await api('GET', `/${a.id}`)).body.data.serie, 'S-A')

    const adjusted = await run(api, 'ajustar', { ids: [a.id], params: { delta: 3 } })
    assert.equal(Number(adjusted.body.data.results[0].record.valor), 80, 'the formula follows the action')
    const negative = await run(api, 'ajustar', { ids: [a.id, b.id], params: { delta: -9 } })
    assert.equal(negative.body.data.results.find((r) => r.id === a.id).message, 'Las existencias no pueden ser negativas.')
    assert.equal(negative.body.data.results.find((r) => r.id === b.id).ok, false)
    assert.equal((await api('GET', `/${a.id}`)).body.data.existencias, 8)

    const off = await run(api, 'desactivar', { ids: [a.id, b.id] })
    assert.equal(off.body.data.succeeded, 2)
    assert.equal((await api('GET', `/${a.id}`)).status, 404)
    const on = await run(api, 'activar', { ids: [a.id, b.id] })
    assert.equal(on.body.data.succeeded, 2)
    assert.equal((await api('GET', `/${a.id}`)).status, 200)
  } finally { await mounted.cleanup() }
}))

test('project actions: transitions, create step, rollups and a single automation run', { skip: !url }, withPool(async (pool) => {
  const mounted = await mount(pool, proyectosAcciones())
  try {
    const proyectosApi = await mounted.client('proyecto', A)
    const tareasApi = await mounted.client('tarea', A)
    const project = (await proyectosApi('POST', '', { nombre: 'P', horas_estimadas: 20 })).body.data
    const task = (await tareasApi('POST', '', { titulo: 'T1', estado: 'abierta', horas: 2, proyecto: project.id })).body.data

    const done = await run(tareasApi, 'completar', { ids: [task.id] })
    assert.equal(done.body.data.results[0].record.estado, 'hecha')
    assert.match(done.body.data.results[0].record.completada_el, /^\d{4}-\d{2}-\d{2}/)
    assert.equal(mounted.calls.length, 1, 'the explicit automation step does not fire a second time')
    assert.equal(done.body.data.automations.length, 1)
    assert.equal((await run(tareasApi, 'completar', { ids: [task.id] })).body.data.results[0].code, 'NOT_AVAILABLE')
    assert.equal((await run(tareasApi, 'reabrir', { ids: [task.id] })).body.data.results[0].record.estado, 'abierta')

    const logged = await run(tareasApi, 'registrar_horas', { ids: [task.id], params: { horas: 3.5 } })
    assert.equal(logged.body.data.message, 'Se registraron 3.5 h.')
    const read = async () => (await proyectosApi('GET', `/${project.id}`)).body.data
    assert.equal(Number((await read()).horas_reales), 5.5, 'the rollup follows the action in the same transaction')
    assert.equal(Number((await read()).avance), 27.5)

    const copy = await run(tareasApi, 'duplicar', { ids: [task.id] })
    assert.equal(copy.body.data.results[0].steps[0].op, 'create')
    const created = (await tareasApi('GET', '')).body.data.find((row) => row.titulo === 'T1 (copia)')
    assert.equal(created.proyecto, project.id)
    assert.equal(created.estado, 'abierta')
    assert.equal((await run(tareasApi, 'asignar', { ids: [task.id, created.id], params: { responsable: 'Rita' } })).body.data.succeeded, 2)

    // concurrent hour logging does not lose updates (the record is locked, the rollup refreshed in order)
    await Promise.all(Array.from({ length: 8 }, () => run(tareasApi, 'registrar_horas', { ids: [task.id], params: { horas: 1 } })))
    assert.equal(Number((await read()).horas_reales), 13.5)
  } finally { await mounted.cleanup() }
}))
