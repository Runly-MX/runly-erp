#!/usr/bin/env node
// Packs the review into runly-pos-identity-review.zip: gallery, lab, captures, side by side sheets, tokens, SVG art and source.
// Usage: build.mjs, capture.mjs, then node design/pos-identity/package.mjs
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = resolve(HERE, '../..'), NAME = 'runly-pos-identity-review'
const OUT = join(HERE, '.out'), DIR = join(OUT, NAME), ZIP = join(HERE, `${NAME}.zip`), CONCEPTS = ['air', 'studio', 'flow']
const put = (p, text) => { mkdirSync(dirname(join(DIR, p)), { recursive: true }); writeFileSync(join(DIR, p), text) }
rmSync(OUT, { recursive: true, force: true }); rmSync(ZIP, { force: true })
cpSync(join(HERE, 'public'), DIR, { recursive: true, filter: (p) => !/(\.gitignore|audit\.json)$/.test(p) })
cpSync(join(HERE, 'src'), join(DIR, 'codigo'), { recursive: true })
cpSync(join(HERE, 'REQUISITOS.md'), join(DIR, 'REQUISITOS.md'))

// Every capture must exist for the three concepts in both themes.
const shots = readdirSync(join(DIR, 'shots')).filter((f) => f.endsWith('.jpg'))
const views = shots.filter((f) => f.startsWith('air-') && !f.endsWith('-dark.jpg')).map((f) => f.slice(4, -4))
for (const v of views) for (const c of CONCEPTS) for (const t of ['', '-dark']) if (!existsSync(join(DIR, 'shots', `${c}-${v}${t}.jpg`))) throw new Error(`falta ${c}-${v}${t}`)
if (shots.length !== views.length * 6) throw new Error('hay capturas sobrantes en shots/: borra la carpeta y captura de nuevo')
put('LEEME.md', readFileSync(join(HERE, 'LEEME.md'), 'utf8').replace('@SHOTS@', shots.length))

// Tokens, read from the stylesheet so they cannot drift.
const css = readFileSync(join(HERE, 'src/base.css'), 'utf8')
const block = (sel) => { const i = css.indexOf(`\n${sel} {`); if (i < 0) throw new Error(`sin tokens: ${sel}`); return Object.fromEntries([...css.slice(i, css.indexOf('\n}', i)).matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]])) }
for (const c of CONCEPTS) {
  const light = { ...block('.app'), ...block(`.app[data-concept=${c}]`) }
  put(`tokens/${c}.json`, JSON.stringify({ concepto: c, claro: light, oscuro: { ...light, ...block(`.app[data-concept=${c}][data-theme=dark]`) } }, null, 2))
}

// Product illustrations and mark as standalone SVG files.
const require = createRequire(import.meta.url), pnpm = join(ROOT, 'node_modules/.pnpm')
const { buildSync } = require(join(pnpm, readdirSync(pnpm).find((d) => /^esbuild@/.test(d)), 'node_modules/esbuild'))
buildSync({ stdin: { resolveDir: join(HERE, 'src'), loader: 'jsx', contents: `import { renderToStaticMarkup as r } from 'react-dom/server'; import { Art, Mark } from './art.jsx'; import { PRODUCTS } from './data.js'
  export const files = [['marca-runly', r(<Mark size={256} />)], ...PRODUCTS.filter((p) => p.art).map((p) => ['productos/' + p.id, r(<Art p={p} />)])]` }, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', outfile: join(OUT, 'art.cjs'), nodePaths: [join(ROOT, 'apps/desktop/node_modules')], logLevel: 'warning' })
for (const [n, svg] of require(join(OUT, 'art.cjs')).files) put(`recursos/${n}.svg`, svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '))

// Same screen, three concepts, native pixels: stacked when landscape, in a row when portrait.
const browser = await chromium.launch(), page = await browser.newPage(), title = { air: 'Air', studio: 'Studio', flow: 'Flow' }
async function sheet(file, cells, cols, width) {
  mkdirSync(dirname(join(DIR, file)), { recursive: true })
  const html = join(DIR, '_sheet.html'); writeFileSync(html, `<meta charset="utf-8"><style>@font-face{font-family:F;src:url(fonts/figtree.woff2);font-weight:300 900}body{margin:0;padding:20px;display:grid;width:max-content;gap:20px;grid-template-columns:repeat(${cols},max-content);background:#eceeef;color:#1c1f23;font:700 30px/1.4 F}figure{margin:0}img{display:block${width ? `;width:${width}px` : ''}}</style>` + cells.map(([c, v, l]) => `<figure>${l}<img src="shots/${c}-${v}.jpg"></figure>`).join(''))
  await page.goto(pathToFileURL(html).href); await page.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode())]))
  const box = await page.evaluate(() => ({ width: Math.ceil(document.body.getBoundingClientRect().width), height: Math.ceil(document.body.getBoundingClientRect().height), portrait: document.images[0].naturalHeight > document.images[0].naturalWidth }))
  if (cols === 1 && box.portrait) return sheet(file, cells, 3)
  await page.setViewportSize({ width: box.width, height: box.height }); await page.screenshot({ path: join(DIR, file), type: 'jpeg', quality: 90 })
}
const MAIN = [['sale', 'venta'], ['list', 'con lector'], ['customer', 'cliente'], ['charge-mixed', 'pago mixto'], ['done-mixed', 'venta cobrada'], ['analytics', 'analítica'], ['devices', 'equipos']], PHONE = [['phone-sale', 'teléfono, venta'], ['phone-cart', 'teléfono, ticket'], ['phone-mixed', 'teléfono, pago mixto']]
for (const [t, folder] of [['', 'claro'], ['-dark', 'oscuro']]) {
  for (const v of views) await sheet(`comparativas/${folder}/${v}.jpg`, CONCEPTS.map((c) => [c, v + t, title[c]]), 1)
  const cells = (list) => list.flatMap(([v, l]) => CONCEPTS.map((c) => [c, v + t, `${title[c]}, ${l}`]))
  await sheet(`comparativas/resumen-${folder}.jpg`, cells(MAIN), 3, 900); await sheet(`comparativas/resumen-telefono-${folder}.jpg`, cells(PHONE), 3, 560)
}
await browser.close(); rmSync(join(DIR, '_sheet.html'))

// bsdtar ships with Windows and macOS and writes portable forward-slash names.
execFileSync(process.platform === 'win32' ? 'C:/Windows/System32/tar.exe' : 'bsdtar', ['-a', '-cf', ZIP, NAME], { cwd: OUT }); rmSync(OUT, { recursive: true, force: true })
console.log(`${ZIP}: ${(statSync(ZIP).size / 1048576).toFixed(1)} MB, ${shots.length} capturas, ${views.length} pantallas comparadas en 2 temas`)
