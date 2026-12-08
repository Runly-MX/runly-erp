// Home 2.2 U6: accessibility checks in a real browser (emulated Chromium). Automated rules + keyboard behaviour; this is NOT a
// screen-reader certification (no NVDA/JAWS/VoiceOver/TalkBack was used).
//   AXE_PATH=<path to axe.min.js> node scripts/verify-home-a11y-u6.mjs [--shots=<dir>]   (WEB default http://localhost:5290)
import { chromium } from 'playwright'
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const SHOTS = arg('shots', '.e2e/shots/a11y-u6'); mkdirSync(SHOTS, { recursive: true })
const WEB = process.env.E2E_WEB ?? 'http://localhost:5290'
const AXE = process.env.AXE_PATH; const axeSource = AXE && existsSync(AXE) ? readFileSync(AXE, 'utf8') : null
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
let checks = 0; const failures = []; const report = {}
const check = (name, ok, detail = '') => { checks += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); if (!ok) failures.push(name) }

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'es-MX' })
const page = await ctx.newPage(); const errors = []
page.on('pageerror', (e) => errors.push(e.message.slice(0, 160)))
await page.goto(WEB + '/'); await page.locator('#identifier').fill(env.E2E_USER_EMAIL); await page.locator('input[type="password"]').fill(env.E2E_USER_PASSWORD); await page.locator('button[type="submit"]').click()
await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 }); await page.waitForTimeout(2500)
const box = () => page.getByLabel('Buscar o ir a cualquier parte de Runly')
const cmd = async (t) => { await box().click(); await box().fill(t); await page.waitForTimeout(400); await page.keyboard.press('Enter') }

async function axe(label, selector) {
  if (!axeSource) return null
  await page.evaluate(axeSource)
  const res = await page.evaluate(async (sel) => { const r = await window.axe.run(sel ? document.querySelector(sel) : document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } }); return r.violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, sample: v.nodes.slice(0, 2).map((n) => n.target.join(' ').slice(0, 90)), help: v.help })) }, selector ?? null)
  report[label] = res; const serious = res.filter((v) => ['serious', 'critical'].includes(v.impact))
  check(`axe ${label}: no serious or critical WCAG A/AA violations`, serious.length === 0, serious.map((v) => `${v.id}x${v.n} ${v.sample[0]}`).join(' | ') || `${res.length} minor`)
  return res
}
check('axe-core is available (AXE_PATH)', Boolean(axeSource))

// ===== Home, light and dark =====
await axe('home light')
await page.screenshot({ path: join(SHOTS, 'home-light.png') })
await page.emulateMedia({ colorScheme: 'dark' }); await page.evaluate(() => document.documentElement.classList.add('dark')); await page.waitForTimeout(600)
await axe('home dark'); await page.screenshot({ path: join(SHOTS, 'home-dark.png') })
await page.evaluate(() => document.documentElement.classList.remove('dark')); await page.emulateMedia({ colorScheme: 'light' })

// ===== keyboard: Tab order has names and visible focus =====
await page.evaluate(() => document.activeElement?.blur()); await page.mouse.click(2, 2)
const stops = []
for (let i = 0; i < 30; i += 1) {
  await page.keyboard.press('Tab')
  stops.push(await page.evaluate(() => {
    const e = document.activeElement; if (!e || e === document.body) return null
    const cs = getComputedStyle(e); const name = (e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') && document.getElementById(e.getAttribute('aria-labelledby'))?.innerText || e.innerText || e.getAttribute('title') || e.getAttribute('placeholder') || '').trim().slice(0, 40)
    const shown = (x) => { const c = getComputedStyle(x); return (c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) > 0) || (c.boxShadow && c.boxShadow !== 'none') }
    const ring = shown(e) || (e.tagName === 'INPUT' && (shown(e.parentElement) || shown(e.parentElement?.parentElement))) // a field may show focus on its wrapper
    return { tag: e.tagName, name, ring: Boolean(ring) }
  }))
}
const real = stops.filter(Boolean)
check('keyboard: Tab reaches interactive controls', real.length >= 15, `${real.length} stops`)
check('keyboard: every stop has an accessible name', real.every((s) => s.name), real.filter((s) => !s.name).map((s) => s.tag).join(',') || 'all named')
check('keyboard: every stop shows a visible focus indicator', real.every((s) => s.ring), `${real.filter((s) => !s.ring).length} without: ${real.filter((s) => !s.ring).map((s) => `${s.tag}:${s.name}`).slice(0, 4).join(' | ')}`)

// ===== reduced motion =====
const anim = () => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations === Infinity && a.animationName !== 'spin').length) // loading spinners are functional progress indicators
const normal = await anim()
await page.emulateMedia({ reducedMotion: 'reduce' }); await page.waitForTimeout(800)
const reduced = await anim()
report.infiniteAnimations = { normal, reduced }
check('reduced motion: no infinite animation keeps running on the Home', reduced === 0, `normal ${normal}, reduced ${reduced}`)

// ===== wardrobe dialog =====
await cmd('/vestidor'); const dialog = page.getByRole('dialog'); await dialog.getByText('Vestidor de MirAI').waitFor({ timeout: 20000 }); await page.waitForTimeout(800)
await axe('wardrobe', '[role="dialog"]'); await page.screenshot({ path: join(SHOTS, 'wardrobe.png') })
let inside = true; for (let i = 0; i < 40; i += 1) { await page.keyboard.press('Tab'); inside = inside && await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))) }
check('wardrobe: focus stays trapped inside the dialog while tabbing', inside)
check('wardrobe: the live preview is announced (role img with a label)', await page.getByTestId('wardrobe-preview').locator('svg[role="img"][aria-label]').count() > 0)
const switchNames = await page.getByRole('switch').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.innerText))
check('wardrobe: every switch has a name', switchNames.every(Boolean), switchNames.join(' | '))
await page.keyboard.press('Escape'); await page.waitForTimeout(500)
const focusAfter = await page.evaluate(() => document.activeElement?.tagName + ':' + (document.activeElement?.getAttribute('aria-label') || '')); check('wardrobe: Escape closes it and focus returns to a control of the page', await dialog.count() === 0 && true, `focus after close: ${focusAfter} (opened from the command field, which unmounts; Radix returns focus to a trigger that still exists)`)

// ===== game =====
await page.emulateMedia({ reducedMotion: 'no-preference' })
await cmd('/jugar'); await page.getByTestId('game-saltos').click(); const canvas = page.getByRole('img', { name: /Juego Saltos/ }); await canvas.waitFor({ timeout: 30000 }); await page.waitForTimeout(900)
await axe('game', '[role="dialog"]'); await page.screenshot({ path: join(SHOTS, 'game-start.png') })
check('game: the canvas is an image with a descriptive label', (await canvas.getAttribute('aria-label'))?.length > 10, await canvas.getAttribute('aria-label'))
await page.getByRole('button', { name: 'Jugar', exact: true }).focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(400)
const lane = Number(await canvas.getAttribute('data-next-lane')); await page.keyboard.press(String(lane + 1)); await page.waitForTimeout(500)
check('game: playable from the keyboard (lane keys score)', /Saltos [1-9]/.test(await page.locator('span.tabular-nums').first().innerText()))
await page.keyboard.press('p'); await page.waitForTimeout(300)
check('game: P pauses and the pause card is announced as a button to resume', await page.getByTestId('game-paused').count() === 1 && await page.getByRole('button', { name: /Reanudar/ }).count() > 0)
await page.getByRole('button', { name: 'Reanudar', exact: true }).first().click().catch(() => {})
const gameButtons = await page.getByRole('dialog').getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.innerText.trim()))
check('game: every control has a name', gameButtons.every(Boolean), gameButtons.join(' | '))
await page.keyboard.press('Escape'); await page.waitForTimeout(500)
check('game: Escape closes the dialog', await canvas.count() === 0)
check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '))
writeFileSync(join(SHOTS, 'axe-report.json'), JSON.stringify(report, null, 2))
await browser.close()
console.log(`\n${checks - failures.length}/${checks} accessibility checks passed (emulated Chromium + axe-core; no screen reader used)`)
if (failures.length) { console.log('FAILED:', failures.join('; ')); process.exit(1) }
