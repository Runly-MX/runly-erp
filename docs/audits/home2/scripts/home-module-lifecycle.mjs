// Needs the local E2E helpers (.e2e/api.mjs, git-ignored), a test company (PERF_COMPANY_ID) and a session (.e2e/state-home.json) for the UI script. Test data only; the lifecycle script uninstalls and purges its own module.
// H7.1: real lifecycle of a Builder module that declares homeSearch + a pulse count widget,
// against the local instance (test company only). Usage: node --env-file=.env docs/audits/home2/scripts/home-module-lifecycle.mjs [create|check|update|disable|enable|uninstall]
import { login, client } from '../../../../.e2e/api.mjs'
const C = process.env.PERF_COMPANY_ID
const KEY = 'custom.h7recepcion'
const api = client(await login(), C)
const step = process.argv[2] ?? 'create'
const short = (v) => JSON.stringify(v)?.slice(0, 300)
const checks = []
const check = (n, ok, d) => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${d !== undefined && !ok ? ' :: ' + d : ''}`) }
const definition = (extra = {}) => ({
  schemaVersion: 1, key: KEY, name: 'H7 Recepcion', version: '1.0.0', icon: 'PackageCheck', color: '#0EA5E9',
  description: 'Modulo de prueba H7 (se puede desinstalar)', pwa: { shortName: 'H7 Recep', startPath: '/recepciones' }, preset: 'crud',
  entities: [{ key: 'recepcion', label: 'Recepcion', pluralLabel: 'Recepciones', fields: [
    { key: 'serie', label: 'Numero de serie', type: 'text', required: true, searchable: true },
    { key: 'descripcion', label: 'Descripcion', type: 'text' },
    { key: 'estado', label: 'Estado', type: 'select', options: ['pendiente', 'recibida'] },
  ] }],
  homeWidgets: [{ key: 'pendientes', label: 'Recepciones pendientes', entity: 'recepcion', kind: 'count', when: { field: 'estado', op: 'equals', value: 'pendiente' }, pulse: { priority: 'high', reason: 'Esperan recibirse' } }],
  homeSearch: {
    intents: [
      { id: 'pendientes', title: 'Recepciones pendientes', subtitle: 'Equipos por recibir', icon: 'PackageCheck', terms: ['recepcion', 'recepciones'], verbs: ['ver', 'abrir'], action: { type: 'open' } },
      { id: 'serie', title: 'Buscar numero de serie', terms: ['serie'], verbs: ['buscar'], action: { type: 'scope' } },
    ],
    commands: [{ name: 'recepcion', aliases: ['recibir'], category: 'Ir a', intentId: 'pendientes', hint: '/recepcion' }],
  },
  ...extra,
})
async function project() { return ((await api('GET', '/module-builder/projects')).body?.data ?? []).find((p) => p.moduleKey === KEY) }
const runtime = async () => ((await api('GET', '/runtime/modules?slim=1')).body?.data ?? []).find((m) => m.key === KEY || m.moduleKey === KEY)

if (step === 'create') {
  let p = await project()
  if (!p) { const r = await api('POST', '/module-builder/projects', { name: 'H7 Recepcion', moduleKey: KEY, definition: definition() }); check('create project', r.status < 300, `${r.status} ${short(r.body)}`); p = r.body?.data }
  const v = await api('POST', `/module-builder/projects/${p.id}/validate`, {})
  check('validate (homeSearch + pulse accepted)', v.body?.data?.valid === true || v.body?.valid === true, short(v.body?.data?.errors ?? v.body))
  for (const [label, homeSearch] of [
    ['reserved command (mirai)', { intents: [{ id: 'x1', title: 'X', terms: ['x'], action: { type: 'open' } }], commands: [{ name: 'mirai', category: 'Ir a', intentId: 'x1' }] }],
    ['arbitrary route', { intents: [{ id: 'x1', title: 'X', terms: ['x'], action: { type: 'open', path: 'https://evil.test' } }] }],
    ['script action', { intents: [{ id: 'x1', title: 'X', terms: ['x'], action: { type: 'run', code: 'alert(1)' } }] }],
  ]) {
    await api('PATCH', `/module-builder/projects/${p.id}`, { definition: definition({ homeSearch }) })
    const bad = await api('POST', `/module-builder/projects/${p.id}/validate`, {})
    check('validate rejects ' + label, (bad.body?.data?.valid ?? bad.body?.valid) === false, short(bad.body?.data?.errors))
  }
  await api('PATCH', `/module-builder/projects/${p.id}`, { definition: definition() })
  const pub = await api('POST', `/module-builder/projects/${p.id}/publish`, {})
  check('publish + install', pub.status === 200, `${pub.status} ${short(pub.body)}`)
  for (const [serie, estado] of [['H7-SER-0001', 'pendiente'], ['H7-SER-0002', 'pendiente'], ['H7-SER-0003', 'recibida']]) {
    const r = await api('POST', '/h7recepcion/recepcions', { serie, descripcion: 'Equipo ' + serie, estado })
    check('record ' + serie, r.status < 300, `${r.status} ${short(r.body)}`)
  }
}
if (step === 'check' || step === 'create') {
  const m = await runtime()
  check('runtime manifest carries homeSearch', Boolean(m?.manifest?.homeSearch?.intents?.length), short(m?.manifest && Object.keys(m.manifest)))
  console.log('navigation', short(m?.manifest?.navigation ?? m?.navigation))
  const w = await api('GET', `/home-widgets/${KEY}/pendientes`)
  check('pulse widget count = 2', (w.body?.data?.total ?? w.body?.total) === 2, `${w.status} ${short(w.body)}`)
  const s = await api('GET', `/search?q=${encodeURIComponent('H7-SER-0002')}&limit=10`)
  const titles = (s.body?.data?.groups ?? s.body?.groups ?? []).flatMap((g) => (g.items ?? []).map((i) => `${g.source ?? g.id}:${i.title}`))
  check('federated search finds the record by its searchable serial', titles.some((t) => t.includes('H7-SER-0002')), short(titles))
}
if (step === 'update') {
  const p = await project()
  const next = definition({ version: '1.1.0' }); next.homeSearch.intents.push({ id: 'nueva', title: 'Nueva recepcion H7', terms: ['recepcion'], verbs: ['crear'], create: true, action: { type: 'open' } })
  const saved = await api('PATCH', `/module-builder/projects/${p.id}`, { definition: next })
  check('save v1.1.0', saved.status < 300, short(saved.body))
  const pub = await api('POST', `/module-builder/projects/${p.id}/publish`, {})
  check('publish update', pub.status === 200, `${pub.status} ${short(pub.body)}`)
  const m = await runtime()
  check('manifest now has 3 intents', m?.manifest?.homeSearch?.intents?.length === 3, short(m?.manifest?.homeSearch))
}
if (step === 'disable') { const r = await api('POST', `/modules/${KEY}/disable`, {}); check('disable', r.status < 300, short(r.body)); const m = await runtime(); check('runtime lists it disabled or not at all', !m || m.enabled === false || m.status !== 'INSTALLED', short(m && { s: m.status, e: m.enabled })) }
if (step === 'enable') { const r = await api('POST', `/modules/${KEY}/enable`, {}); check('enable', r.status < 300, short(r.body)) }
if (step === 'uninstall') { const r = await api('POST', `/modules/${KEY}/uninstall`, { mode: 'purge-owned-tables', confirmation: 'ACEPTO' }); console.log('uninstall', r.status, short(r.body)); const m = await runtime(); check('no longer installed', !m || m.status !== 'INSTALLED', short(m && m.status)) }
console.log(checks.every(Boolean) ? 'ALL PASS' : 'HAS FAILURES')
