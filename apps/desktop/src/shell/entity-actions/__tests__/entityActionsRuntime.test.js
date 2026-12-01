import test from 'node:test'
import assert from 'node:assert/strict'
import { parseExpression } from '@runly/module-engine/browser'
import { createActionEvaluator, actionsFor } from '../entityActionsRuntime.js'

const tpl = (text) => [{ text }]
const descriptor = {
  fields: [{ name: 'estado', type: 'text' }, { name: 'importe', type: 'number' }, { name: 'folio', type: 'text' }],
  actions: [
    { key: 'aprobar', label: 'Aprobar', placements: ['row', 'bulk'], variant: 'primary', visibleWhen: parseExpression('estado == "pendiente"'),
      enabledWhen: parseExpression('importe <= 1000 OR user_is_admin'), disabledReason: tpl('Requiere un administrador.'), params: [], bulk: { mode: 'partial', max: 2 } },
    { key: 'rechazar', label: 'Rechazar', placements: ['row'], variant: 'destructive', visibleWhen: null, enabledWhen: null, params: [{ key: 'motivo', label: 'Motivo', type: 'textarea', required: true, default: parseExpression('"Sin presupuesto"') }],
      confirm: { title: null, message: [{ text: 'Rechazar ' }, { tree: parseExpression('folio'), source: 'folio' }], destructive: true } },
  ],
}
const make = (user = { id: 'u', name: 'Ana', isAdmin: false }) => createActionEvaluator({ descriptor, user, companyId: 'c', today: '2026-01-01' })

test('availability follows visibleWhen/enabledWhen and explains a disabled action', () => {
  const ev = make()
  assert.deepEqual(ev.availability(descriptor.actions[0], { estado: 'pendiente', importe: 10 }), { visible: true, enabled: true, reason: null })
  assert.equal(ev.availability(descriptor.actions[0], { estado: 'aprobada', importe: 10 }).visible, false)
  assert.deepEqual(ev.availability(descriptor.actions[0], { estado: 'pendiente', importe: 5000 }), { visible: true, enabled: false, reason: 'Requiere un administrador.' })
  assert.equal(make({ id: 'u', name: 'A', isAdmin: true }).availability(descriptor.actions[0], { estado: 'pendiente', importe: 5000 }).enabled, true)
})

test('selections keep only applicable rows and respect the action limit', () => {
  const ev = make()
  const rows = [{ estado: 'pendiente', importe: 1 }, { estado: 'aprobada', importe: 1 }, { estado: 'pendiente', importe: 2 }, { estado: 'pendiente', importe: 3 }]
  const selection = ev.selection(descriptor.actions[0], rows)
  assert.deepEqual([selection.eligible.length, selection.skipped, selection.overLimit, selection.max], [3, 1, true, 2])
})

test('confirmation text, parameter defaults and validation', () => {
  const ev = make()
  const reject = descriptor.actions[1]
  assert.equal(ev.needsDialog(reject), true)
  assert.equal(ev.needsDialog(descriptor.actions[0]), false)
  assert.deepEqual(ev.confirmText(reject, [{ folio: 'S-9' }]), { title: 'Rechazar', message: 'Rechazar S-9', destructive: true })
  assert.deepEqual(ev.defaults(reject, [{}]), { motivo: 'Sin presupuesto' })
  assert.equal(ev.validate(reject, { motivo: '' }).ok, false)
  assert.equal(ev.validate(reject, { motivo: 'ok' }).ok, true)
  assert.deepEqual(actionsFor(descriptor, 'bulk').map((a) => a.key), ['aprobar'])
})
