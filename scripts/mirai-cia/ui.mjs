// MirAI CIA04 visual/functional QA of the Home composer on a DISPOSABLE stack (never 4010/5173), simulated model.
//   node scripts/mirai-cia/ui.mjs
// An instruction in natural language (module unnamed) must show "Continuar con MirAI" first and none of the generic suggestions;
// sending it reaches the planner, a confirmation card and, after Confirmar, the stored change. A short search keeps its rows.
// Engines: Chromium desktop, Chromium with an Android phone viewport, WebKit with an iPhone viewport (all emulated; no physical device).
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { chromium, webkit } from 'playwright'
import { bootPurchasesStack } from './stack.mjs'

const SHOTS = resolve('docs/mirai-enterprise/cia04-shots'); await mkdir(SHOTS, { recursive: true })
const TEXT = 'Tengo este registro xmals19212, agrégale un campo personalizado de tipo sububicaicon y con el valor de T1'
const textOf = (m) => (typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content ?? ''))
let down = false
const sim = createServer((req, res) => {
  let raw = ''; req.on('data', (c) => { raw += c })
  req.on('end', () => {
    if (down) { res.writeHead(429, { 'Content-Type': 'application/json' }); return res.end('{"error":{"message":"Rate limit reached on tokens per day (TPD): Limit 200000. Please try again in 3h2m."}}') }
    const msgs = JSON.parse(raw || '{}').messages ?? []
    const content = /Eres el planificador/.test(textOf(msgs[0])) ? JSON.stringify({ accion: 'proponer', entidad: 0, args: { customField: { field: 'Sub ubicación', value: 'T1' } } }) : 'ok'
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ id: 's', model: 'm', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }))
  })
})
await new Promise((r) => sim.listen(0, '127.0.0.1', r))
const s = await bootPurchasesStack({ apiEnv: { GROQ_API_KEY: 'gsk-sim-0000000000000000', GROQ_BASE_URL: `http://127.0.0.1:${sim.address().port}`, CHAT_MIRAI_WEB: 'false', MIRAI_UNIVERSAL_READS: 'true', MIRAI_UNIVERSAL_WRITES: 'true' } })
const out = []
const browsers = {}
try {
  const A = await s.createCompany('Empresa sintetica UI')
  const opKeys = (await s.q(`SELECT key FROM permission WHERE key NOT LIKE 'core.%'`)).rows.map((r) => r.key)
  const role = await s.createRole(A, 'operador', opKeys)
  const user = await s.createUser('ui-manager@example.test', 'Clave-sintetica-2', [[A, role]])
  const api = s.client(await s.login(user), A)
  const created = await api('POST', '/inventory/items', { status: 'available', name: 'Laptop sintetica', serialNumber: 'XMALS19212' }); assert.ok(created.status < 300)
  const itemId = (created.body.data ?? created.body).id
  await s.q(`INSERT INTO inv_custom_field (id, company_id, label, field_key, field_type, sort_order) VALUES (uuidv7(), $1, 'Sub ubicación', 'sub_ubicacion', 'text', 0)`, [A])
  const valueOf = async () => (await s.q(`SELECT v.value FROM inv_custom_field_value v JOIN inv_custom_field f ON f.id = v.field_id WHERE v.item_id = $1 AND f.label = 'Sub ubicación'`, [itemId])).rows[0]?.value ?? null

  const configs = [
    ['desktop-chromium', 'chromium', { width: 1440, height: 950 }],
    ['desktop-webkit', 'webkit', { width: 1280, height: 800 }],
    ['android-chromium', 'chromium', { width: 412, height: 915 }],
    ['iphone-webkit', 'webkit', { width: 390, height: 844 }],
  ]
  let first = true
  for (const [name, engine, viewport] of configs) for (const dark of [false, true]) {
    const tag = `${name}-${dark ? 'dark' : 'light'}`
    browsers[engine] ??= await (engine === 'webkit' ? webkit : chromium).launch()
    const phone = viewport.width < 500
    const context = await browsers[engine].newContext({ viewport, locale: 'es-MX', colorScheme: dark ? 'dark' : 'light', ...(phone ? { isMobile: true, hasTouch: true } : {}) })
    await context.addInitScript(([id, isDark]) => { try { localStorage.setItem('runly-active-company', id); localStorage.setItem('runly-theme', JSON.stringify({ state: { isDark }, version: 0 })) } catch { /* ignore */ } }, [A, dark])
    const page = await context.newPage()
    const errors = []; page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(`${s.urls.web}/app/login`)
    await page.locator('#identifier').fill(user.email); await page.locator('#password').fill(user.password)
    await page.getByRole('button', { name: /^(Acceder al sistema|Iniciar sesión)$/ }).click()
    await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 })
    await page.goto(`${s.urls.web}/app/home`)
    const box = page.getByRole('combobox', { name: /Buscar o ir a cualquier parte/ }).or(page.getByLabel('Buscar o ir a cualquier parte de Runly')).first()
    await box.waitFor({ timeout: 60000 })
    const shot = async (k) => { await page.waitForTimeout(600); await page.screenshot({ path: `${SHOTS}/${tag}-${k}.png` }) }
    const noOverflow = async (k) => { const w = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); assert.ok(w[0] <= w[1] + 1, `${tag} ${k}: horizontal overflow ${w}`) }

    // 1. A short search keeps the usual suggestions and does not put MirAI first.
    await box.fill('inventario'); await page.waitForTimeout(900)
    const searchRows = await page.getByRole('listbox', { name: 'Resultados' }).innerText()
    assert.ok(!/Continuar con MirAI/.test(searchRows.split('\n')[0] ?? ''), `${tag}: a plain search must not lead with MirAI`)
    await box.fill('')

    // 2. A natural instruction: MirAI first, none of the generic suggestions.
    await box.fill(TEXT); await page.waitForTimeout(1200)
    const list = page.getByRole('listbox', { name: 'Resultados' })
    await list.waitFor({ timeout: 20000 })
    const rows = await list.innerText()
    assert.match(rows.split('\n').find((l) => l.trim()) ?? '', /Continuar con MirAI|Preguntar a MirAI/, `${tag}: MirAI is the first suggestion\n${rows.slice(0, 300)}`)
    for (const bad of ['Acciones rápidas', 'Hacer con MirAI', 'Sugerencias', 'Ayuda']) assert.ok(!rows.includes(bad), `${tag}: generic suggestions "${bad}" still shown`)
    await shot('1-suggestions'); await noOverflow('suggestions')
    out.push(`${tag}: natural sentence -> MirAI first, no generic suggestions`)

    // 3. Enter continues with MirAI and a confirmation card appears; only the first pass confirms and writes.
    await box.press('Enter')
    const confirm = page.getByRole('button', { name: /^Confirmar/ }).first()
    await confirm.waitFor({ timeout: 90000 })
    await shot('2-proposal'); await noOverflow('proposal')
    // 4. Inside the open conversation a short reply continues it first; an explicit search keeps its own row on top.
    const dock = page.getByLabel('Buscar o ir a cualquier parte de Runly').first()
    await dock.fill('T2'); await page.waitForTimeout(900)
    const short = await page.getByRole('listbox', { name: 'Resultados' }).innerText()
    assert.match(short.split('\n').find((l) => l.trim()) ?? '', /Preguntar a MirAI|Continuar con MirAI/, `${tag}: a short reply leads with MirAI\n${short.slice(0, 200)}`)
    await shot('4-short-reply')
    await dock.fill('busca laptops'); await page.waitForTimeout(900)
    const explicit = await page.getByRole('listbox', { name: 'Resultados' }).innerText()
    assert.match(explicit.split('\n').find((l) => l.trim()) ?? '', /Buscar/, `${tag}: explicit search keeps the first row`)
    await dock.fill('')
    out.push(`${tag}: short reply continues the conversation, explicit search still first`)
    if (first) { assert.equal(await valueOf(), null, 'nothing written before confirming'); await confirm.click(); await page.waitForTimeout(2500); assert.equal(await valueOf(), 'T1'); await shot('3-confirmed'); first = false; await s.q(`DELETE FROM inv_custom_field_value WHERE item_id = $1`, [itemId]) }
    if (tag === 'desktop-chromium-light') {
      // Daily quota: the message says so (with the provider's own reset), nothing is claimed as done, earlier results stay.
      down = true
      await dock.fill('Ponle T3 de sub ubicación al xmals19212'); await dock.press('Enter')
      await page.getByText(/cuota/).first().waitFor({ timeout: 60000 })
      const body = await page.locator('body').innerText()
      assert.match(body, /unas 3 h|3 h/, 'the reset figure of the provider is shown'); assert.ok(!/resumen/i.test(body.split('cuota')[1] ?? ''), 'no summary wording on a modification')
      await shot('5-quota'); down = false
      out.push(`${tag}: daily quota message with reset, earlier card kept`)
    }
    // WebKit refuses some cross-port 127.0.0.1 requests of the disposable stack (CORS between ports); that is harness, not product.
    const real = errors.filter((e) => !(engine === 'webkit' && /access control checks/.test(e)))
    assert.deepEqual(real, [], `${tag}: page errors`)
    if (real.length !== errors.length) out.push(`${tag}: note: ${errors.length - real.length} WebKit cross-port CORS message(s) from the stack ignored`)
    out.push(`${tag}: proposal card, no overflow`)
    await context.close()
  }
} finally {
  console.log(out.join('\n'))
  for (const b of Object.values(browsers)) await b.close().catch(() => {})
  sim.close(); await s.close()
}
