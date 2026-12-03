import test from 'node:test'
import assert from 'node:assert/strict'
import { validateManifest } from '../define-module.js'
import { sanitizeHomeSearch } from '../manifest-home-search.js'

const base = { key: 'custom.recepcion', name: 'Recepcion', version: '0.1.0', icon: 'Truck', color: '#2563eb', pwa: { shortName: 'Recepcion', startPath: '/pendientes' } }
const good = {
  intents: [
    { id: 'pendientes', title: 'Recepciones pendientes', terms: ['recepcion', 'equipos'], verbs: ['ver'], action: { type: 'open', path: '/pendientes' } },
    { id: 'serie', title: 'Buscar numero de serie', terms: ['serie'], verbs: ['buscar'], action: { type: 'scope' } },
  ],
  commands: [{ name: 'recepcion', aliases: ['recibir'], category: 'Ir a', intentId: 'pendientes' }],
}

test('a declarative home contract validates', () => {
  assert.equal(validateManifest({ ...base, homeSearch: good }).valid, true)
})

test('malformed and hostile declarations are rejected', () => {
  const bad = (homeSearch) => validateManifest({ ...base, homeSearch })
  assert.equal(bad({ intents: [{ ...good.intents[0], action: { type: 'run', code: 'alert(1)' } }] }).valid, false)
  assert.equal(bad({ intents: [{ ...good.intents[0], action: { type: 'open', path: 'https://evil.test' } }] }).valid, false)
  assert.equal(bad({ intents: [{ ...good.intents[0], action: { type: 'open', path: '/a/../../admin' } }] }).valid, false)
  assert.equal(bad({ intents: [{ ...good.intents[0], action: { type: 'open', path: '/x', url: 'x' } }] }).valid, false)
  assert.equal(bad({ intents: good.intents, commands: [{ name: 'mirai', category: 'Ir a', intentId: 'serie' }] }).valid, false)
  assert.equal(bad({ intents: good.intents, commands: [{ name: 'x1', aliases: ['nota'], category: 'Ir a', intentId: 'serie' }] }).valid, false)
  assert.equal(bad({ intents: good.intents, commands: [{ name: 'ok', category: 'Ir a', intentId: 'otro' }] }).valid, false)
  assert.equal(bad({ intents: good.intents, script: 'x' }).valid, false)
  assert.equal(bad({ intents: Array.from({ length: 9 }, (_, i) => ({ ...good.intents[0], id: `i${i}x` })) }).valid, false)
})

test('runtime sanitizing drops paths outside the module nav and colliding command names', () => {
  const taken = new Set(['recepcion'])
  const out = sanitizeHomeSearch('custom.recepcion', { ...good, intents: [...good.intents, { ...good.intents[0], id: 'fuera', action: { type: 'open', path: '/admin' } }] }, { navPaths: new Set(['/pendientes']), taken })
  assert.deepEqual(out.intents.map((i) => i.id), ['custom.recepcion:pendientes', 'custom.recepcion:serie'])
  assert.equal(out.commands.length, 0)
  const free = sanitizeHomeSearch('custom.recepcion', good, { navPaths: new Set(['/pendientes']), taken: new Set() })
  assert.equal(free.commands[0].intentId, 'custom.recepcion:pendientes')
})

test('homeWidgets pulse is only for count widgets and takes reason/priority', () => {
  const w = { key: 'pend', label: 'Pendientes', kind: 'count', model: 'rec', permission: 'rec.read' }
  assert.equal(validateManifest({ ...base, homeWidgets: [{ ...w, pulse: { priority: 'high', reason: 'Esperan' } }] }).valid, true)
  assert.equal(validateManifest({ ...base, homeWidgets: [{ ...w, pulse: { priority: 'urgent' } }] }).valid, false)
  assert.equal(validateManifest({ ...base, homeWidgets: [{ ...w, pulse: { poll: 5 } }] }).valid, false)
  assert.equal(validateManifest({ ...base, homeWidgets: [{ ...w, kind: 'list', titleField: 'x', pulse: {} }] }).valid, false)
})
