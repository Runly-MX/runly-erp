#!/usr/bin/env node
// F03-D checkpoint 0: the central Edge panel (Identity > Dispositivos) exercised in a REAL browser with REAL sessions.
// Disposable Supabase stack in Docker (GoTrue, never the shared database), every migration + seed, the working tree's
// API and web on their own ports, Chromium, two roles (administrator, read-only) and a REAL hybrid Edge process linked
// through an HTTPS front (lab CA) to that API. Ports 4010/5173 are never touched. Synthetic keys and data only.
//   node apps/api/scripts/verify-edge-central-panel.mjs [--keep]    -> RESULT: PASS|FAIL, captures in .artifacts/
import { spawn, execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { createStudioStack, command } from '../../../scripts/fixtures/studio/supabase-stack.mjs'
import { startRealBackend } from './offline-real-backend.mjs'
import { startEdgeProcess, runEdgeCli } from './verify-edge-service.mjs'
import { edgeCall, adminLogin, provisionDevice, devicePost } from './edge-device-client.mjs'
import { createTerminal } from '../src/routes/pos/__fixtures__/offline-terminal.js'
import { createEdgeCa, issueServerCert } from '../src/edge/edge-pki.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
process.chdir(root)
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 400)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const keep = process.argv.includes('--keep')
const shots = join(root, '.artifacts', `f03d-panel-${process.pid}`)
const linkCli = (args) => new Promise((res, rej) => execFile(process.execPath, [join(root, 'apps/api/scripts/edge.mjs'), 'link', ...args], { cwd: join(root, 'apps/api'), encoding: 'utf8' },
  (err, stdout, stderr) => { const out = (stdout || stderr || '').trim().split('\n').pop(); try { res(JSON.parse(out)) } catch { rej(err ?? new Error(out)) } }))
const projection = () => readFileSync(join(root, 'prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8').match(/CREATE FUNCTION commerce_balance_projection\(\)[\s\S]*?END \$\$;\s*CREATE TRIGGER commerce_balance_projection[^\n]*/)[0]

let stack, api, web, browser, front, edge, E, db, lastPage
const work = mkdtempSync(join(tmpdir(), 'runly-f03d-panel-'))
try {
  // ---------- disposable stack ----------
  stack = await createStudioStack({ apiImage: 'runly-studio-verify:api-51e005589bad' })
  const dbUrl = `postgresql://postgres:${stack.secret.SUPABASE_POSTGRES_PASSWORD}@127.0.0.1:${stack.ports.db}/postgres`
  const q = (sql, params) => stack.pool.query(sql, params)
  await stack.compose(['up', '-d', '--wait', '--wait-timeout', '180', 'supabase-db', 'supabase-auth', 'supabase-rest', 'supabase-realtime', 'supabase-storage', 'supabase-kong'], { log: join(stack.directory, 'startup.log') })
  await stack.verifyTarget()
  const prismaCli = createRequire(resolve('package.json')).resolve('prisma/build/index.js')
  const env = { ...process.env, DIRECT_URL: dbUrl, DATABASE_URL: dbUrl }
  await command(process.execPath, [prismaCli, 'migrate', 'deploy'], { env, log: join(stack.directory, 'migrate.log') })
  await command(process.execPath, [resolve('prisma/seed.js')], { env, log: join(stack.directory, 'seed.log') })
  // Same storage guard the instance installer creates for the private Notes bucket (the seed expects it).
  await stack.compose(['exec', '-T', 'supabase-db', 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c',
    `CREATE OR REPLACE FUNCTION storage.runly_notes_require_private_bucket() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS
    'BEGIN IF NEW.id IN (''runly-notes'',''atlas-notes'') AND NEW.public THEN RAISE EXCEPTION ''NOTES_BUCKET_MUST_REMAIN_PRIVATE''; END IF; RETURN NEW; END;';
    CREATE TRIGGER runly_notes_bucket_private_v1 BEFORE INSERT OR UPDATE ON storage.buckets FOR EACH ROW EXECUTE FUNCTION storage.runly_notes_require_private_bucket();`], { log: join(stack.directory, 'notes-guard.log') })
  await q(`UPDATE runly_module SET enabled = true, status = 'INSTALLED' WHERE key IN ('runly.pos','runly.catalog','runly.identity')`)
  await q(`INSERT INTO instance_config(key,value,updated_at) VALUES ('initialized','true',now()) ON CONFLICT(key) DO UPDATE SET value='true'`)
  const apiEnv = {
    NODE_ENV: 'production', RUNLY_API_PORT: String(stack.ports.api), DATABASE_URL: dbUrl, DIRECT_URL: dbUrl,
    SUPABASE_URL: stack.urls.kong, RUNLY_SUPABASE_PUBLIC_URL: stack.urls.kong, SUPABASE_ANON_KEY: stack.secret.SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: stack.secret.SUPABASE_SERVICE_ROLE_KEY, SUPABASE_JWT_SECRET: stack.secret.SUPABASE_JWT_SECRET,
    JWT_SECRET: stack.secret.SUPABASE_JWT_SECRET, RUNLY_SKIP_DB_INIT: '1', CORS_ORIGIN: stack.urls.web, RUNLY_MCP_ENABLED: 'false',
    GROQ_API_KEY: '', TAVILY_API_KEY: '', LIVEKIT_URL: '', SMTP_HOST: '', OPENROUTER_API_KEY: '', AI_GATEWAY_API_KEY: '', AI_LOCAL_ENABLED: 'false',
    RUNLY_OFFLINE_ALLOW_DB_KEY: 'true', EDGE_DELEGATION_TTL_MS: String(24 * 3600_000),
  }
  const apiLog = []
  api = spawn(process.execPath, [resolve('apps/api/src/index.js')], { env: { ...process.env, ...apiEnv }, stdio: ['ignore', 'pipe', 'pipe'] })
  api.stdout.on('data', (c) => apiLog.push(String(c))); api.stderr.on('data', (c) => apiLog.push(String(c)))
  for (let i = 0; i < 120; i++) { try { if ((await fetch(`${stack.urls.api}/health`)).ok) break } catch { /* booting */ } await sleep(500) }
  const require = createRequire(resolve('apps/desktop/package.json'))
  for (const k of Object.keys(process.env)) if (k.startsWith('VITE_')) delete process.env[k]
  const { build, preview } = await import(pathToFileURL(require.resolve('vite')).href)
  const config = { base: '/', root: resolve('apps/desktop'), configFile: resolve('apps/desktop/vite.config.js'), envDir: stack.directory, logLevel: 'error',
    define: { 'import.meta.env.VITE_RUNLY_API_URL': JSON.stringify(stack.urls.api), 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(stack.urls.kong), 'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(stack.secret.SUPABASE_ANON_KEY) },
    build: { outDir: join(stack.directory, 'web'), emptyOutDir: true }, preview: { host: '127.0.0.1', port: stack.ports.web, strictPort: true } }
  await build(config); web = await preview(config)

  // ---------- tenant: company, POS outlet/terminal/product, two roles, two real auth users ----------
  db = new PrismaClient({ adapter: new PrismaPg({ connectionString: dbUrl }) })
  const uuid = async () => (await db.$queryRaw`SELECT uuidv7()::text id`)[0].id
  const company = await db.company.create({ data: { id: await uuid(), name: 'Empresa Panel', slug: `panel-${Date.now()}` } })
  const A = company.id
  for (const key of ['runly.pos', 'runly.catalog', 'runly.identity']) {
    const mod = await db.runlyModule.findUnique({ where: { key } })
    if (mod) await db.companyModule.upsert({ where: { companyId_moduleId: { companyId: A, moduleId: mod.id } }, update: { enabled: true }, create: { companyId: A, moduleId: mod.id, enabled: true } }).catch(() => {})
  }
  const outlet = await db.posOutlet.create({ data: { id: await uuid(), companyId: A, name: 'Sucursal Centro' } })
  const T1 = await uuid()
  await db.posTerminal.create({ data: { id: T1, companyId: A, outletId: outlet.id, name: 'Caja 1' } })
  await db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  await db.posSettings.create({ data: { companyId: A, mode: 'RETAIL', currency: 'MXN', defaultTaxRate: 16, pricesIncludeTax: true } })
  const P = await db.catalogProduct.create({ data: { id: await uuid(), companyId: A, name: 'Producto panel', slug: `pp-${Date.now()}`, price: '100.00', currency: 'MXN', barcode: '7500000000028', trackStock: true, stock: 50, productType: 'SIMPLE' } })
  await db.catalogStockBalance.create({ data: { companyId: A, productId: P.id, outletId: outlet.id, scope: 'OUTLET', quantity: 50 } })
  const role = async (key, like) => {
    const r = (await q(`INSERT INTO role(id,company_id,key,name,updated_at) VALUES(uuidv7(),$1,$2,$2,now()) RETURNING id`, [A, key])).rows[0]
    await q(`INSERT INTO role_permission(id,role_id,permission_id) SELECT uuidv7(),$1,id FROM permission WHERE key LIKE ANY($2::text[])`, [r.id, like])
    return r.id
  }
  const adminRole = await role('panel-admin', ['identity.%', 'pos.%', 'catalog.%'])
  const readerRole = await role('panel-reader', ['identity.access', 'identity.devices.read', 'identity.users.read'])
  const { createClient } = createRequire(resolve('apps/api/package.json'))('@supabase/supabase-js')
  const sb = createClient(stack.urls.kong, stack.secret.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const user = async (email, roleId) => {
    const password = `Lab-${Math.random().toString(36).slice(2)}-Aa1!`
    const { data, error } = await sb.auth.admin.createUser({ email, password, email_confirm: true })
    if (error) throw error
    const id = (await q(`INSERT INTO user_profile(id,auth_user_id,display_name,email,updated_at) VALUES(uuidv7(),$1,$2,$3,now()) RETURNING id`, [data.user.id, email.split('@')[0], email])).rows[0].id
    await q(`INSERT INTO membership(id,company_id,user_id,role_id,updated_at) VALUES(uuidv7(),$1,$2,$3,now())`, [A, id, roleId])
    return { email, password, id }
  }
  const admin = await user('admin.panel@lab.test', adminRole), reader = await user('lectura.panel@lab.test', readerRole)
  const cashier = await user('cajero.panel@lab.test', adminRole)
  const login = async (who) => (await (await fetch(`${stack.urls.api}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: who.email, password: who.password }) })).json()).data?.access_token
  const call = async (who, method, path, body) => { const r = await fetch(`${stack.urls.api}${path}`, { method, headers: { Authorization: `Bearer ${await login(who)}`, 'X-Runly-Company-Id': A, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, body: await r.json().catch(() => null) } }

  // ---------- HTTPS front for the Edge (the API itself serves plain HTTP on loopback) ----------
  const ca = createEdgeCa({ edgeId: 'lab-central-front' })
  const tls = issueServerCert({ caCertPem: ca.caCertPem, caKeyPem: ca.caKeyPem, edgeId: 'lab-central-front', names: ['127.0.0.1', 'localhost'] })
  const faults = { offline: false }
  front = createServer({ key: tls.keyPem, cert: tls.chainPem, minVersion: 'TLSv1.2' }, async (req, res) => {
    if (faults.offline) return req.socket.destroy()
    const chunks = []; for await (const ch of req) chunks.push(ch)
    const headers = { ...req.headers }; delete headers.host; delete headers['content-length']
    const r = await fetch(`${stack.urls.api}${req.url}`, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) })
    const out = Buffer.from(await r.arrayBuffer()); const h = Object.fromEntries(r.headers); delete h['content-length']; delete h['content-encoding']
    res.writeHead(r.status, h); res.end(out)
  })
  await new Promise((r) => front.listen(0, '127.0.0.1', r))
  const centralUrl = `https://127.0.0.1:${front.address().port}`
  writeFileSync(join(work, 'central-ca.pem'), ca.caCertPem)

  // P0: on the FULL API the device- and Edge-authenticated routes answer their own proof checks, not the session guard.
  const probe = async (method, path) => { const r = await fetch(`${stack.urls.api}${path}`, { method, headers: { 'content-type': 'application/json' }, body: method === 'POST' ? '{}' : undefined }); return { status: r.status, body: await r.json().catch(() => null) } }
  const pDev = await probe('GET', '/offline-devices/sync/catalog'), pEnroll = await probe('POST', '/edge-central/enroll'), pState = await probe('GET', '/edge-central/edge/state')
  step('P0. full API: device sync, Edge enrollment and Edge sync are reached without a user session and refuse with their own proof codes (never the session guard)',
    pDev.body?.code === 'BAD_PROOF' && pEnroll.body?.code === 'VALIDATION_ERROR' && pState.body?.code === 'EDGE_UNAUTHENTICATED', `${pDev.status}/${pDev.body?.code ?? pDev.body?.error} ${pEnroll.status}/${pEnroll.body?.code ?? pEnroll.body?.error} ${pState.status}/${pState.body?.code ?? pState.body?.error}`)

  // ---------- browser ----------
  browser = await chromium.launch()
  const errors = []
  const open = async (who, { dark = false } = {}) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'es-MX', colorScheme: dark ? 'dark' : 'light' })
    await context.addInitScript(([id, isDark]) => { try { localStorage.setItem('runly-active-company', id); localStorage.setItem('runly-theme', JSON.stringify({ state: { isDark }, version: 0 })) } catch { /* ignore */ } }, [A, dark])
    const page = await context.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('response', (res) => { if (res.url().startsWith(stack.urls.api) && res.status() >= 500) errors.push(`${res.status()} ${res.url()}`) })
    await page.goto(`${stack.urls.web}/app/login`)
    await page.locator('#identifier').fill(who.email); await page.locator('#password').fill(who.password)
    await page.getByRole('button', { name: /^(Acceder al sistema|Iniciar sesión)$/ }).click()
    await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 })
    await page.goto(`${stack.urls.web}/app/m/runly.identity/identity/devices`)
    await page.getByRole('heading', { name: 'Edge de establecimiento' }).waitFor({ timeout: 60000 })
    return { context, page }
  }
  const section = (page) => page.locator('section[aria-label="Edge de establecimiento"]')
  // SelectField: open the trigger under its label, pick the option by its text.
  const pick = async (scope, page, label, option) => {
    const field = scope.locator('label', { hasText: label }).first().locator('xpath=..')
    await field.locator('button, [role="combobox"]').first().click()
    await page.getByRole('option', { name: option }).first().click()
  }
  const confirmDialog = async (page) => { await page.getByRole('dialog').getByRole('button', { name: 'Confirmar' }).click(); await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 15000 }).catch(() => {}) }
  const rowText = async (page) => { const r = section(page).locator('table').first().locator('tbody tr', { hasText: 'Sucursal Centro' }).first(); await r.waitFor({ timeout: 20000 }); return (await r.innerText()).replace(/\s+/g, ' ') }

  const { page } = await open(admin)
  lastPage = page
  mkdirSync(shots, { recursive: true })
  // P1: register from the UI and read the one-time link code shown there.
  const S = section(page)
  await pick(S, page, 'Sucursal', 'Sucursal Centro')
  await S.getByLabel('Nombre del Edge').fill('Edge Centro')
  await S.getByRole('button', { name: 'Registrar Edge' }).click()
  const codeEl = S.locator('div.font-mono')
  await codeEl.waitFor({ timeout: 20000 })
  const linkCode = (await codeEl.innerText()).trim()
  step('P1. the administrator registers the establishment Edge in the real panel and gets the one-time link code once', /^[0-9a-f-]{36}\.[0-9a-f-]{36}\.[A-Za-z0-9_-]+$/.test(linkCode), linkCode.replace(/\.[^.]+$/, '.***'))

  // A real hybrid Edge links with that code through the HTTPS front.
  E = await startRealBackend({ empty: true }); E.sql(projection())
  const dataDir = join(work, 'edge-data')
  runEdgeCli(['init', '--data', dataDir, '--custody', join(work, 'custody', 'root.json'), '--database', E.databaseUrl, '--company', A, '--outlet', outlet.id, '--name', 'Sucursal Centro', '--mode', 'hybrid'])
  runEdgeCli(['add-admin', '--data', dataDir, '--identifier', 'admin@edge.test', '--profile', admin.id], 'contrasena-larga-de-lab\n')
  const link = await linkCli(['--data', dataDir, '--database', E.databaseUrl, '--url', centralUrl, '--ca', join(work, 'central-ca.pem'), '--code', linkCode])
  edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, env: { EDGE_SYNC_INTERVAL_MS: '3600000' } })
  const edgeCa = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).caCertPem
  const etoken = await adminLogin(edge.url, edgeCa, 'admin@edge.test', 'contrasena-larga-de-lab')
  const authz = { authorization: `Bearer ${etoken}`, 'x-runly-company-id': A }
  const sync = async () => (await edgeCall(`${edge.url}/edge/sync/run`, { method: 'POST', ca: edgeCa, headers: authz })).body?.data

  await page.reload(); await S.locator('table tbody tr').first().waitFor()
  const before = await rowText(page)
  await S.getByRole('button', { name: 'Aprobar' }).click()
  await page.getByRole('dialog').getByLabel('Huella del Edge').fill('AAAA-BBBB-CCCC')
  await confirmDialog(page)
  await sleep(1000)
  const stillWaiting = await rowText(page)
  await page.keyboard.press('Escape').catch(() => {})
  await S.getByRole('button', { name: 'Aprobar' }).click()
  await page.getByRole('dialog').getByLabel('Huella del Edge').fill(link.fingerprint)
  await confirmDialog(page)
  await sleep(1500)
  const s1 = await sync()
  await page.reload(); await S.locator('table tbody tr').first().waitFor()
  const approved = await rowText(page)
  step('P2. the Edge links (awaiting approval in the panel); approving with a wrong fingerprint changes nothing; with the fingerprint the Edge shows it becomes Activo and receives its delegation',
    link.linkState === 'AWAITING_APPROVAL' && /Esperando aprobacion/.test(before) && /Esperando aprobacion/.test(stillWaiting) && /Activo/.test(approved) && s1?.linkState === 'ACTIVE' && s1.delegation?.generation === 1 && /Gen\. 1/.test(approved),
    `${link.linkState} | ${before.slice(0, 60)} | ${stillWaiting.slice(0, 40)} | ${approved.slice(0, 120)} | ${s1?.linkState}`)

  // P3: delegate stock and a folio range from the UI.
  const forms = S.locator('form')
  await pick(forms.nth(1), page, 'Edge', 'Edge Centro')
  await forms.nth(1).getByLabel('ID del producto').fill(P.id)
  await forms.nth(1).getByLabel('Cantidad (piezas, kg, L o m)').fill('12')
  await forms.nth(1).getByRole('button', { name: 'Delegar existencias' }).click()
  await page.getByText('Existencias delegadas').first().waitFor({ timeout: 15000 })
  await pick(forms.nth(2), page, 'Edge', 'Edge Centro')
  await pick(forms.nth(2), page, 'Terminal', 'Caja 1')
  await forms.nth(2).getByLabel('Codigo de serie (si es nueva)').fill('EA')
  await forms.nth(2).getByRole('button', { name: 'Delegar rango de folios' }).click()
  await page.getByText('Rango de folios delegado').first().waitFor({ timeout: 15000 })
  const s2 = await sync()
  await page.reload(); await S.locator('table tbody tr').first().waitFor()
  const delegated = await rowText(page)
  const edgeBal = Number((await E.db.catalogStockBalance.findFirst({ where: { productId: P.id } }))?.quantity)
  step('P3. stock (12) and a folio range for Caja 1 delegated from the panel reach the Edge; the panel shows the assigned units and the range',
    s2?.lastError === null && edgeBal === 12 && /12 unidades en 1 articulos/.test(delegated) && /\d+-\d+/.test(delegated), `edge=${edgeBal} ${delegated.slice(0, 200)} err=${s2?.lastError}`)

  // A register under the Edge sells while the central is unreachable, the panel rotates the generation meanwhile.
  const edgeId = (await edgeCall(`${edge.url}/edge/identity`, { ca: edgeCa })).body.data.edgeId
  const d = await provisionDevice({ url: edge.url, ca: edgeCa, token: etoken, companyId: A, outletId: outlet.id, terminalId: T1, users: [{ userId: cashier.id }], label: 'Caja 1' })
  const l = await devicePost({ url: edge.url, ca: edgeCa, path: '/offline-devices/sync/folio-lease', device: d, instanceId: edgeId, body: { requestId: await uuid(), size: 50 } })
  const row = await E.db.offlineDevice.findUnique({ where: { id: d.deviceId } })
  const term = createTerminal({ device: { id: d.deviceId, grantSerial: row.grantSerial }, privateKey: d.key.privateKey, companyId: A, outletId: outlet.id, terminalId: T1, operatorId: cashier.id, series: { seriesId: l.body.series.seriesId, code: l.body.series.code }, lease: l.body.lease })
  const line = { productId: P.id, quantity: '1', unitPrice: '100.00', taxRate: '16', included: true, sku: 'PP', name: 'Producto panel' }
  const push = async (ops) => { const r = await devicePost({ url: edge.url, ca: edgeCa, path: '/offline-devices/sync/commerce', device: d, instanceId: edgeId, body: { ops } }); return r.body?.acks ?? [] }
  faults.offline = true
  const a1 = await push([term.open('300.00'), term.sale([line])])
  await S.getByRole('button', { name: 'Rotar generacion' }).click()
  await page.getByRole('dialog').getByLabel('Detalle').fill('Rotacion desde el panel de laboratorio')
  await confirmDialog(page)
  await sleep(1500)
  const a2 = await push([term.sale([line])])
  faults.offline = false
  const s3 = await sync()
  await page.reload(); await S.locator('table tbody tr').first().waitFor()
  const rotated = await rowText(page)
  step('P4. "Rotar generacion" in the panel moves the Edge to generation 2; its sale from before consolidates, the one stamped afterwards with generation 1 appears in conciliation',
    a1.every((x) => x.state === 'APPLIED') && a2[0]?.state === 'APPLIED' && s3?.lastError === null && s3.delegation?.generation === 2 && /Gen\. 2/.test(rotated) && /consolidadas, 1 en conciliacion/.test(rotated),
    `${rotated.slice(0, 260)} gen=${s3?.delegation?.generation} err=${s3?.lastError}`)

  // P5: conciliation from the receipts panel: accept after review.
  const recRow = S.locator('table').nth(1).locator('tbody tr', { hasText: 'GENERATION_FENCED' }).first()
  await recRow.waitFor({ timeout: 20000 })
  await recRow.getByRole('button', { name: 'Aceptar tras revision' }).click()
  await page.getByRole('dialog').getByLabel('Nota').fill('Venta de buena fe antes de conocer la rotacion')
  await page.getByRole('dialog').screenshot({ path: join(shots, 'accept-dialog.png') }).catch(() => {})
  await confirmDialog(page)
  await page.getByText(/Operacion actualizada|No se pudo/).first().waitFor({ timeout: 15000 }).catch(() => {})
  const toast = (await page.locator('[data-sonner-toast]').allInnerTexts().catch(() => [])).join(' ')
  const applied = await db.edgeSyncReceipt.count({ where: { edgeId, state: 'APPLIED', opType: 'SALE' } })
  const audit = await db.auditLog.count({ where: { companyId: A, action: { in: ['edge.registered', 'edge.approved', 'edge.generation.rotated'] } } })
  await page.screenshot({ path: join(shots, 'panel-light.png'), fullPage: true })
  step('P5. the administrator accepts the fenced sale after review from the conciliation panel: applied once; registration, approval and rotation are audited with the real user',
    applied === 2 && audit >= 3 && !/No se pudo/.test(toast), `appliedSales=${applied} audit=${audit} toast=${toast.slice(0, 120)}`)

  // P6: the read-only role sees the panel without any action, and the API refuses the actions to it.
  const ro = await open(reader)
  const rs = section(ro.page)
  await rs.locator('table tbody tr').first().waitFor()
  const roButtons = await rs.getByRole('button', { name: /Aprobar|Revocar|Rotar generacion|Registrar Edge|Delegar/ }).count()
  const inst = (await db.edgeInstallation.findFirst({ where: { companyId: A } })).id
  const roApi = await call(reader, 'POST', `/edge-central/admin/edges/${inst}/rotate`, { reason: 'intento sin permiso' })
  const roList = await call(reader, 'GET', '/edge-central/admin/edges')
  step('P6. a read-only role sees the Edge and its figures but no action, and the API refuses its actions (403)', roButtons === 0 && roApi.status === 403 && roList.status === 200 && roList.body.data.length === 1, `buttons=${roButtons} api=${roApi.status} list=${roList.status}`)
  await ro.context.close()

  // P7: revocation by kind and recovery window from the panel; the Edge learns it.
  await S.getByRole('button', { name: 'Revocar' }).click()
  await pick(page.getByRole('dialog'), page, 'Motivo de la revocacion', 'Perdido o robado')
  await page.getByRole('dialog').getByLabel('Detalle').fill('Equipo extraviado en laboratorio')
  await confirmDialog(page)
  await sleep(1500)
  const s4 = await sync()
  await page.reload(); await S.locator('table tbody tr').first().waitFor()
  await S.getByRole('button', { name: 'Autorizar recuperacion' }).click()
  await page.getByRole('dialog').getByLabel('Detalle').fill('Entregar lo vendido antes de la perdida')
  await confirmDialog(page)
  await sleep(1500)
  const revoked = await rowText(page)
  const instRow = await db.edgeInstallation.findUnique({ where: { id: inst } })
  step('P7. revocation by kind (Perdido o robado) and an authorized recovery window from the panel: the Edge learns REVOKED on its next contact',
    s4?.linkState === 'REVOKED' && instRow.revocationKind === 'LOST' && !!instRow.recoveryUntil && /Revocado/.test(revoked), `${s4?.linkState} kind=${instRow.revocationKind} recovery=${!!instRow.recoveryUntil} ${revoked.slice(0, 100)}`)

  const dark = await open(admin, { dark: true })
  await section(dark.page).locator('table tbody tr').first().waitFor()
  await dark.page.screenshot({ path: join(shots, 'panel-dark.png'), fullPage: true })
  await dark.context.close()
  step('P8. no page error and no API 5xx during the whole session; captures in light and dark', errors.length === 0, errors.slice(0, 5).join(' | '))
  await writeFile(join(stack.directory, 'api.log'), apiLog.join(''))
} catch (err) {
  if (lastPage) { mkdirSync(shots, { recursive: true }); await lastPage.screenshot({ path: join(shots, 'failure.png'), fullPage: true }).catch(() => {}) }
  step('verification aborted', false, `${String(err?.stack ?? err).split(String.fromCharCode(10)).filter((x) => !x.includes('node_modules')).slice(0, 6).join(' | ')} (stack dir ${stack?.directory})`)
} finally {
  await browser?.close().catch(() => {})
  if (web) { web.httpServer.closeAllConnections(); await new Promise((r) => web.httpServer.close(r)) }
  api?.kill()
  front?.close()
  await edge?.stop?.().catch(() => {})
  await E?.stop?.().catch(() => {})
  await db?.$disconnect().catch(() => {})
  if (!keep) await stack?.close().catch(() => {})
  rmSync(work, { recursive: true, force: true })
}
console.log(`RESULT: ${failed ? 'FAIL' : 'PASS'}`)
process.exit(failed ? 1 : 0)
