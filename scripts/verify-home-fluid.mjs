// Home 2.2 U1: geometric checks of the Inicio across a size matrix (emulated Chromium, NOT physical devices).
// Runs against the dev servers that are already up (web 5173, API 4010), logging in with the local E2E user from .env
// (E2E_USER_EMAIL / E2E_USER_PASSWORD, never printed) in a test company. Deliberate overlaps (glass dock over content,
// the bottom fade) are not checked: the rules below only fail on unintended collisions.
//   node scripts/verify-home-fluid.mjs [--shots=<dir>]
import { mkdirSync, readFileSync } from 'node:fs'
import { chromium } from 'playwright'

const WEB = process.env.E2E_WEB ?? 'http://localhost:5173'
const COMPANY = process.env.E2E_COMPANY ?? '01a104ec-6405-7281-87f3-5f80cef7a306'
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
const shotsDir = process.argv.find((a) => a.startsWith('--shots='))?.slice(8)
if (shotsDir) mkdirSync(shotsDir, { recursive: true })

const SIZES = [[320, 640], [360, 740], [375, 667], [390, 844], [414, 896], [430, 932], [768, 1024], [1024, 768], [1440, 900], [1920, 1080], [390, 400], [844, 390], [667, 375]]
const failures = []
let checks = 0
const check = (name, cond, detail = '') => { checks += 1; if (!cond) { failures.push(`${name}${detail ? ` - ${detail}` : ''}`); console.log(`FAIL ${name} ${detail}`) } }

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'es-MX' })
await context.addInitScript((id) => { try { localStorage.setItem('runly-active-company', id) } catch { /* ignore */ } }, COMPANY)
const page = await context.newPage()
await page.goto(`${WEB}/`)
await page.locator('#identifier').fill(env.E2E_USER_EMAIL)
await page.locator('input[type="password"]').fill(env.E2E_USER_PASSWORD)
await page.locator('button[type="submit"]').click()
await page.waitForSelector('h1', { timeout: 40000 })
await page.waitForTimeout(1500)

const measure = () => page.evaluate(() => {
  const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, r: b.right, b: b.bottom, w: b.width, h: b.height } }
  const avatar = document.querySelector('button[aria-label="MirAI"]')
  const bubble = [...document.querySelectorAll('button')].find((b) => /w-max/.test(b.className) && /fluid-glass/.test(b.className))
  const rows = [...document.querySelectorAll('[role="group"]')].filter((g) => ['Continuar', 'Favoritos'].includes(g.getAttribute('aria-label')))
  const header = document.querySelector('header')
  const h1 = document.querySelector('h1')
  const lh = bubble ? parseFloat(getComputedStyle(bubble).lineHeight) || 20 : 20
  // The dock is the sticky bottom layer that holds the fluid-edge; its composer is the first glass child.
  const edge = document.querySelector('.fluid-edge')
  const dock = edge?.parentElement
  const composer = dock ? dock.querySelector('.fluid-glass') : null
  const main = document.querySelector('main')
  return {
    vw: innerWidth, vh: innerHeight, docW: document.documentElement.scrollWidth,
    avatar: r(avatar), bubble: r(bubble), bubbleLines: bubble ? Math.round((bubble.getBoundingClientRect().height - 20) / lh) : 0,
    rows: rows.map((g) => ({ label: g.getAttribute('aria-label'), ...r(g), sw: g.scrollWidth, cw: g.clientWidth })),
    header: r(header), h1: r(h1), composer: r(composer), dock: r(dock), mainScrolls: main ? main.scrollHeight > main.clientHeight + 1 : false,
  }
})

async function scenario(label, { w, h, dark = false, font = 1 }) {
  await page.setViewportSize({ width: w, height: h })
  await page.evaluate(([d, f]) => { document.documentElement.classList.toggle('dark', d); document.documentElement.style.fontSize = f === 1 ? '' : `${16 * f}px` }, [dark, font])
  await page.waitForTimeout(500)
  // Wake MirAI's bubble (one tap) so its geometry is measurable at every size.
  const avatar = page.locator('button[aria-label="MirAI"]').first()
  if (await avatar.count()) { await avatar.click({ force: true }).catch(() => {}); await page.waitForTimeout(900) }
  const m = await measure()
  check(`${label}: no horizontal page scroll`, m.docW <= m.vw + 1, `${m.docW} > ${m.vw}`)
  if (m.bubble) {
    check(`${label}: bubble inside the viewport`, m.bubble.x >= 0 && m.bubble.r <= m.vw + 0.5, `${Math.round(m.bubble.x)}..${Math.round(m.bubble.r)}`)
    check(`${label}: bubble below the header`, !m.header || m.bubble.y >= m.header.b - 0.5, `${Math.round(m.bubble.y)} < ${Math.round(m.header?.b)}`)
    check(`${label}: bubble wide enough (at most 3 lines)`, m.bubbleLines <= 3, `${m.bubbleLines} lines, ${Math.round(m.bubble.w)}px`)
    check(`${label}: bubble does not cover MirAI`, !m.avatar || m.bubble.b <= m.avatar.y + 2, `${Math.round(m.bubble.b)} > ${Math.round(m.avatar?.y)}`)
  }
  if (m.avatar && m.h1) check(`${label}: MirAI above the title`, m.avatar.b <= m.h1.y + 2)
  if (m.h1) check(`${label}: title inside the viewport`, m.h1.x >= 0 && m.h1.r <= m.vw + 0.5)
  for (const row of m.rows) {
    check(`${label}: ${row.label} row stays inside the page`, row.x >= -1 && row.r <= m.vw + 22, `${Math.round(row.x)}..${Math.round(row.r)}`)
  }
  // Scrolled to the end, the last content sits above the dock (phones).
  if (m.dock && m.composer && m.mainScrolls) {
    await page.evaluate(() => { const main = document.querySelector('main'); main.scrollTop = main.scrollHeight })
    await page.waitForTimeout(400)
    const e = await measure()
    const last = e.rows.at(-1)
    if (last && e.composer) check(`${label}: last row scrolls above the composer`, last.b <= e.composer.y + 2, `${Math.round(last.b)} > ${Math.round(e.composer.y)}`)
    await page.evaluate(() => { const main = document.querySelector('main'); main.scrollTop = 0 })
  }
  if (shotsDir) await page.screenshot({ path: `${shotsDir}/${label.replace(/[^a-z0-9]+/gi, '-')}.png` })
  return m
}

for (const [w, h] of SIZES) {
  await scenario(`${w}x${h}`, { w, h })
  if ([390, 1440].includes(w) && h > 800) await scenario(`${w}x${h} dark`, { w, h, dark: true })
}
await scenario('360x740 text 150%', { w: 360, h: 740, font: 1.5 })
await scenario('390x844 text 125%', { w: 390, h: 844, font: 1.25 })
await browser.close()

console.log(`\n${checks - failures.length}/${checks} geometric checks passed (emulated Chromium; no physical device was used)`)
if (failures.length) { console.log(failures.join('\n')); process.exit(1) }
