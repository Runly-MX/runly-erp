#!/usr/bin/env node
// Captures the prototype and checks each view: no horizontal overflow, "Cobrar"/confirm visible, touch targets, text contrast.
// Usage: node design/pos-airflow/capture.mjs [filter]      (filter: substring of the capture name)
import { createServer } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const PUB = join(dirname(fileURLToPath(import.meta.url)), 'public'), OUT = join(PUB, 'shots'), exact = process.argv[2]?.startsWith('='), filter = (process.argv[2] ?? '').replace('=', '')
mkdirSync(OUT, { recursive: true })
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.webp': 'image/webp' }
const server = createServer((q, r) => {
  const p = normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)).replace(/^[\\/]+/, '')
  try { const b = readFileSync(join(PUB, p)); r.writeHead(200, { 'content-type': MIME[extname(p)] ?? 'application/octet-stream' }); r.end(b) } catch { r.writeHead(404).end() }
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const base = `http://127.0.0.1:${server.address().port}/app.html`

const SIZE = { desk: [1920, 1080], lap: [1366, 768], term: [1024, 768, 1], tabh: [1280, 800, 1], tabv: [820, 1180, 1], phone: [390, 844, 1] }
// name: [size, query]. Every view is captured in light and dark (suffix "-dark").
const VIEWS = {
  'login': ['lap', 's=login'], 'setup': ['lap', 's=setup&step=1'], 'sale': ['lap', 's=sale&sel=leche'], 'sale-desk': ['desk', 's=sale&sel=leche'], 'counter': ['lap', 's=sale&mode=counter&sel=agua'], 'counter-desk': ['desk', 's=sale&mode=counter&sel=agua'], 'counter-search': ['lap', 's=sale&mode=counter&q=ca'],
  'nopics': ['lap', 's=sale&pics=none'], 'weight': ['lap', 's=sale&d=weight&id=queso'], 'customer': ['lap', 's=sale&d=customer'], 'customer-search': ['lap', 's=sale&d=customer&id=fon'], 'wholesale': ['lap', 's=sale&cust=fonda'],
  'cash': ['lap', 's=charge&pay=cash'], 'card': ['lap', 's=charge&pay=card'], 'transfer': ['lap', 's=charge&pay=transfer'], 'credit': ['lap', 's=charge&pay=credit&cust=fonda'], 'points': ['lap', 's=charge&pay=points&cust=lucia'], 'mixed': ['lap', 's=charge&pay=mixed&cust=lucia'], 'wait': ['lap', 's=charge&pay=wait'], 'recover': ['lap', 's=charge&pay=recover'], 'void': ['lap', 's=charge&pay=approved&d=void&id=1'], 'card-offline': ['lap', 's=charge&pay=card&net=off&cust=lucia'], 'mixed-desk': ['desk', 's=charge&pay=mixed&cust=luna'],
  'done': ['lap', 's=done'], 'done-offline': ['lap', 's=done&pay=mixed&cust=lucia&net=off'], 'analytics': ['lap', 's=analytics'], 'analytics-desk': ['desk', 's=analytics'], 'products': ['lap', 's=products'], 'product': ['lap', 's=products&d=product&id=aguacate'], 'devices': ['lap', 's=devices'], 'menu': ['lap', 's=sale&d=menu'], 'offline': ['lap', 's=sale&net=off&d=status'], 'empty': ['lap', 's=sale&cart=empty'], 'loading': ['lap', 's=sale&loading=1'], 'kit': ['desk', 's=kit'], 'lite': ['lap', 's=charge&pay=cash&lite=1'],
  'term-sale': ['term', 's=sale'], 'term-counter': ['term', 's=sale&mode=counter&sel=agua'], 'term-mixed': ['term', 's=charge&pay=mixed&cust=lucia'], 'tabh-sale': ['tabh', 's=sale'], 'tabh-cash': ['tabh', 's=charge&pay=cash'], 'tabv-sale': ['tabv', 's=sale&safe=1'], 'tabv-counter': ['tabv', 's=sale&mode=counter&sel=agua&safe=1'], 'tabv-mixed': ['tabv', 's=charge&pay=mixed&cust=lucia&safe=1'],
  ...Object.fromEntries(Object.entries({ login: 's=login', setup: 's=setup&step=0', sale: 's=sale', counter: 's=sale&mode=counter&sel=agua', cart: 's=sale&open=1&sel=leche', customer: 's=sale&d=customer&cust=luna', cash: 's=charge&pay=cash', card: 's=charge&pay=card', transfer: 's=charge&pay=transfer', mixed: 's=charge&pay=mixed&cust=lucia', wait: 's=charge&pay=wait', done: 's=done&pay=mixed&cust=lucia', analytics: 's=analytics', products: 's=products', devices: 's=devices' }).map(([k, q]) => [`phone-${k}`, ['phone', `${q}&safe=1`]])),
}

/** Runs in the page. Contrast is computed for text over solid ancestors; translucent layers are composited down to the base. */
function audit({ touch, needPay }) {
  const bad = [], vw = innerWidth, vh = innerHeight, root = document.querySelector('.app')
  const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true })
  const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255] }
  const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1)
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }); return .2126 * r + .7152 * g + .0722 * b }
  const shown = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw }
  if (document.documentElement.scrollWidth > vw || root.scrollWidth > vw + 1) bad.push(`overflow-x ${root.scrollWidth}`)
  for (const e of root.querySelectorAll('main *')) { const r = e.getBoundingClientRect(); if (shown(e) && r.right > vw + 1 && !e.closest('.cats, .pic, .tick, .table-wrap, .behind')) { bad.push(`cut-right ${e.className || e.tagName}`); break } }
  if (needPay) { const p = [...root.querySelectorAll('.btn-pay')].find(shown), r = p?.getBoundingClientRect(); if (!r || r.bottom > vh + 1 || r.top < 0) bad.push('pay-not-visible') }
  const seen = new Set()
  for (const e of root.querySelectorAll('*')) {
    if (!shown(e) || e.closest('svg, .demo-tag, .sysbar, .pic, .receipt, .behind, [data-out], :disabled') || e.closest('dialog') !== document.querySelector('dialog[open]')) continue
    const txt = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
    if (txt) {
      const chain = []; for (let a = e; a; a = a.parentElement) chain.push(a)
      let bg = rgba(getComputedStyle(root).backgroundColor); for (const a of chain.reverse()) bg = over(rgba(getComputedStyle(a).backgroundColor), bg)
      const s = getComputedStyle(e), fg = over(rgba(s.color), bg), [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x), ratio = (a + .05) / (b + .05), px = parseFloat(s.fontSize), large = px >= 24 || (px >= 18.6 && s.fontWeight >= 700)
      if (ratio < (large ? 3 : 4.5)) seen.add(`contrast ${ratio.toFixed(2)} .${e.className || e.parentElement.className}`)
    }
    if (touch && e.matches('button, input')) { const r = e.getBoundingClientRect(); if (r.height < 43.5 || r.width < 43.5) if (!e.matches('.is-hint, .linkbtn, .amount input')) seen.add(`target ${Math.round(r.width)}x${Math.round(r.height)} .${e.className || e.parentElement.className}`) }
  }
  return [...bad, ...seen]
}

const browser = await chromium.launch(), report = {}, errors = []
async function shoot(id, theme, [size, q]) {
  const [width, height, touch] = SIZE[size]
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: !!touch, isMobile: !!touch, deviceScaleFactor: size === 'phone' ? 2 : 1 }), page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(`${id}: ${e.message}`)); page.on('console', (m) => m.type() === 'error' && errors.push(`${id}: ${m.text()}`))
  page.on('request', (r) => r.url().startsWith(base.slice(0, 21)) || errors.push(`${id}: external request ${r.url()}`))
  await page.goto(`${base}?t=${theme}&${q}`); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(650)
  const found = await page.evaluate(audit, { touch: !!touch, needPay: /charge/.test(q) || (/s=sale/.test(q) && !/[?&]d=/.test(q)) })
  if (found.length) report[id] = found
  await page.screenshot({ path: join(OUT, `${id}.jpg`), type: 'jpeg', quality: 92 }); await ctx.close()
}
let count = 0
const jobs = Object.entries(VIEWS).flatMap(([name, view]) => ['light', 'dark'].map((theme) => [`${name}${theme === 'dark' ? '-dark' : ''}`, theme, view])).filter(([id]) => (exact ? filter === id : id.includes(filter)))
await Promise.all([0, 1, 2, 3].map(async () => { while (jobs.length) { const [id, theme, view] = jobs.shift(); await shoot(id, theme, view); count++ } }))
console.log(`${count} capturas`)
await browser.close(); server.close()
writeFileSync(join(OUT, 'audit.json'), JSON.stringify({ report, errors }, null, 1))
for (const [k, v] of Object.entries(report)) console.log(k, '|', v.join(' ; ').slice(0, 400))
console.log(errors.length ? `ERRORS ${[...new Set(errors)].join('\n')}` : 'sin errores de consola ni peticiones externas')
