// F06-BI: comparable WebKit measurement of the framing camera. Same page, same lab simulation (8 Bumpies wandering,
// respawn on), the lab's "Cámara adaptable" switch alternated off/on in several windows (ABAB...), so machine load and
// warm-up hit both arms alike. Reports fps and the per-frame JS + canvas command cost the lab records. WebKit from
// Playwright with software raster: an emulation figure, never a physical iPhone result. PRIVATE web + API pair only.
//   node scripts/bump-f06bi-webkit-bench.mjs [--rounds=3] [--window=5000] [--device="iPhone 13"] [--engine=webkit]
import { chromium, devices, webkit } from 'playwright'
import { bumpLabPreflight } from './lib/bump-lab.mjs'
import { readFileSync } from 'node:fs'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
// F06-AFI-A: identity, runtime config and /health checked before any sign-in; every browser is guarded.
const lab = await bumpLabPreflight()
const WEB = lab.identity.web
const ROUNDS = Number(arg('rounds', '3')), WINDOW = Number(arg('window', '5000'))
const DEVICE = arg('device', 'iPhone 13'), ENGINE = { webkit, chromium }[arg('engine', 'webkit')]
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
const home = (page) => page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 })

const b0 = lab.wrap(await chromium.launch()); const c0 = await b0.newContext({ locale: 'es-MX' }); const p0 = await c0.newPage()
await p0.goto(WEB + '/'); await p0.locator('#identifier').fill(env.E2E_USER_EMAIL); await p0.locator('input[type="password"]').fill(env.E2E_USER_PASSWORD); await p0.locator('button[type="submit"]').click()
await home(p0); const state = await c0.storageState(); await b0.close()

const browser = lab.wrap(await ENGINE.launch())
const ctx = await browser.newContext({ ...devices[DEVICE], locale: 'es-MX', storageState: state, serviceWorkers: 'block' })
const page = await ctx.newPage()
await page.addInitScript(() => localStorage.setItem('runly.games.labs', '1'))
await page.goto(WEB + '/'); await home(page); await page.waitForTimeout(2000)
const box = () => page.getByLabel('Buscar o ir a cualquier parte de Runly')
await box().click(); await box().fill('/jugar'); await page.waitForTimeout(500); await page.keyboard.press('Enter')
await page.getByTestId('games-catalog').waitFor({ timeout: 30000 }); await page.getByTestId('game-bump').click(); await page.getByTestId('bump-menu').waitFor({ timeout: 60000 })
await page.getByTestId('bump-menu-settings').click(); await page.getByTestId('bump-open-lab').click()
const canvas = page.getByTestId('bump-canvas')
await page.waitForFunction(() => document.querySelector('[data-testid="bump-canvas"]')?.dataset.ready === '1', null, { timeout: 60000 })
const panel = async (open) => { const vis = await page.getByTestId('bump-panel').isVisible().catch(() => false); if (vis !== open) { await page.getByTestId('bump-panel-toggle').click(); await page.waitForTimeout(300) } }
await panel(true)
const choose = async (label, option) => { await page.getByLabel(label, { exact: true }).click(); await page.getByRole('option', { name: option, exact: true }).click(); await page.waitForTimeout(250) }
await choose('Participantes', 'Tú + 7 de prueba')
const framing = page.getByRole('switch', { name: 'Cámara adaptable (como en la partida)' })
const ds = (k) => canvas.evaluate((c, key) => c.dataset[key], k)

const rows = []
for (let r = 0; r < ROUNDS; r++) for (const on of [false, true]) {
  await panel(true)
  if ((await framing.getAttribute('aria-checked')) !== String(on)) await framing.click()
  await panel(false); await page.waitForTimeout(1500) // settle: camera snap, tile cache, rolling windows refill
  const fps = []
  for (let t = 0; t < WINDOW; t += 1000) { await page.waitForTimeout(1000); fps.push(Number(await ds('fps'))) }
  const row = { round: r + 1, framing: on, fps: +(fps.reduce((a, b) => a + b, 0) / fps.length).toFixed(1), costAvg: Number(await ds('costAvg')), costP95: Number(await ds('costP95')), tier: await ds('tier'), players: await ds('players') }
  rows.push(row); console.log(JSON.stringify(row))
}
await browser.close()
const mean = (on, k) => +(rows.filter((x) => x.framing === on).reduce((a, x) => a + x[k], 0) / ROUNDS).toFixed(2)
console.log(JSON.stringify({ device: DEVICE, engine: arg('engine', 'webkit'), off: { fps: mean(false, 'fps'), costAvg: mean(false, 'costAvg'), costP95: mean(false, 'costP95') }, on: { fps: mean(true, 'fps'), costAvg: mean(true, 'costAvg'), costP95: mean(true, 'costP95') } }))
if (lab.violations.length) { console.log(`FAIL lab guard: requests outside the lab were blocked ${JSON.stringify(lab.violations.slice(0, 5))}`); process.exitCode = 1 }
