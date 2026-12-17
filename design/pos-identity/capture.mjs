#!/usr/bin/env node
// Captures the prototype and checks each view: no horizontal overflow, "Cobrar"/confirm visible, touch targets, text contrast.
// Usage: node design/pos-identity/capture.mjs [filter]      (filter: substring of the capture name)
import { createServer } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const PUB = join(dirname(fileURLToPath(import.meta.url)), 'public'), OUT = join(PUB, 'shots'), filter = process.argv[2] ?? ''
mkdirSync(OUT, { recursive: true })
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' }
const server = createServer((q, r) => {
  const p = normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)).replace(/^[\\/]+/, '')
  try { const b = readFileSync(join(PUB, p)); r.writeHead(200, { 'content-type': MIME[extname(p)] ?? 'application/octet-stream' }); r.end(b) } catch { r.writeHead(404).end() }
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const base = `http://127.0.0.1:${server.address().port}/app.html`

const SIZE = { desk: [1920, 1080], lap: [1366, 768], term: [1024, 768, 1], tabh: [1280, 800, 1], tabv: [820, 1180, 1], phone: [390, 844, 1] }
// name: [size, query]. Every view is captured in light and dark (suffix "-dark").
const VIEWS = {
  'login': ['lap', 's=login'], 'setup': ['lap', 's=setup&step=1'], 'sale': ['lap', 's=sale&sel=leche'], 'sale-desk': ['desk', 's=sale&sel=leche'], 'list': ['lap', 's=sale&view=list'], 'list-desk': ['desk', 's=sale&view=list'],
  'weight': ['lap', 's=sale&d=weight&id=queso'], 'customer': ['lap', 's=sale&d=customer&cust=lucia'], 'charge-cash': ['lap', 's=charge&pay=cash&cust=lucia'], 'charge-card': ['lap', 's=charge&pay=card&cust=lucia'], 'charge-transfer': ['lap', 's=charge&pay=transfer&cust=lucia'], 'charge-mixed': ['lap', 's=charge&pay=mixed&cust=lucia'], 'charge-desk': ['desk', 's=charge&pay=mixed&cust=lucia'],
  'done': ['lap', 's=done'], 'done-mixed': ['lap', 's=done&pay=mixed&cust=lucia'], 'analytics': ['lap', 's=analytics'], 'analytics-desk': ['desk', 's=analytics'], 'devices': ['lap', 's=devices'], 'products': ['lap', 's=products'], 'menu': ['lap', 's=sale&d=menu'], 'kit': ['desk', 's=kit'],
  'offline': ['lap', 's=sale&net=off&d=status'], 'offline-charge': ['lap', 's=charge&pay=cash&net=off'], 'empty': ['lap', 's=sale&cart=empty'], 'noresults': ['lap', 's=sale&q=galletas'], 'loading': ['lap', 's=sale&loading=1'],
  'term-sale': ['term', 's=sale'], 'term-charge': ['term', 's=charge&pay=cash'], 'tabh-sale': ['tabh', 's=sale'], 'tabh-charge': ['tabh', 's=charge&pay=mixed&cust=lucia'], 'tabh-analytics': ['tabh', 's=analytics'], 'tabv-sale': ['tabv', 's=sale&safe=1'], 'tabv-charge': ['tabv', 's=charge&pay=cash&safe=1'], 'tabv-analytics': ['tabv', 's=analytics&safe=1'],
  ...Object.fromEntries(Object.entries({ login: 's=login', setup: 's=setup&step=0', sale: 's=sale', list: 's=sale&view=list', cart: 's=sale&cartopen=1&sel=leche', customer: 's=sale&cartopen=1&d=customer&cust=lucia', charge: 's=charge&pay=cash', card: 's=charge&pay=card', mixed: 's=charge&pay=mixed', done: 's=done&pay=mixed&cust=lucia', analytics: 's=analytics', devices: 's=devices', menu: 's=sale&d=menu' }).map(([k, q]) => [`phone-${k}`, ['phone', `${q}&safe=1`]])),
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
  for (const e of root.querySelectorAll('main *')) { const r = e.getBoundingClientRect(); if (shown(e) && r.right > vw + 1 && !e.closest('.cats, .art, .tick, .table-wrap')) { bad.push(`cut-right ${e.className || e.tagName}`); break } }
  if (needPay) { const p = [...root.querySelectorAll('.btn-pay')].find(shown), r = p?.getBoundingClientRect(); if (!r || r.bottom > vh + 1 || r.top < 0) bad.push('pay-not-visible') }
  const seen = new Set()
  for (const e of root.querySelectorAll('*')) {
    if (!shown(e) || e.closest('svg, .demo-tag, .sysbar, .art, .receipt, [data-out], :disabled') || e.closest('dialog') !== document.querySelector('dialog[open]')) continue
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
async function shoot(id, c, theme, [size, q]) {
  const [width, height, touch] = SIZE[size]
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: !!touch, isMobile: !!touch, deviceScaleFactor: size === 'phone' ? 2 : 1 }), page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(`${id}: ${e.message}`)); page.on('console', (m) => m.type() === 'error' && errors.push(`${id}: ${m.text()}`))
  page.on('request', (r) => r.url().startsWith(base.slice(0, 21)) || errors.push(`${id}: external request ${r.url()}`))
  await page.goto(`${base}?c=${c}&t=${theme}&${q}`); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(650)
  const found = await page.evaluate(audit, { touch: !!touch, needPay: /charge/.test(q) || (/s=sale/.test(q) && !/[?&]d=/.test(q)) })
  if (found.length) report[id] = found
  await page.screenshot({ path: join(OUT, `${id}.jpg`), type: 'jpeg', quality: 92 }); await ctx.close()
}
let count = 0
await Promise.all(['air', 'studio', 'flow'].map(async (c) => {
  for (const [name, view] of Object.entries(VIEWS)) for (const theme of ['light', 'dark']) {
    const id = `${c}-${name}${theme === 'dark' ? '-dark' : ''}`
    if (id.includes(filter)) { await shoot(id, c, theme, view); count++ }
  }
}))
console.log(`${count} capturas`)
await browser.close(); server.close()
writeFileSync(join(OUT, 'audit.json'), JSON.stringify({ report, errors }, null, 1))
for (const [k, v] of Object.entries(report)) console.log(k, '|', v.join(' ; ').slice(0, 400))
console.log(errors.length ? `ERRORS ${[...new Set(errors)].join('\n')}` : 'sin errores de consola ni peticiones externas')
