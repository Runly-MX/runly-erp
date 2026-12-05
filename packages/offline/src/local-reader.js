// Local responder (F01-B, D3). While the instance is unreachable, GET requests for resources declared
// OFFLINE_READ (offline-capabilities.js) are answered from this device's copy with the same envelope as
// the online route ({ data, pagination }), so screens need no changes. Every answer is gated:
//   - the session must hold `<permission>.read` and the request's company must be the copy's company;
//   - the resource must have been downloaded, and not longer ago than its maxAgeMs;
//   - an incomplete copy never answers "no records": an empty result from it is an error, not a list.
// Responses carry X-Runly-Offline headers so the UI can say it is showing local data and how old it is.
import Dexie from 'dexie'
import { findResource, hasPermission } from './offline-capabilities.js'

// Any Dexie write, in this tab or another one (Dexie relays it over BroadcastChannel), invalidates every
// cached copy. Reading a 50k-record copy from IndexedDB costs ~0.6 s per request (F01-C §15).
let generation = 0
Dexie.on('storagemutated', () => { generation++ })
const CACHE_ENTRIES = 4

const UUID = '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})'
const fold = (value) => String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
const contains = (value, needle) => fold(value).includes(needle)

function localResponse(status, body, coverage) {
  const headers = { 'Content-Type': 'application/json', 'X-Runly-Offline': 'local' }
  if (coverage?.syncedAt) headers['X-Runly-Offline-Synced-At'] = coverage.syncedAt
  if (coverage) headers['X-Runly-Offline-Complete'] = String(Boolean(coverage.complete))
  return new Response(JSON.stringify(body), { status, headers })
}
const unavailable = (code, message, coverage = null) => localResponse(503, { error: { code, message }, code }, coverage)

function paginate(rows, params, { defaultSize = 20, maxSize = 200 } = {}) {
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1)
  const pageSize = Math.min(maxSize, Math.max(1, Number.parseInt(params.get('pageSize') ?? params.get('limit') ?? String(defaultSize), 10) || defaultSize))
  return { data: rows.slice((page - 1) * pageSize, page * pageSize), pagination: { page, pageSize, total: rows.length } }
}

// One collator for every comparison: localeCompare() per pair costs ~10x more on large copies (F01-C §15).
const collator = new Intl.Collator('es', { sensitivity: 'base' })
// ISO timestamps order correctly as plain strings; no locale rules needed.
const PLAIN_KEYS = new Set(['createdAt', 'updatedAt', 'hireDate'])

function sortRows(rows, keys, dir) {
  const sign = dir === 'desc' ? -1 : 1
  return rows.sort((a, b) => {
    for (const key of keys) {
      const x = a[key] ?? '', y = b[key] ?? ''
      const cmp = (typeof x === 'string' || typeof y === 'string') && !PLAIN_KEYS.has(key) ? collator.compare(String(x), String(y)) : x < y ? -1 : x > y ? 1 : 0
      if (cmp) return cmp * sign
    }
    return 0
  })
}

const dateOnly = (iso) => (iso ? String(iso).slice(0, 10) : '')

// ── Contacts (mirrors apps/api/src/services/contacts-service.js list/profile/summary) ──────────────
const CONTACT_SORT = new Set(['name', 'type', 'email', 'phone', 'taxId', 'legalName', 'industry', 'website', 'taxRegime', 'enabled', 'createdAt', 'updatedAt'])

function contactMatches(row, needle) {
  return ['name', 'legalName', 'email', 'phone', 'taxId', 'industry'].some((k) => contains(row[k], needle))
    || (row.tags ?? []).some((tag) => fold(tag) === needle)
    || (row.channels ?? []).some((c) => contains(c.value, needle))
    || (row.persons ?? []).some((p) => contains(p.name, needle))
}

function contactsList(rows, params) {
  const enabled = params.get('enabled') !== 'false'
  const needle = fold(params.get('search') ?? params.get('q') ?? '').trim()
  const [type, tag, from, to] = ['type', 'tag', 'createdFrom', 'createdTo'].map((k) => params.get(k) || null)
  let out = rows.filter((r) => Boolean(r.enabled ?? true) === enabled
    && (!type || r.type === type) && (!tag || (r.tags ?? []).includes(tag))
    && (!from || dateOnly(r.createdAt) >= from) && (!to || dateOnly(r.createdAt) <= to)
    && (!needle || contactMatches(r, needle)))
  const sortBy = params.get('sortBy')
  out = CONTACT_SORT.has(sortBy) ? sortRows(out, [sortBy], params.get('sortDir')) : sortRows(out, ['createdAt'], 'desc')
  return paginate(out, params)
}

function contactsSummary(rows) {
  const byType = {}
  let inactive = 0
  for (const r of rows) {
    if (r.enabled === false) { inactive++; continue }
    byType[r.type] = (byType[r.type] ?? 0) + 1
  }
  return { data: { total: Object.values(byType).reduce((a, b) => a + b, 0), inactive, byType } }
}

function contactTags(rows, params) {
  const needle = fold(params.get('q') ?? '')
  const tags = [...new Set(rows.flatMap((r) => r.tags ?? []))].filter((t) => fold(t).includes(needle))
  return { data: tags.sort(collator.compare).slice(0, 50) }
}

// ── HR (mirrors apps/api/src/services/hr-service.js; omitted fields are null, never invented) ──────
const HR_SORT = { full_name: ['lastName', 'firstName'], hire_date: ['hireDate'], status: ['status'], department: ['department'] }
const fullName = (e) => `${e.firstName ?? ''} ${e.lastName ?? ''}`.trim()

function employeeRow(e) {
  return {
    id: e.id, photo_file_id: null, user_profile_id: e.userProfileId ?? null, full_name: fullName(e),
    first_name: e.firstName ?? '', last_name: e.lastName ?? '', employee_code: e.employeeCode ?? '',
    job_title: e.jobTitle ?? '', department: e.department ?? '', status: e.status, employment_type: e.employmentType ?? '',
    hire_date: dateOnly(e.hireDate), work_email: e.workEmail ?? '', personal_email: null, phone: null,
    work_location: e.workLocation ?? '', manager_name: e.managerName ?? '', termination_date: null,
    emergency_contact_name: null, emergency_contact_phone: null,
  }
}

function employeeFilter(rows, params) {
  const enabledRaw = params.get('enabled')
  const status = params.get('status')
  const needle = fold(params.get('search') ?? params.get('q') ?? '').trim()
  return rows.filter((e) => (enabledRaw === null || Boolean(e.enabled) === (enabledRaw === 'true'))
    && (!status || e.status === status)
    && (!needle || ['firstName', 'lastName', 'employeeCode', 'workEmail', 'jobTitle', 'department'].some((k) => contains(e[k], needle))))
}

function tenureLabel(hireDate) {
  if (!hireDate) return null
  const start = new Date(hireDate), now = new Date()
  const months = (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth())
  if (months < 1) return 'Menos de 1 mes'
  if (months < 12) return `${months} mes${months > 1 ? 'es' : ''}`
  const years = Math.floor(months / 12), rem = months % 12
  return rem > 0 ? `${years} año${years > 1 ? 's' : ''} y ${rem} mes${rem > 1 ? 'es' : ''}` : `${years} año${years > 1 ? 's' : ''}`
}

function employeeRefs(e, related) {
  const byId = (list, id) => (id ? list.find((x) => x.id === id) ?? null : null)
  const sup = byId(related.employees, e.supervisorEmployeeId)
  const dep = byId(related.departments, e.departmentId)
  const job = byId(related.jobTitles, e.jobTitleId)
  return {
    supervisor: sup ? { id: sup.id, firstName: sup.firstName, lastName: sup.lastName, userProfile: sup.userProfileId ? { id: sup.userProfileId } : null, profileImageFileId: null } : null,
    departmentRef: dep ? { id: dep.id, name: dep.name } : null,
    jobTitleRef: job ? { id: job.id, name: job.name } : null,
    userProfile: e.userProfileId ? { id: e.userProfileId } : null,
  }
}

function catalogList(rows, params) {
  const enabledRaw = params.get('enabled')
  const needle = fold(params.get('q') ?? '')
  const limit = Math.min(300, Math.max(1, Number.parseInt(params.get('limit') ?? '100', 10) || 100))
  const out = rows.filter((r) => (enabledRaw === null || Boolean(r.enabled) === (enabledRaw === 'true')) && (!needle || contains(r.name, needle)))
  return { data: sortRows(out, ['name'], 'asc').slice(0, limit) }
}

// Route table: first match wins. `needs` lists the extra resources a view reads (relations).
const ROUTES = [
  { re: /^\/contacts\/summary$/, resource: ['runly.contacts', 'contact'], view: (ctx) => contactsSummary(ctx.rows) },
  { re: /^\/contacts\/tags$/, resource: ['runly.contacts', 'contact'], view: (ctx) => contactTags(ctx.rows, ctx.params) },
  { re: new RegExp(`^/contacts/${UUID}/profile$`), resource: ['runly.contacts', 'contact'], detail: true, byKey: true, view: (ctx) => ({ data: ctx.record }) },
  { re: new RegExp(`^/contacts/${UUID}$`), resource: ['runly.contacts', 'contact'], detail: true, byKey: true, view: (ctx) => ({ data: ctx.record }) },
  { re: /^\/contacts$/, resource: ['runly.contacts', 'contact'], list: true, view: (ctx) => contactsList(ctx.rows, ctx.params) },
  {
    re: new RegExp(`^/hr/employees/${UUID}$`), resource: ['runly.hr', 'employee'], detail: true, needs: ['department', 'job_title'],
    view: (ctx) => {
      const e = ctx.record
      const reportees = sortRows(ctx.rows.filter((r) => r.supervisorEmployeeId === e.id && r.enabled !== false), ['lastName', 'firstName'], 'asc')
        .map((r) => ({ id: r.id, firstName: r.firstName, lastName: r.lastName, status: r.status, userProfile: r.userProfileId ? { id: r.userProfileId } : null, profileImageFileId: null }))
      return { data: { ...e, ...employeeRefs(e, ctx.related), reportees, tenureLabel: tenureLabel(e.hireDate), profileImageFileId: null } }
    },
  },
  {
    re: /^\/hr\/employees$/, resource: ['runly.hr', 'employee'], list: true, needs: ['department', 'job_title'],
    view: (ctx) => {
      const rows = employeeFilter(ctx.rows, ctx.params)
      if (ctx.params.has('page') || ctx.params.has('pageSize')) {
        const keys = HR_SORT[ctx.params.get('sortBy')]
        const sorted = keys ? sortRows(rows, keys, ctx.params.get('sortDir')) : sortRows(rows, ['updatedAt'], 'desc')
        const page = paginate(sorted, ctx.params)
        return { ...page, data: page.data.map(employeeRow) }
      }
      const limit = Math.min(200, Math.max(1, Number.parseInt(ctx.params.get('limit') ?? '50', 10) || 50))
      return { data: sortRows(rows, ['updatedAt'], 'desc').slice(0, limit).map((e) => ({ ...e, ...employeeRefs(e, ctx.related) })) }
    },
  },
  { re: /^\/hr\/departments$/, resource: ['runly.hr', 'department'], list: true, view: (ctx) => catalogList(ctx.rows, ctx.params) },
  { re: /^\/hr\/job-titles$/, resource: ['runly.hr', 'job_title'], list: true, view: (ctx) => catalogList(ctx.rows, ctx.params) },
]

// getCoverage(resource) -> { syncedAt, complete } | null (the last download that reached this resource).
export function createLocalReader({ db, getSession, getCoverage, onServe = () => {}, now = () => Date.now() }) {
  // Views never mutate these arrays or rows (they filter/map into new ones), so a cached copy is safe to share.
  const cache = new Map()
  async function readAll(moduleKey, entityType, companyId) {
    const key = `${moduleKey}|${entityType}|${companyId}`
    const hit = cache.get(key)
    if (hit && hit.generation === generation) return hit.rows
    const seen = generation
    const rows = (await db.offline_records.where('[moduleKey+entityType+id]').between([moduleKey, entityType, ''], [moduleKey, entityType, '￿']).toArray())
      .filter((r) => !r.companyId || r.companyId === companyId).map((r) => r.data)
    cache.delete(key)
    if (cache.size >= CACHE_ENTRIES) cache.delete(cache.keys().next().value)
    if (seen === generation) cache.set(key, { generation: seen, rows }) // a write landed while reading: do not keep it
    return rows
  }

  async function readOne(moduleKey, entityType, id, companyId) {
    const row = await db.offline_records.get([moduleKey, entityType, id])
    return row && (!row.companyId || row.companyId === companyId) ? row.data : null
  }

  // Path relative to the API base -> route match, or null when this request is not served locally.
  function match(path, method = 'GET') {
    if (String(method).toUpperCase() !== 'GET') return null
    const [pathname, query = ''] = String(path).split('?')
    const clean = pathname.replace(/\/+$/, '')
    for (const route of ROUTES) {
      const m = clean.match(route.re)
      if (m) return { route, id: m[1] ?? null, params: new URLSearchParams(query) }
    }
    return null
  }

  async function respond({ route, id, params }, { companyHeader = null } = {}) {
    const resource = findResource(...route.resource)
    const session = await getSession()
    if (!resource || !session?.companyId) return unavailable('OFFLINE_UNAVAILABLE', 'Sin conexión con el servidor.')
    if (companyHeader && companyHeader !== session.companyId) {
      return localResponse(409, { error: { code: 'company_changed', message: 'La empresa activa cambió. Repite la operación.' }, code: 'company_changed' })
    }
    if (!hasPermission(session, `${resource.permission}.read`)) {
      return localResponse(403, { error: { code: 'PERMISSION_DENIED', message: 'No tienes permiso para ver esta información.' }, code: 'PERMISSION_DENIED' })
    }
    const coverage = await getCoverage(resource)
    if (!coverage?.syncedAt) {
      return unavailable('OFFLINE_NOT_DOWNLOADED', 'Sin conexión con el servidor. Esta información aún no se ha guardado en este dispositivo.')
    }
    if (resource.maxAgeMs && now() - Date.parse(coverage.syncedAt) > resource.maxAgeMs) {
      return unavailable('OFFLINE_EXPIRED', 'Sin conexión con el servidor. La copia guardada en este dispositivo es demasiado antigua para mostrarse.', coverage)
    }
    // byKey: the view needs only the record itself, so read one row instead of the whole copy.
    const rows = route.byKey ? [] : await readAll(resource.moduleKey, resource.entityType, session.companyId)
    const related = {
      departments: route.needs?.includes('department') ? await readAll('runly.hr', 'department', session.companyId) : [],
      jobTitles: route.needs?.includes('job_title') ? await readAll('runly.hr', 'job_title', session.companyId) : [],
    }
    related.employees = rows
    const record = !id ? null : route.byKey ? await readOne(resource.moduleKey, resource.entityType, id, session.companyId) : rows.find((r) => r.id === id) ?? null
    if (route.detail && !record) {
      return coverage.complete
        ? localResponse(404, { error: { code: 'NOT_FOUND', message: 'El registro no existe en la copia de este dispositivo.' }, code: 'NOT_FOUND' }, coverage)
        : unavailable('OFFLINE_INCOMPLETE', 'Sin conexión con el servidor. Este registro no está en la copia parcial de este dispositivo.', coverage)
    }
    const body = route.view({ rows, record, related, params })
    if (route.list && !coverage.complete && (body.data?.length ?? 0) === 0) {
      return unavailable('OFFLINE_INCOMPLETE', 'Sin conexión con el servidor. La copia de este dispositivo está incompleta; no se puede confirmar que no haya registros.', coverage)
    }
    onServe({ moduleKey: resource.moduleKey, entityType: resource.entityType, syncedAt: coverage.syncedAt, complete: Boolean(coverage.complete), omitted: resource.omitted ?? [] })
    return localResponse(200, body, coverage)
  }

  return { match, respond }
}
