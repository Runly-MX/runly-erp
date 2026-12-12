// F04-C pending regression (closed in F04-D CP0): the REAL Inventory "Buscar o escribir codigo" field (ScanSearchField.jsx)
// with the REAL shared engine (lib/scanEngine.js + @runly/core/scan) and @runly/ui, bundled with esbuild and driven in a real
// Chromium by Playwright. Only the network hooks (useLabelStudio.js) are replaced by a stub with no requests: this proves the
// component and engine lifecycle in a browser, NOT the full app (login, API, company switch provider). Keys are typed by
// Playwright into the page (CDP), never into other windows. Speeds are simulated; no physical or Bluetooth reader.
//   node apps/desktop/scripts/inventory-scan-consumer-lab.mjs
import { createRequire } from 'node:module'
import { chromium } from 'playwright'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { writeFileSync } from 'node:fs'
import { claimLabRoot, releaseLabRoot } from '../../local-runtime/scripts/lab-owner.mjs'

const DESKTOP = resolve(import.meta.dirname, '..')
// esbuild is the copy Vite already ships (no new dependency).
const req = createRequire(join(DESKTOP, 'package.json'))
const { build } = createRequire(req.resolve('vite'))('esbuild')
const ROOT = join(tmpdir(), `runly-f04d-invscan-${process.pid}`)
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 240)}` : ''}`) }

const STUB = `import { useEffect, useState } from 'react'
export function useDebouncedValue(v, d = 300) { const [s, set] = useState(v); useEffect(() => { const t = setTimeout(() => set(v), d); return () => clearTimeout(t) }, [v, d]); return s }
export function useLabelAssetSearch() { return { data: { pages: [{ data: [], total: 0 }] }, isSuccess: true, isPlaceholderData: false, isFetching: false } }
export function useCoverUrls() { return { data: {} } }`
const ENTRY = `import { createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ScanSearchField } from './src/modules/runly.inventory/components/scan/ScanSearchField.jsx'
import { scanEngineState } from './src/lib/scanEngine.js'
window.__resolved = []; window.__personEnter = 0; window.__state = scanEngineState
document.addEventListener('keydown', (e) => { if (e.key === 'Enter') window.__personEnter++ })
window.__keys = []; window.addEventListener('keydown', (e) => { if (e.key.length === 1) window.__keys.push(performance.now()) }, true) // capture: the gap the engine sees // bubble phase: a reader's Enter is swallowed before
function App() {
  const [screen, setScreen] = useState('scan'), [company, setCompany] = useState('A'), [v, setV] = useState('')
  window.__go = setScreen; window.__company = setCompany
  return h('div', null, h('input', { id: 'other', 'aria-label': 'otro campo' }),
    screen === 'scan' ? h(ScanSearchField, { key: company, value: v, onChange: setV, onResolve: (c) => window.__resolved.push(company + ':' + c), onPick: () => {} }) : h('p', null, 'otra pantalla'))
}
createRoot(document.getElementById('root')).render(h(App))`

async function main() {
  claimLabRoot(ROOT, { owner: 'apps/desktop/scripts/inventory-scan-consumer-lab.mjs', purpose: 'F04-D CP0 inventory scan consumer' })
  const entry = join(DESKTOP, `.lab-entry-${process.pid}.jsx`)
  writeFileSync(entry, ENTRY)
  let bundle
  try {
    bundle = await build({ entryPoints: [entry], bundle: true, write: false, format: 'iife', jsx: 'automatic', loader: { '.js': 'jsx', '.css': 'empty', '.svg': 'empty' }, define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' }, logLevel: 'silent',
      plugins: [{ name: 'stub-network', setup(b) { b.onResolve({ filter: /useLabelStudio\.js$/ }, () => ({ path: 'stub', namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: STUB, loader: 'js', resolveDir: DESKTOP })) } }] })
  } finally { (await import('node:fs')).rmSync(entry, { force: true }) }
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    const errors = []; page.on('pageerror', (e) => errors.push(e.message))
    // Served from http://localhost (a secure context, like the app) through a route: no port is opened.
    const js = bundle.outputFiles[0].text
    await page.route('http://localhost/**', (r) => r.fulfill(r.request().url().endsWith('/lab.js') ? { contentType: 'text/javascript', body: js } : { contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><div id="root"></div><script src="/lab.js"></script>' }))
    await page.goto('http://localhost/lab')
    const field = page.getByLabel('Buscar o escribir código')
    await field.waitFor({ timeout: 10000 })
    const st = () => page.evaluate(() => window.__state())
    const burst = async (code, delay) => { await page.keyboard.type(code, { delay }); await page.keyboard.press('Enter'); await page.waitForTimeout(150) }
    const resolved = () => page.evaluate(() => window.__resolved.slice())
    const enters = () => page.evaluate(() => window.__personEnter)

    step('I1. the field without focus holds no context: no keyboard listener in the window', JSON.stringify(await st()) === JSON.stringify({ contexts: [], listening: false }), JSON.stringify(await st()))
    await page.locator('#other').click(); await burst('INV-000999', 0)
    step('I2. a reader burst into ANOTHER field is not a lookup (nothing resolved, the text stays there)', (await resolved()).length === 0 && (await page.locator('#other').inputValue()) === 'INV-000999')
    await field.click()
    step('I3. focus acquires exactly one context (inventory.lookup) and attaches the listener', JSON.stringify(await st()) === JSON.stringify({ contexts: ['inventory.lookup'], listening: true }), JSON.stringify(await st()))
    const e0 = await enters()
    await burst('INV-000123', 0)
    step('I4. a fast burst + Enter with focus is a lookup of that exact code; the Enter never reaches the field; the field is cleared', JSON.stringify(await resolved()) === JSON.stringify(['A:INV-000123']) && (await enters()) === e0 && (await field.inputValue()) === '', `${await resolved()} enters+${(await enters()) - e0}`)

    // Speeds around the default 35 ms gap. Browser timers jitter a few ms, so the edge cases stay clear of 35.
    const speeds = []
    for (const delay of [5, 15, 25, 60, 120]) {
      const before = (await resolved()).length, e1 = await enters()
      await page.evaluate(() => { window.__keys = [] })
      await burst(`SKU${delay}X1`, delay)
      const ks = await page.evaluate(() => window.__keys)
      const maxGap = Math.max(...ks.slice(1).map((t, i) => t - ks[i]))
      speeds.push({ delay, maxGapMs: Math.round(maxGap), scanned: (await enters()) === e1, resolved: (await resolved()).length - before, whole: (await resolved()).at(-1) === `A:SKU${delay}X1` })
      await field.fill('')
    }
    step('I5. keystroke speed against the default 35 ms threshold, judged on the gaps MEASURED in the page: every burst whose widest gap is <= 35 ms is a reader (Enter swallowed, one lookup), every burst with a gap > 35 ms is a person typing (Enter goes to the field); the code resolved is always the WHOLE code typed, never a truncated tail; 5 ms is a reader and 60/120 ms are a person', speeds.every((s) => s.scanned === (s.maxGapMs <= 35) && s.resolved === 1 && s.whole) && speeds[0].scanned && !speeds.at(-2).scanned && !speeds.at(-1).scanned, JSON.stringify(speeds))

    await page.locator('#other').click()
    step('I6. losing focus releases the context and detaches the listener', JSON.stringify(await st()) === JSON.stringify({ contexts: [], listening: false }), JSON.stringify(await st()))
    const r6 = (await resolved()).length; await page.locator('#other').fill(''); await burst('INV-000777', 0)
    step('I7. after blur a burst resolves nothing', (await resolved()).length === r6)

    await field.click()
    await page.evaluate(() => window.__company('B')); await page.waitForTimeout(200)
    step('I8. company switch (the field remounts with the new company): still ONE context at most, never a duplicate subscription', (await st()).contexts.length <= 1, JSON.stringify(await st()))
    await field.click(); await burst('INV-000456', 0)
    step('I9. after the switch a read belongs to the new company only', (await resolved()).at(-1) === 'B:INV-000456' && !(await resolved()).includes('A:INV-000456'), JSON.stringify(await resolved()))
    await page.evaluate(() => window.__go('other')); await page.waitForTimeout(200)
    step('I10. screen change (unmount while focused): no context, no listener left behind', JSON.stringify(await st()) === JSON.stringify({ contexts: [], listening: false }), JSON.stringify(await st()))
    for (let i = 0; i < 5; i++) { await page.evaluate(() => window.__go('scan')); await page.waitForTimeout(80); await field.click(); await page.evaluate(() => window.__go('other')); await page.waitForTimeout(80) }
    step('I11. five mount/focus/unmount cycles leave zero subscriptions', JSON.stringify(await st()) === JSON.stringify({ contexts: [], listening: false }))
    step('I12. no page errors', errors.length === 0, errors.join(' | '))
  } finally {
    await browser.close()
    releaseLabRoot(ROOT)
  }
  console.log(failed ? 'INVENTORY SCAN CONSUMER LAB FAILED' : 'INVENTORY SCAN CONSUMER LAB OK')
  process.exit(failed ? 1 : 0)
}
main().catch((e) => { console.error('LAB ERROR', e); releaseLabRoot(ROOT); process.exit(1) })
