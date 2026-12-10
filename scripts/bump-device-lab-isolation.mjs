// F06-FRC isolation check for the running device lab (scripts/bump-device-lab.mjs start). Read-only apart from the
// sign-ins of the lab's own disposable accounts. Checks: preflight (identity, runtime config, /health, database),
// one company and only lab people in the disposable database, every lab account a member of the lab company only,
// Bump access granted there, a foreign company header refused, and the browser guard blocking the shared dev pair.
//   node scripts/bump-device-lab-isolation.mjs
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { E2E_COMPANY_ID, bumpLabPreflight, labAccounts } from './lib/bump-lab.mjs'

let checks = 0; const failures = []
const check = (name, ok, detail = '') => { checks++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` (${JSON.stringify(detail)})` : ''}`); if (!ok) failures.push(name) }

const lab = await bumpLabPreflight()
const id = lab.identity
check('preflight: identity, runtime config, /health and database belong to the device lab', id.kind === 'device-lab')
const { company, users } = labAccounts(id)
const sql = (q) => execFileSync('docker', ['exec', 'runly-bump-device-lab-supabase-db', 'psql', '-U', 'postgres', '-At', '-c', q], { encoding: 'utf8' }).trim()
check('disposable database: exactly one company, the lab one', sql('select count(*) from company') === '1' && sql('select id from company') === company)
// The MirAI bot profile (is_bot, created by the API on demand) is not a person and is not counted.
const emails = sql('select email from user_profile where not is_bot order by email').split('\n').filter(Boolean)
check('disposable database: only lab people (@bump-lab.test)', emails.length > 0 && emails.every((e) => e.endsWith('@bump-lab.test')), emails.length)

const login = async (u) => (await (await fetch(`${id.api}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(u) })).json())?.data?.access_token
const access = (token, companyId) => fetch(`${id.api}/games/bump/access`, { headers: { authorization: `Bearer ${token}`, 'x-runly-company-id': companyId } })
for (const [i, u] of users.entries()) {
  const token = await login(u)
  check(`account ${i + 1}: signs in on the lab API`, Boolean(token))
  if (!token) continue
  const rows = sql(`select m.company_id from membership m join user_profile p on p.id = m.user_id where p.email = '${u.identifier.replace(/'/g, "''")}' and m.enabled`).split('\n').filter(Boolean)
  check(`account ${i + 1}: member of the lab company only`, rows.length === 1 && rows[0] === company, rows.length)
  const own = await access(token, company)
  const body = own.ok ? await own.json() : null
  check(`account ${i + 1}: Bump available in the lab company`, own.ok && body?.online === true && body?.mode === 'labs', body ? { mode: body.mode, online: body.online } : own.status)
  for (const [what, other] of [['the shared E2E company id', E2E_COMPANY_ID], ['a random company id', randomUUID()]]) {
    const r = await access(token, other)
    check(`account ${i + 1}: ${what} refused`, r.status === 401 || r.status === 403 || r.status === 404, r.status)
  }
}

// Browser guard: a page of the lab cannot reach the shared dev pair or send another company header.
const b = lab.wrap(await chromium.launch())
const page = await (await b.newContext()).newPage()
await page.goto(`${id.web}/runtime-config.js`)
for (const target of ['http://localhost:4010/health', 'http://localhost:5173/']) {
  const reached = await page.evaluate((u) => fetch(u).then(() => true, () => false), target)
  check(`guard: the lab browser cannot reach ${new URL(target).origin}`, !reached)
}
await b.close()
check('guard: the blocked requests were recorded, nothing else', lab.violations.length === 2 && lab.violations.every((v) => /4010|5173/.test(JSON.stringify(v))), lab.violations.length)

console.log(`\n${checks - failures.length}/${checks} checks passed`)
process.exit(failures.length ? 1 : 0)
