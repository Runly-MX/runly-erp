// F08 signed-update lab, end to end, with DISPOSABLE keys only: two LAB installers (identifier mx.runly.pos.lab) signed with a
// throwaway Authenticode certificate, a throwaway Ed25519 update key pinned through the lab environment, and the real
// manual-update flow of the register: a supervisor applies a downloaded installer, the register verifies the signed manifest and
// the installer bytes, launches it and leaves; the new version opens with its identity, open till and pending sales.
// Lab builds run the verified installer silently (RUNLY_LR_UPDATE_SILENT, compiled out of the product, which shows the wizard).
//   1. Disposable certificate (current user, no admin), e.g.:
//      New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=Runly POS LAB disposable' -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddDays(1)
//   2. RUNLY_WIN_SIGN_THUMBPRINT=<thumbprint> RUNLY_WIN_SIGN_UNTRUSTED=1 node apps/local-runtime/scripts/build-pos.mjs lab --version <from>   (and <to>)
//      FROM may also be the unsigned lab build of the current candidate (dist/lab-<candidate>): the updater under test is then
//      the candidate's own code, updating to a signed throwaway build of the same commit (e.g. 0.11.0-rc.6 -> 0.11.0-rc.6.1).
//   3. RUNLY_LAB_FROM_VERSION=<from> RUNLY_LAB_TO_VERSION=<to> RUNLY_LAB_SIGN_THUMBPRINT=<thumbprint> node apps/local-runtime/scripts/signed-update-lab.mjs
//   4. Remove the certificate (Remove-Item Cert:\CurrentUser\My\<thumbprint>) and the two dist/lab-<version> folders.
// The app runs on its REAL lab data directory (%LOCALAPPDATA%\mx.runly.pos.lab), which must not exist or be empty; the run removes
// only what it created. Nothing is published; no commercial key or certificate is involved.
import { spawn, execFileSync, spawnSync } from 'node:child_process'
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { labCerts, labTlsProxy } from './lab-tls.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'

const DIST = resolve('apps/local-runtime/dist')
const FROM = process.env.RUNLY_LAB_FROM_VERSION, TO = process.env.RUNLY_LAB_TO_VERSION, THUMB = (process.env.RUNLY_LAB_SIGN_THUMBPRINT ?? '').toUpperCase()
if (!FROM || !TO || !THUMB) { console.error('set RUNLY_LAB_FROM_VERSION, RUNLY_LAB_TO_VERSION and RUNLY_LAB_SIGN_THUMBPRINT (see header)'); process.exit(2) }
const installer = (v) => join(DIST, `lab-${v}`, `Runly POS LAB_${v}_x64-setup.exe`)
const RUN = `signed-update-${process.pid}-${randomUUID().slice(0, 8)}`
const ROOT = join(tmpdir(), `runly-${RUN}`)
const INSTALL = join(ROOT, 'install')
const EXE = join(INSTALL, 'runly_local_runtime.exe')
const DATA = join(process.env.LOCALAPPDATA ?? '', 'mx.runly.pos.lab')
const UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Runly POS LAB'
const SHORTCUT = join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Runly POS LAB.lnk')
const PIN = { cashier: '735204', supervisor: '482913' }
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 200) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')
const regVersion = () => { const r = spawnSync('reg', ['query', UNINSTALL_KEY, '/v', 'DisplayVersion'], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.match(/DisplayVersion\s+REG_SZ\s+(\S+)/)?.[1] : null }
const authenticode = (f) => { const r = spawnSync('powershell', ['-NoProfile', '-Command', `$s = Get-AuthenticodeSignature -LiteralPath '${f.replace(/'/g, "''")}'; "$($s.Status)|$($s.SignerCertificate.Thumbprint)"`], { encoding: 'utf8' }); const [status, thumb] = r.stdout.trim().split('|'); return { status, thumb: (thumb ?? '').toUpperCase() } }
const signedBy = (f) => { const a = authenticode(f); return a.thumb === THUMB && ['Valid', 'UnknownError'].includes(a.status) }
const alive = (pid) => spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH'], { encoding: 'utf8' }).stdout.includes(String(pid))
// Throwaway update keys: they exist only in this process.
const KEY = (() => { const k = generateKeyPairSync('ed25519'); return { priv: k.privateKey, pub: k.publicKey.export({ format: 'jwk' }).x } })()
const OTHER = generateKeyPairSync('ed25519').privateKey
const signed = (fields, key = KEY.priv) => { const manifest = JSON.stringify({ product: 'mx.runly.pos.lab', ...fields }); return { manifest, signature: sign(null, Buffer.from(manifest), key).toString('base64url') } }

let app, browser, page, cdp
async function launch(env) {
  cdp = 9840 + (process.pid % 80) * 2
  app = spawn(EXE, [], { env: { ...process.env, ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdp}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${cdp}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${cdp}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyTill && window.runlySetup), null, { timeout: 30000 })
}
async function kill() {
  await browser?.close().catch(() => {}); browser = null
  if (app?.pid && alive(app.pid)) { spawnSync('taskkill', ['/PID', String(app.pid)], { stdio: 'ignore' }); if (!(await until(async () => !alive(app.pid), 10000, 300))) spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) }
  await until(async () => { try { await fetch(`http://127.0.0.1:${cdp}/json/version`); return false } catch { return true } }, 20000)
  await sleep(800)
}
const ev = (fn, a) => page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 160)}` }))
const inv = (c, a) => ev(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [c, a])
const T = (a, x) => ev(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
const cart = (a, x) => ev(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
const login = async (who) => { await inv('identity_logout'); const r = await inv('identity_login', { userId: B.users[who], pin: PIN[who] }); await ev(() => window.runly.refresh()); return r }
const salesPending = async () => (await inv('commerce_status')).v?.status?.salesPending
async function sell(code) {
  const c = (await cart('create')).v
  const a = await cart('add', { cartId: c.cartId, code, qty: 1 }); if (!a.ok || a.v?.ok === false) return a
  const g = (await cart('get', { cartId: c.cartId })).v
  const p = (await cart('prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })).v
  const attemptId = randomUUID()
  await T('chargeBegin', { attemptId, cartId: p.cartId, hash: p.preparedHash })
  return T('charge', { attemptId, payments: [{ method: 'CASH', tendered: '2000.00' }] })
}

const dataExisted = existsSync(DATA)
if (dataExisted && readdirSync(DATA).length > 0) throw new Error(`${DATA} exists and is not empty: not this lab's to use`)
for (const v of [FROM, TO]) if (!existsSync(installer(v))) throw new Error(`Build the signed lab installer ${v} first (see header)`)
if (regVersion() !== null) throw new Error('Runly POS LAB is already installed for this user: not this lab\'s to replace')

let B, proxy
try {
  mkdirSync(join(ROOT, 'downloads'), { recursive: true })
  writeFileSync(join(ROOT, '.runly-lab-owner'), JSON.stringify({ owner: 'apps/local-runtime/scripts/signed-update-lab.mjs', run: RUN, pid: process.pid }))
  // ---- Authenticode on the candidates: signed by the disposable certificate; one changed byte breaks it ----
  const tampered = join(ROOT, 'downloads', 'tampered-setup.exe'); copyFileSync(installer(TO), tampered)
  const bytes = readFileSync(tampered); bytes[Math.floor(bytes.length / 2)] ^= 0xff; writeFileSync(tampered, bytes)
  const sigs = { from: authenticode(installer(FROM)), to: authenticode(installer(TO)), tampered: authenticode(tampered) }
  const fromSigned = signedBy(installer(FROM))
  step(`S1. the ${TO} installer carries an Authenticode signature by the disposable certificate (untrusted root: UnknownError); a copy with one changed byte reports HashMismatch; ${FROM} is ${fromSigned ? 'signed too' : 'the unsigned candidate'}`, signedBy(installer(TO)) && sigs.tampered.status === 'HashMismatch' && (fromSigned || sigs.from.status === 'NotSigned'), JSON.stringify(sigs))

  const pki = labCerts(join(ROOT, 'pki'), RUN)
  B = await startRealBackend({ products: 60 })
  const A = B.company.id, T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: A, outletId: B.outletA, name: 'Caja 1' } })
  await B.db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  await fetch(`${B.apiUrl}/pos/commercial/series`, { method: 'POST', headers: { authorization: 'Bearer lab-token', 'content-type': 'application/json' }, body: JSON.stringify({ outletId: B.outletA, terminalId: T1, code: 'LAB-U01', issuer: 'DEVICE' }) })
  proxy = await labTlsProxy(B.apiUrl, pki.good)
  const GOOD = `https://localhost:${proxy.port}`
  const env = { RUNLY_LR_LAB_CA_PEM: pki.ca, RUNLY_LR_UPDATE_PUBKEY: KEY.pub, RUNLY_LR_UPDATE_SILENT: '1' }
  const codes = (await B.db.catalogProduct.findMany({ where: { id: { in: B.ids.simple.slice(3, 12) } }, select: { sku: true } })).map((p) => p.sku)

  // ---- Installed FROM, provisioned, till open, 3 sales pending offline ----
  const r1 = spawnSync(installer(FROM), ['/S', `/D=${INSTALL}`], { stdio: 'ignore', timeout: 180000 })
  await launch(env)
  const info1 = (await inv('app_info')).v
  const prov = await inv('identity_provision', { input: { apiUrl: GOOD, identifier: 'admin@example.test', password: 'lab-pass', companyId: A, label: 'Caja actualizable', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  const first = await inv('sync_run', { baseUrl: GOOD, real: true })
  await login('cashier')
  const opened = await T('open', { opId: randomUUID(), opening: '500.00' })
  B.faults.offline = true
  const s = []; for (let i = 0; i < 3; i++) s.push(await sell(codes[i]))
  step(`S2. ${FROM} installed silently (${fromSigned ? 'its executable signed by the same certificate' : 'unsigned candidate'}), provisioned over HTTPS, till open, 3 sales pending offline`, r1.status === 0 && info1?.version === FROM && (!fromSigned || signedBy(EXE)) && prov.ok && first.ok && opened.ok && s.every((x) => x.ok) && (await salesPending()) === 3, `exit=${r1.status} v=${info1?.version} exe=${JSON.stringify(authenticode(EXE))} pending=${await salesPending()}`)

  // ---- What must never run ----
  const download = join(ROOT, 'downloads', `Runly POS LAB_${TO}_x64-setup.exe`); copyFileSync(installer(TO), download)
  const good = signed({ version: TO, sha256: sha(download) })
  const cashierTry = await inv('shell_update_apply', { path: download, ...good })
  await login('supervisor')
  const chk = (await inv('shell_update_check')).v
  const refused = {
    tampered: (await inv('shell_update_apply', { path: tampered, ...signed({ version: TO, sha256: sha(download) }) })).e,
    forged: (await inv('shell_update_apply', { path: download, ...signed({ version: TO, sha256: sha(download) }, OTHER) })).e,
    edited: (await inv('shell_update_apply', { path: download, manifest: good.manifest.replace(TO, `${TO}9`), signature: good.signature })).e,
    same: (await inv('shell_update_apply', { path: installer(FROM), ...signed({ version: FROM, sha256: sha(installer(FROM)) }) })).e,
  }
  step('S3. the register pins the update key (signedUpdater); a cashier cannot apply; a changed installer, a manifest signed by another key, an edited manifest and the same version are refused, and the register keeps running', chk?.signedUpdater === true && /NOT_AUTHORIZED/.test(cashierTry.e) && /UPDATE_HASH_MISMATCH/.test(refused.tampered) && /UPDATE_SIGNATURE_INVALID/.test(refused.forged) && /UPDATE_SIGNATURE_INVALID/.test(refused.edited) && /UPDATE_NOT_NEWER/.test(refused.same) && alive(app.pid) && regVersion() === FROM, JSON.stringify({ signedUpdater: chk?.signedUpdater, cashier: cashierTry.e, ...refused }))

  // ---- The real update: verify, launch the verified installer, leave; the installer replaces the program ----
  const verified = await inv('shell_update_verify', { path: download, ...good })
  const pid1 = app.pid
  const t0 = Date.now()
  const applied = await inv('shell_update_apply', { path: download, ...good })
  const left = await until(async () => !alive(pid1), 20000, 200)
  try { await browser?.close() } catch { /* the page went away with the register */ }
  browser = null
  const replaced = await until(async () => regVersion() === TO && existsSync(EXE), 180000, 500)
  const updateMs = Date.now() - t0
  step(`S4. a supervisor applies the downloaded ${TO} installer: verified, launched, the register leaves and the program is replaced (${updateMs} ms)`, verified.ok && (applied.ok ? applied.v?.launched === true : /EVAL:|Target closed|closed/i.test(applied.e)) && !!left && !!replaced && signedBy(EXE), `verify=${JSON.stringify(verified.v ?? verified.e)} apply=${JSON.stringify(applied.v ?? applied.e)} left=${!!left} reg=${regVersion()} exe=${JSON.stringify(authenticode(EXE))}`)

  // ---- The new version keeps everything ----
  await sleep(1500)
  await launch(env)
  const info2 = (await inv('app_info')).v
  const upd = (await inv('shell_update_check')).v
  await login('cashier')
  const st = (await inv('identity_status')).v, till = await T('current'), pend = await salesPending()
  step(`S5. ${TO} opens: reports the upgrade from ${FROM} once, keeps identity, the open till and the 3 pending sales`, info2?.version === TO && upd?.upgraded === true && upd?.previous === FROM && st?.provisioned && st?.storage?.ok && till.ok && !!till.v?.sessionId && pend === 3, `v=${info2?.version} check=${JSON.stringify(upd)} till=${JSON.stringify(till.v)?.slice(0, 80)} pending=${pend}`)
  B.faults.offline = false
  await inv('sync_run', { baseUrl: GOOD, real: true })
  const orders = await B.db.posOrder.count({ where: { companyId: A } })
  await login('supervisor')
  const replay = (await inv('shell_update_apply', { path: download, ...good })).e
  const back = (await inv('shell_update_apply', { path: installer(FROM), ...signed({ version: FROM, sha256: sha(installer(FROM)) }) })).e
  step('S6. the pending sales consolidate once; replaying the applied update or a signed older version is refused (no rollback through the updater)', orders === 3 && (await salesPending()) === 0 && /UPDATE_NOT_NEWER/.test(replay) && /UPDATE_NOT_NEWER/.test(back) && alive(app.pid), `orders=${orders} replay=${replay} older=${back}`)
} catch (err) {
  step('lab aborted', false, err?.stack ?? err)
} finally {
  await kill().catch(() => {})
  if (existsSync(join(INSTALL, 'uninstall.exe'))) {
    execFileSync(join(INSTALL, 'uninstall.exe'), ['/S'], { stdio: 'ignore' })
    await until(async () => !existsSync(EXE) && regVersion() === null, 45000, 500)
  }
  const q = spawnSync('reg', ['query', UNINSTALL_KEY, '/v', 'InstallLocation'], { encoding: 'utf8' })
  if (q.status === 0 && q.stdout.includes(ROOT)) { for (const k of [UNINSTALL_KEY, 'HKCU\\Software\\Runly\\Runly POS LAB']) spawnSync('reg', ['delete', k, '/f'], { stdio: 'ignore' }); rmSync(SHORTCUT, { force: true }) }
  proxy?.server.close()
  await B?.stop()
  if (existsSync(join(ROOT, '.runly-lab-owner'))) rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
  if (existsSync(DATA) && (!dataExisted || readdirSync(DATA).length)) rmSync(DATA, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
  console.log(`cleanup: data=${existsSync(DATA)} program=${existsSync(EXE)} entry=${regVersion()} shortcut=${existsSync(SHORTCUT)}`)
  console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS')
  process.exit(failed ? 1 : 0)
}
