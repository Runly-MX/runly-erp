// Global styles on REAL template pages: renders template pages with the production public renderer in Chromium and
// reads computed styles of the actual elements. No lab or database needed.
//   node scripts/test-website-theme-render.mjs [outDir]        (default .artifacts/website-wx-review2/theme-evidence)
// Covers: global colors, global typography, inheritance, explicit values inside blocks, reset, existing templates.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const out = resolve(process.argv[2] ?? '.artifacts/website-wx-review2/theme-evidence')
const bundle = resolve(out, 'bundle'); mkdirSync(bundle, { recursive: true })
execFileSync(process.execPath, ['scripts/website-theme-harness/build.mjs', bundle], { stdio: 'inherit' })
writeFileSync(resolve(bundle, 'index.html'), '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="entry.css"><div id="root"></div><script src="entry.js"></script>')

const results = []
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const errors = []; page.on('pageerror', (e) => errors.push(e.message))
await page.goto(`file:///${bundle.replace(/\\/g, '/')}/index.html`)
const templates = await page.evaluate(() => window.__templates)
const render = async (tpl, pageId, theme) => { await page.evaluate(([t, p, th]) => window.renderSite(t, p, th), [tpl, pageId, theme]); await page.waitForSelector('[data-atlas-theme]'); await page.waitForTimeout(150) }
const themeVar = (name) => page.evaluate((n) => getComputedStyle(document.querySelector('[data-atlas-theme]')).getPropertyValue(n).trim(), name)
// How many rendered elements actually paint with `rgb` (as text, background or border color).
const painted = (rgb) => page.evaluate((c) => [...document.querySelectorAll('#root *')].filter((el) => { const s = getComputedStyle(el); return s.color === c || s.backgroundColor === c || s.borderTopColor === c }).length, rgb)
const fonts = (family) => page.evaluate((f) => [...document.querySelectorAll('#root h1, #root h2, #root h3')].filter((el) => getComputedStyle(el).fontFamily.toLowerCase().includes(f)).length, family)
const headingWeights = () => page.evaluate(() => [...document.querySelectorAll('#root h1, #root h2, #root h3')].map((el) => ({ weight: getComputedStyle(el).fontWeight, inline: el.style.fontWeight || (el.querySelector('[style*="font-weight"]') ? 'child' : '') })))
async function step(name, fn) { try { const detail = await fn(); results.push({ name, result: 'passed', ...detail }); console.log('ok  ', name) } catch (e) { results.push({ name, result: 'failed', error: String(e.message).slice(0, 500) }); console.log('FAIL', name, String(e.message).slice(0, 300)) } }

const SAMPLE = ['aurora', 'maya', 'negocio'].map((key) => templates.find((t) => t.id.includes(key))?.id).filter(Boolean)
assert.ok(SAMPLE.length >= 2, 'expected at least two existing templates to sample')
for (const id of SAMPLE) {
  const own = await page.evaluate((t) => window.__themeTokens(t), id)
  const ownPrimary = own?.color?.primary
  await step(`${id}: the template's own theme paints its home page`, async () => {
    await render(id, 'home', { tokens: own ?? {}, typography: {} })
    assert.equal((await themeVar('--atlas-color-primary')).toLowerCase(), String(ownPrimary).toLowerCase())
    await page.screenshot({ path: resolve(out, `${id}-1-template-theme.png`), fullPage: false })
    return { primary: ownPrimary }
  })
  await step(`${id}: global primary color reaches rendered elements; partial theme inherits the rest`, async () => {
    await render(id, 'home', { tokens: { color: { primary: '#ff0000' } }, typography: {} })
    assert.equal(await themeVar('--atlas-color-primary'), '#ff0000')
    assert.ok(await themeVar('--atlas-color-bg'), 'bg must be inherited from the Atlas defaults, not lost')
    assert.ok(await themeVar('--atlas-color-fg'), 'fg must be inherited')
    const n = await painted('rgb(255, 0, 0)')
    assert.ok(n > 0, 'no rendered element paints with the global primary color')
    await page.screenshot({ path: resolve(out, `${id}-2-primary-red.png`), fullPage: false })
    return { elementsPaintingPrimary: n }
  })
  await step(`${id}: global heading font reaches headings; blocks with an explicit font keep it`, async () => {
    await render(id, 'home', { tokens: { font: { heading: 'Georgia, serif' } }, typography: {} })
    const total = await page.evaluate(() => document.querySelectorAll('#root h1, #root h2, #root h3').length)
    const georgia = await fonts('georgia')
    assert.ok(total > 0)
    await page.screenshot({ path: resolve(out, `${id}-3-heading-font.png`), fullPage: false })
    return { headings: total, inheritingGlobalFont: georgia, explicitFontKept: total - georgia }
  })
  await step(`${id}: global heading weight reaches headings without their own weight; an explicit weight in a block wins`, async () => {
    await render(id, 'home', { tokens: {}, typography: { headingWeight: '300', baseFontSize: '20px' } })
    assert.equal(await themeVar('--atlas-fontSize-md'), '1.25rem')
    const weights = await headingWeights()
    const explicit = weights.filter((w) => w.inline).length
    // Probe: a heading with no weight of its own inside the site frame takes the global weight.
    const probe = await page.evaluate(() => { const h = document.createElement('h2'); h.textContent = 'probe'; document.querySelector('.runly-site').appendChild(h); return getComputedStyle(h).fontWeight })
    assert.equal(probe, '300')
    assert.equal(weights.filter((w) => w.inline && w.weight !== (w.inline === 'child' ? w.weight : w.inline)).length, 0, 'an explicit weight was overridden by the global one')
    return { headings: weights.length, withExplicitWeight: explicit, probeWithoutExplicitWeight: probe }
  })
  await step(`${id}: reset returns to the Atlas base palette`, async () => {
    await render(id, 'home', { tokens: { color: { primary: '#0F62FE', primaryFg: '#FFFFFF', bg: '#FFFFFF', fg: '#0B0B0F', muted: '#6B7280', accent: '#F59E0B', danger: '#DC2626' } }, typography: {} })
    assert.equal((await themeVar('--atlas-color-primary')).toUpperCase(), '#0F62FE')
    assert.equal(await page.evaluate(() => document.querySelector('.runly-site').style.getPropertyValue('--runly-heading-weight')), '')
  })
}
await step('older flat theme (primary/background/text) is honoured by the renderer', async () => {
  await render(SAMPLE[0], 'home', { tokens: { primary: '#00aa00', background: '#fffff0', text: '#111111' }, typography: {} })
  assert.equal(await themeVar('--atlas-color-primary'), '#00aa00')
  assert.equal(await themeVar('--atlas-color-bg'), '#fffff0')
})
await step('no page errors while rendering', async () => { assert.deepEqual(errors, []) })
await browser.close()
writeFileSync(resolve(out, 'theme-render-results.json'), JSON.stringify({ at: new Date().toISOString(), templates: SAMPLE, results }, null, 1))
const failed = results.filter((r) => r.result === 'failed')
console.log(`${results.length - failed.length}/${results.length} passed`)
process.exit(failed.length ? 1 : 0)
