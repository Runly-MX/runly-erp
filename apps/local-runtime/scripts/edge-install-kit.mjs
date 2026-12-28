// F03-E: shared driver for the installed Runly Edge labs (edge-install-lab.mjs, edge-admin-center-lab.mjs): the
// installed product (installer, service host CLI, status, loopback admin) and the release-lab POS registers over CDP.
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { RELEASE_LAB_EXE } from './lab-release.mjs'

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export async function until(fn, ms = 30000, every = 200) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
export const why = (r) => r?.e ?? JSON.stringify(r?.v ?? r).slice(0, 240)

/** kit.host = the running service host process; kit.transport = the owned deny proxy (set by the lab). */
export function createInstallKit({ ROOT, EVIDENCE, INST }) {
  const kit = { host: null, transport: null }
  // ---- installed product helpers ----
  const install = (setup, data) => { const t = performance.now(); const r = spawnSync(setup, ['/S', `/DATA=${data}`, `/D=${INST}`], { encoding: 'utf8', timeout: 600000 }); return { code: r.status, ms: Math.round(performance.now() - t) } }
  const node = () => join(INST, 'runtime', 'node.exe'), hostJs = () => join(INST, 'app', 'runly-edge.mjs')
  const hostCli = (data, args) => { const r = spawnSync(node(), [hostJs(), ...args, '--data', data], { encoding: 'utf8', timeout: 180000, windowsHide: true }); try { return { code: r.status, ...JSON.parse(r.stdout.trim().split('\n').pop()) } } catch { return { code: r.status, ok: false, raw: `${r.stdout}${r.stderr}`.slice(-400) } } }
  const status = (data) => { try { return JSON.parse(readFileSync(join(data, 'status.json'), 'utf8')) } catch { return null } }
  function startHost(data) { const h = spawn(node(), [hostJs(), 'run', '--data', data], { stdio: 'ignore', windowsHide: true }); kit.host = h; h.on('exit', () => { if (kit.host === h) kit.host = null }); return h }
  const waitState = (data, states, ms = 180000) => until(async () => { const s = status(data); return s && s.pid === kit.host?.pid && states.includes(s.state) ? s : null }, ms, 300)
  async function admin(data, ports) {
    const { url } = hostCli(data, ['open', '--print'])
    const r = await fetch(url, { redirect: 'manual' })
    const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0]
    const call = async (path, opts = {}) => { const x = await fetch(`http://127.0.0.1:${ports.adminPort}${path}`, { ...opts, headers: { cookie, 'content-type': 'application/json', ...(opts.headers ?? {}) } }); const t = await x.text(); let body = null; try { body = JSON.parse(t) } catch { body = t } return { status: x.status, body, text: t } }
    return { url, cookie, call }
  }
  const portOpen = async (port) => { try { await fetch(`https://127.0.0.1:${port}/`); return true } catch (e) { return !/ECONNREFUSED/.test(String(e.cause?.code ?? e.cause ?? e)) } }

  // ---- POS register (same CDP driver as edge-permanent-lab.mjs) ----
  function pos(name, cdp) {
    const t = { name, cdp, data: join(ROOT, name) }
    t.launch = async () => {
      t.app = spawn(RELEASE_LAB_EXE, [], { env: { ...process.env, ...kit.transport.env, RUNLY_LR_DATA_DIR: t.data, RUNLY_LR_LAB_CA_PEM: '', RUNLY_LR_PRINT_OUTPUT_DIR: EVIDENCE, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, `wv2-${name}`), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [`--remote-debugging-port=${cdp}`, ...(kit.transport.browserArgs ?? [])].join(' ') }, stdio: 'ignore' })
      await until(async () => (await fetch(`http://127.0.0.1:${cdp}/json/version`)).ok, 60000)
      t.browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${cdp}`), 30000, 300)
      t.page = await until(async () => t.browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
      t.page.setDefaultTimeout(20000)
      await t.page.waitForFunction(() => Boolean(window.runly && window.runlySetup), null, { timeout: 30000 })
    }
    t.kill = async () => { await t.browser?.close().catch(() => {}); try { execFileSync('taskkill', ['/F', '/T', '/PID', String(t.app.pid)], { stdio: 'ignore' }) } catch { /* gone */ } await sleep(600) }
    t.ev = (fn, a) => t.page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 160)}` }))
    t.inv = (c, a) => t.ev(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [c, a])
    t.sync = (base) => t.inv('sync_run', { baseUrl: base, real: true })
    return t
  }
  const cart = (t, a, x) => t.ev(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
  const till = (t, a, x) => t.ev(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
  async function sell(t, sku, qty = 1) {
    const c = (await cart(t, 'create')).v
    const add = await cart(t, 'add', { cartId: c.cartId, code: sku, qty }); if (!add.ok) return { prepared: add }
    const g = (await cart(t, 'get', { cartId: c.cartId })).v
    const p = await cart(t, 'prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount }); if (!p.ok) return { prepared: p }
    const attemptId = randomUUID()
    await till(t, 'chargeBegin', { attemptId, cartId: p.v.cartId, hash: p.v.preparedHash })
    const charge = await till(t, 'charge', { attemptId, payments: [{ method: 'CASH', tendered: '9000.00' }] })
    if (!charge.ok) return { prepared: p, charge }
    const tc = performance.now(), commit = await t.inv('edge_sale_commit', { saleId: charge.v.saleId })
    return { charge, commit: commit.v, commitRaw: commit, commitMs: Math.round(performance.now() - tc), saleId: charge.v.saleId }
  }
  /** Provisions a register through its REAL wizard (address, fingerprint, admin credentials, terminal, operators + PINs). */
  async function wizard(tm, { url, fingerprint, identifier, password, terminalId, pins }) {
    const box = tm.page.locator('#setupBody'), inputs = box.locator('input')
    await box.locator('summary').click(); await inputs.nth(0).fill(url); await inputs.nth(1).fill(fingerprint); await inputs.nth(2).fill(identifier); await inputs.nth(3).fill(password)
    await box.getByRole('button', { name: 'Conectar' }).click()
    if (!await until(async () => (await box.getByRole('button', { name: 'Continuar' }).count()) > 0, 20000)) return { ok: false, e: await tm.page.locator('#setupMsg').textContent() }
    await tm.ev((id) => { const s = document.querySelectorAll('#setupBody select')[1]; s.value = id; s.dispatchEvent(new Event('change')) }, terminalId)
    await box.getByRole('button', { name: 'Continuar' }).click()
    await until(async () => (await box.locator('.setup-users li').count()) > 0, 10000)
    await tm.ev(([pins]) => { for (const li of document.querySelectorAll('#setupBody .setup-users li')) { const pin = pins[li.querySelector('label span').textContent.split(' · ')[0]]; if (!pin) continue; li.querySelector('input[type=checkbox]').click(); const [x, y] = li.querySelectorAll('input[type=password]'); x.value = pin; y.value = pin } }, [pins])
    await box.getByRole('button', { name: 'Conectar esta caja' }).click()
    return { ok: !!await until(async () => (await box.locator('.setup-check').count()) > 0, 60000), e: await tm.page.locator('#setupMsg').textContent() }
  }
  async function openTill(tm, amount) { await tm.page.evaluate(() => window.runly.refresh()); if (await tm.page.locator('#setup').isVisible()) await tm.page.locator('#setup').getByRole('button', { name: 'Ir a la caja' }).click() /* AirFlow: the post-link checklist hands over to the till */; const input = tm.page.locator('#openFund'); await input.waitFor({ timeout: 15000 }).catch(async () => { throw new Error(`no opening card: ${await tm.page.evaluate(() => [document.getElementById('app').dataset.screen, document.getElementById('pos').hasAttribute('data-closed'), document.getElementById('tillstate')?.textContent, document.getElementById('tillmsg')?.textContent].join(' | '))}`) }); await input.fill(amount); await input.press('Enter'); return until(async () => { const r = await till(tm, 'current'); return r.v?.state === 'OPEN' ? r : null }) }
  return Object.assign(kit, { wizard, openTill, install, node, hostJs, hostCli, status, startHost, waitState, admin, portOpen, pos, cart, till, sell })
}
