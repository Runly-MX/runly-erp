// Needs the local E2E helpers (.e2e/api.mjs, git-ignored), a test company (PERF_COMPANY_ID) and a session (.e2e/state-home.json) for the UI script. Test data only; the lifecycle script uninstalls and purges its own module.
// H7.1: the installed module's homeSearch + pulse in a real browser (Home composer, Ctrl+K).
import { chromium } from 'playwright'
const BASE = 'http://localhost:5173', STATE = '.e2e/state-home.json', COMPANY = process.env.PERF_COMPANY_ID
const expectGone = process.argv[2] === 'gone'
const browser = await chromium.launch()
const ctx = await browser.newContext({ storageState: STATE, viewport: { width: 1280, height: 800 }, locale: 'es-MX' })
await ctx.addInitScript((id) => localStorage.setItem('runly-active-company', id), COMPANY)
const page = await ctx.newPage()
const ai = []
page.on('request', (r) => { if (r.method() === 'POST' && /\/chat\/(mirai|conversations\/[^/]+\/messages)/.test(r.url())) ai.push(r.url()) })
await page.goto(`${BASE}/app/home?view=inicio`, { waitUntil: 'load' })
const box = page.getByRole('combobox', { name: /Buscar o ir a cualquier/ }).first()
await box.waitFor({ timeout: 120000 })
await page.waitForTimeout(3000)
const checks = []
const check = (n, ok, d) => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${!ok && d ? ' :: ' + d : ''}`) }
async function options(text, wait = 1200) {
  await box.click(); await box.fill(''); await box.pressSequentially(text); await page.waitForTimeout(wait)
  return page.locator('[role="option"]').allTextContents()
}
const has = (list, re) => list.some((t) => re.test(t))
const phrase = await options('ver recepciones')
check(expectGone ? 'phrase no longer suggested' : 'phrase "ver recepciones" suggests the module intent', expectGone ? !has(phrase, /Recepciones pendientes/) : has(phrase, /Recepciones pendientes/), phrase.join(' | ').slice(0, 200))
const slash = await options('/recep')
check(expectGone ? '/recepcion gone' : '/recepcion command listed', expectGone ? !has(slash, /Recepciones pendientes/) : has(slash, /Recepciones pendientes/), slash.join(' | ').slice(0, 200))
const alias = await options('/recibir')
check(expectGone ? 'alias gone' : 'alias /recibir works', expectGone ? !has(alias, /Recepciones pendientes/) : has(alias, /Recepciones pendientes/), alias.join(' | ').slice(0, 200))
const reserved = await options('/mirai')
check('/mirai is not a module command', !has(reserved, /H7 Recepcion/), reserved.join(' | ').slice(0, 200))
const scoped = await options('buscar serie H7-SER-0002')
check(expectGone ? 'serial scope gone' : 'scope intent offered', expectGone ? !has(scoped, /numero de serie/i) : has(scoped, /numero de serie/i) || has(scoped, /H7-SER-0002/), scoped.join(' | ').slice(0, 200))
if (!expectGone) {
  const rec = await options('H7-SER-0002', 5000)
  check('record found from the Home by its serial', has(rec, /H7-SER-0002/), rec.join(' | ').slice(0, 200))
  const mention = await options('@recep')
  check('@ mention suggests the module', has(mention, /Recepcion/i), mention.join(' | ').slice(0, 200))
}
await box.fill('')
await page.keyboard.press('Escape')
await page.waitForTimeout(500)
let pulseText = ''
for (let i = 0; i < 6; i++) {
  pulseText += ' ' + (await page.getByRole('region', { name: /Pulse/ }).allTextContents()).join(' ')
  const next = page.getByRole('button', { name: 'Tarjeta siguiente' })
  if (!(await next.count())) break
  await next.click(); await page.waitForTimeout(400)
}
check(expectGone ? 'pulse card gone' : 'pulse card "2 · Recepciones pendientes"', expectGone ? !/Recepciones pendientes/.test(pulseText) : /2\s*·\s*Recepciones pendientes/.test(pulseText), pulseText.slice(0, 200))
// Ctrl+K shares the engine
await page.keyboard.press('Control+k')
await page.waitForTimeout(800)
const palette = page.getByRole('combobox').last()
await palette.pressSequentially('ver recepciones'); await page.waitForTimeout(1200)
const ck = await page.locator('[role="option"]').allTextContents()
check(expectGone ? 'Ctrl+K: gone' : 'Ctrl+K suggests the module intent', expectGone ? !has(ck, /Recepciones pendientes/) : has(ck, /Recepciones pendientes/), ck.join(' | ').slice(0, 200))
check('zero AI requests during search, commands, mentions and Pulse', ai.length === 0, ai.join(','))
await browser.close()
console.log(checks.every(Boolean) ? 'ALL PASS' : 'HAS FAILURES')
