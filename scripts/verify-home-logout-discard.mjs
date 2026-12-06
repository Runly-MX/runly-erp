// Home 2.2 closure: logout discards the work session's temporary recognitions BEFORE signing out, and starts a new work session id.
// Uses the existing E2E user of the private dev pair (web 5290 / API 4090); the /content/temp endpoint is observed, not created.
//   node scripts/verify-home-logout-discard.mjs
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
const WEB = process.env.E2E_WEB ?? 'http://localhost:5290'
let checks = 0; const failures = []
const check = (n, ok, d = '') => { checks += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${d ? ` (${d})` : ''}`); if (!ok) failures.push(n) }
const browser = await chromium.launch(); const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage()
const seen = []
await page.route('**/content/temp', (route) => { const r = route.request(); seen.push({ method: r.method(), session: r.headers()['x-work-session'], auth: Boolean(r.headers().authorization), t: Date.now() }); route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":{"discarded":0}}' }) })
let signedOutAt = 0; page.on('request', (r) => { if (/\/auth\/v1\/logout/.test(r.url())) signedOutAt = Date.now() })
const login = async () => { await page.goto(WEB + '/'); await page.locator('#identifier').fill(env.E2E_USER_EMAIL); await page.locator('input[type="password"]').fill(env.E2E_USER_PASSWORD); await page.locator('button[type="submit"]').click(); await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 }); await page.waitForTimeout(1500) }
const logout = async () => { const triggers = page.locator('[aria-haspopup="menu"]'); const n = await triggers.count(); for (let i = 0; i < n; i += 1) { await triggers.nth(i).click().catch(() => {}); if (await page.getByText('Cerrar sesión').first().isVisible().catch(() => false)) break; await page.keyboard.press('Escape') } await page.getByText('Cerrar sesión').first().click(); await page.locator('#identifier').waitFor({ timeout: 30000 }) }
await login(); await logout()
const first = seen.find((s) => s.method === 'DELETE')
check('logout sends DELETE /content/temp for the work session with the token', Boolean(first?.auth) && /^ws-[0-9a-f]{32}$/.test(first?.session ?? ''), first?.session?.slice(0, 8))
check('the discard is sent before the sign-out request', first && signedOutAt > 0 && first.t <= signedOutAt, `${signedOutAt - (first?.t ?? 0)} ms before`)
await login(); await logout()
const second = seen.filter((s) => s.method === 'DELETE')[1]
check('the next login uses a different work session id', Boolean(second) && second.session !== first?.session, `${first?.session?.slice(0, 8)} vs ${second?.session?.slice(0, 8)}`)
await browser.close()
console.log(`\n${checks - failures.length}/${checks} logout checks passed`); if (failures.length) process.exit(1)
