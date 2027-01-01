// Semantic comparison of two ModuleDefinitions (Phase 5). Not a JSON diff: it matches things by their
// stable identity (entity key, fieldId, action/automation/event key, page node id, permission key) and
// classifies the operational impact of every change. Shared by the ERP API, SDK, Builder and the Hub MCP.
export const IMPACT_ORDER = Object.freeze(['visual', 'compatible', 'backfill', 'migration', 'destructive', 'incompatible'])
export const DIFF_VERSION = 1
const worst = (a, b) => (IMPACT_ORDER.indexOf(b) > IMPACT_ORDER.indexOf(a) ? b : a)

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const TEXT_LIKE = new Set(['text', 'textarea', 'email', 'phone', 'markdown', 'richtext', 'select', 'color'])
const TO_TEXT = new Set(['text', 'textarea', 'markdown', 'richtext'])
// Conversions that keep every existing value valid.
const WIDENING = new Set(['number>decimal', 'date>datetime', 'boolean>text', 'number>text', 'decimal>text'])
const typeChangeImpact = (from, to) => ((TEXT_LIKE.has(from) && TO_TEXT.has(to)) || WIDENING.has(`${from}>${to}`) ? 'migration' : 'destructive')

const keyed = (list, key = 'key') => new Map((list ?? []).map((item) => [item?.[key] ?? item?.name, item]))
const idOf = (field) => field.fieldId ?? `key:${field.key ?? field.name}`

export function diffDefinitions(before, after) {
  const changes = []
  const add = (change) => changes.push({ impact: 'compatible', ...change })
  const compareMaps = (area, a, b, { label = (x) => x?.label ?? x?.key, added = 'compatible', removed = 'destructive', modified = () => ({ impact: 'compatible' }), pathOf = (k) => `${area}.${k}`, extra = {} } = {}) => {
    for (const [k, v] of b) if (!a.has(k)) add({ area, kind: 'added', id: k, path: pathOf(k), label: label(v), impact: added, ...extra })
    for (const [k, v] of a) if (!b.has(k)) add({ area, kind: 'removed', id: k, path: pathOf(k), label: label(v), impact: removed, ...extra })
    for (const [k, v] of b) {
      if (!a.has(k) || same(a.get(k), v)) continue
      const m = modified(a.get(k), v)
      if (m) add({ area, kind: 'modified', id: k, path: pathOf(k), label: label(v), ...extra, ...m })
    }
  }

  const ea = keyed(before?.entities), eb = keyed(after?.entities)
  for (const [key, entity] of eb) if (!ea.has(key)) add({ area: 'entities', kind: 'added', id: key, path: `entities.${key}`, label: entity.label ?? key, impact: 'migration', detail: 'Crea una tabla nueva.' })
  for (const [key, entity] of ea) if (!eb.has(key)) add({ area: 'entities', kind: 'removed', id: key, path: `entities.${key}`, label: entity.label ?? key, impact: 'destructive', detail: 'Elimina la tabla y sus datos de la versión instalada.' })
  for (const [key, next] of eb) {
    const prev = ea.get(key)
    if (!prev) continue
    const base = `entities.${key}`
    if (prev.label !== next.label || prev.pluralLabel !== next.pluralLabel) add({ area: 'entities', kind: 'modified', id: key, path: base, label: next.label, impact: 'visual', detail: 'Cambian las etiquetas.' })
    if (!same(prev.list, next.list)) add({ area: 'entities', kind: 'modified', id: key, path: `${base}.list`, label: next.label, impact: 'visual', detail: 'Cambia el diseño de la lista.' })
    const fa = new Map((prev.fields ?? []).map((f) => [idOf(f), f]))
    const fb = new Map((next.fields ?? []).map((f) => [idOf(f), f]))
    for (const [id, f] of fb) {
      const old = fa.get(id)
      const fkey = f.key ?? f.name
      const at = { path: `${base}.fields.${fkey}`, label: f.label ?? fkey, entity: key, id: f.fieldId ?? fkey }
      if (!old) {
        const computed = f.type === 'formula' || f.type === 'rollup'
        const needsValue = f.required && f.default === undefined
        add({ area: 'fields', kind: 'added', ...at, impact: computed || needsValue ? 'backfill' : 'migration', preflight: Boolean(f.required),
          detail: computed ? 'Calcula el valor de los registros existentes.' : needsValue ? 'Campo obligatorio nuevo: los registros existentes necesitan un valor.' : 'Agrega una columna.' })
        continue
      }
      const oldKey = old.key ?? old.name
      if (oldKey !== fkey) add({ area: 'fields', kind: 'renamed', ...at, from: oldKey, to: fkey, impact: 'migration', detail: 'Renombra la clave; la columna y sus datos se conservan por su identificador estable.' })
      if (old.type !== f.type) add({ area: 'fields', kind: 'modified', ...at, impact: typeChangeImpact(old.type, f.type), preflight: true, detail: `Cambia el tipo de ${old.type} a ${f.type}.` })
      if (!old.required && f.required) add({ area: 'fields', kind: 'modified', ...at, impact: 'backfill', preflight: true, detail: 'El campo pasa a obligatorio: valida los registros existentes.' })
      if (f.type === 'formula' && old.type === 'formula' && (old.expression !== f.expression || old.resultType !== f.resultType)) add({ area: 'formulas', kind: 'modified', ...at, impact: 'backfill', detail: 'La fórmula cambia: se recalculan los registros existentes.' })
      if (f.type === 'rollup' && old.type === 'rollup' && !same(old.rollup, f.rollup)) add({ area: 'rollups', kind: 'modified', ...at, impact: 'backfill', detail: 'El resumen cambia: se recalcula.' })
      if (f.type === 'relation' && old.type === 'relation' && (old.targetEntity !== f.targetEntity || old.onDelete !== f.onDelete)) {
        const retarget = old.targetEntity !== f.targetEntity
        add({ area: 'relations', kind: 'modified', ...at, impact: retarget ? 'destructive' : 'migration', preflight: true, detail: retarget ? 'La relación apunta a otra entidad: los vínculos existentes pueden quedar rotos.' : 'Cambia el comportamiento al desactivar.' })
      }
      if (old.type === 'select' && f.type === 'select') {
        const values = (options) => new Set((options ?? []).map((o) => (typeof o === 'string' ? o : o.value)))
        const gone = [...values(old.options)].filter((v) => !values(f.options).has(v))
        if (gone.length) add({ area: 'fields', kind: 'modified', ...at, impact: 'destructive', preflight: true, detail: `Se quitan opciones que pueden estar en uso: ${gone.join(', ')}.` })
      }
      for (const prop of ['label', 'help', 'placeholder']) if (old[prop] !== f[prop]) add({ area: 'fields', kind: 'modified', ...at, impact: 'visual', detail: `Cambia ${prop}.` })
    }
    for (const [id, f] of fa) if (!fb.has(id)) add({ area: 'fields', kind: 'removed', id: f.fieldId ?? f.key, path: `${base}.fields.${f.key ?? f.name}`, label: f.label ?? f.key, entity: key, impact: 'destructive', detail: 'La columna se archiva; sus datos dejan de usarse (no se borran automáticamente).' })
    compareMaps('uniques', keyed(prev.uniques, 'name'), keyed(next.uniques, 'name'), { label: (x) => x.name, added: 'backfill', removed: 'compatible', pathOf: (k) => `${base}.uniques.${k}`, modified: () => ({ impact: 'backfill', preflight: true }), extra: { entity: key, preflight: true } })
    compareMaps('checks', keyed(prev.checks), keyed(next.checks), { label: (x) => x.message ?? x.key, added: 'backfill', removed: 'compatible', pathOf: (k) => `${base}.checks.${k}`, modified: () => ({ impact: 'backfill', preflight: true }), extra: { entity: key, preflight: true } })
    compareMaps('actions', keyed(prev.actions), keyed(next.actions), { removed: 'compatible', pathOf: (k) => `${base}.actions.${k}`, extra: { entity: key } })
  }
  for (const c of changes) if (c.removed && c.kind === 'removed' && ['uniques', 'checks'].includes(c.area)) c.preflight = false

  compareMaps('automations', keyed(before?.automations), keyed(after?.automations), { removed: 'compatible' })
  compareMaps('events', keyed(before?.customEvents), keyed(after?.customEvents), { removed: 'incompatible', modified: (a, b) => (same(a.payload, b.payload) ? { impact: 'compatible' } : { impact: 'incompatible', detail: 'Cambia la forma del evento: los consumidores pueden romperse.' }) })
  compareMaps('permissions', keyed(before?.permissions), keyed(after?.permissions), { label: (x) => x.name ?? x.key, added: 'compatible', removed: 'compatible', modified: () => ({ impact: 'visual' }) })
  const nav = (d) => new Map((d?.navigation ?? []).map((n) => [n.page ?? n.path, n]))
  compareMaps('navigation', nav(before), nav(after), { added: 'visual', removed: 'visual', modified: () => ({ impact: 'visual' }) })
  const services = (d) => new Map((d?.automations ?? []).flatMap((a) => (a.steps ?? []).filter((s) => s.service).map((s) => [s.service, { key: s.service, label: s.service }])))
  compareMaps('capabilities', services(before), services(after), { added: 'compatible', removed: 'compatible', modified: () => null })

  const pages = (d) => new Map((d?.views ?? []).filter((v) => v.kind === 'COMPOSED').map((v) => [v.key, v]))
  const pa = pages(before), pb = pages(after)
  for (const [k, v] of pb) if (!pa.has(k)) add({ area: 'pages', kind: 'added', id: k, path: `views.${k}`, label: v.schema?.title ?? k, impact: 'visual' })
  for (const [k, v] of pa) if (!pb.has(k)) add({ area: 'pages', kind: 'removed', id: k, path: `views.${k}`, label: v.schema?.title ?? k, impact: 'visual', detail: 'Se quitan también los enlaces a la página.' })
  const flat = (nodes, parent = null, out = new Map()) => { for (const n of nodes ?? []) { out.set(n.id, { node: n, parent }); flat(n.children, n.id, out) } return out }
  for (const [k, v] of pb) {
    const old = pa.get(k)
    if (!old) continue
    const moved = old.schema?.path !== v.schema?.path
    if (moved || old.schema?.title !== v.schema?.title || !same(old.schema?.params, v.schema?.params) || old.schema?.permissionKey !== v.schema?.permissionKey) {
      add({ area: 'pages', kind: 'modified', id: k, path: `views.${k}`, label: v.schema?.title ?? k, impact: moved ? 'compatible' : 'visual', detail: moved ? 'Cambia la dirección: los enlaces guardados dejan de funcionar.' : 'Cambia el título, los parámetros o el permiso.' })
    }
    const na = flat(old.schema?.root), nb = flat(v.schema?.root)
    for (const [id, { node, parent }] of nb) {
      const was = na.get(id)
      const at = { id, path: `views.${k}.${id}`, label: `${node.type} ${id}`, page: k }
      if (!was) { add({ area: 'components', kind: 'added', ...at, impact: node.source || node.actions ? 'compatible' : 'visual' }); continue }
      const strip = (n) => ({ ...n, children: undefined })
      if (!same(strip(was.node), strip(node))) add({ area: 'components', kind: 'modified', ...at, impact: same(was.node.source, node.source) && same(was.node.actions, node.actions) ? 'visual' : 'compatible' })
      if (was.parent !== parent) add({ area: 'components', kind: 'moved', ...at, impact: 'visual', from: was.parent, to: parent })
    }
    for (const [id, { node }] of na) if (!nb.has(id)) add({ area: 'components', kind: 'removed', id, path: `views.${k}.${id}`, label: `${node.type} ${id}`, page: k, impact: 'visual' })
  }
  const others = (d) => new Map((d?.views ?? []).filter((v) => v.kind !== 'COMPOSED' && !v.generated).map((v) => [v.key, v]))
  compareMaps('views', others(before), others(after), { label: (x) => x.schema?.title ?? x.title ?? x.key, added: 'visual', removed: 'visual', modified: () => ({ impact: 'visual' }) })

  const impact = changes.reduce((acc, c) => worst(acc, c.impact), 'visual')
  return {
    diffVersion: DIFF_VERSION,
    impact: changes.length ? impact : 'none',
    summary: { total: changes.length, byImpact: Object.fromEntries(IMPACT_ORDER.map((i) => [i, changes.filter((c) => c.impact === i).length])), preflight: changes.filter((c) => c.preflight).length },
    changes,
    version: (before?.version ?? null) !== (after?.version ?? null) ? { from: before?.version ?? null, to: after?.version ?? null } : null,
    requiresMigration: changes.some((c) => ['migration', 'backfill', 'destructive', 'incompatible'].includes(c.impact)),
    destructive: changes.some((c) => c.impact === 'destructive' || c.impact === 'incompatible'),
  }
}
