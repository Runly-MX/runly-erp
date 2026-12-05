// Local-reader benchmark in real Chromium: node packages/offline/bench/run-reader-bench.mjs [3000 10000 ...]
// Builds reader-bench.js with the desktop app's Vite into a temp folder, serves it on loopback, prints JSON.
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const here = resolve(import.meta.dirname)
const sizes = process.argv.slice(2).map(Number).filter(Boolean)
const N = sizes.length ? sizes : [3000, 10000, 30000, 50000]
const desktop = createRequire(resolve(here, '../../../apps/desktop/package.json'))
const { build } = await import(pathToFileURL(desktop.resolve('vite')).href)
const { chromium } = createRequire(resolve(here, '../../../package.json'))('playwright')
const out = mkdtempSync(join(tmpdir(), 'reader-bench-'))
const server = createServer((req, res) => {
  if (req.url === '/') { res.setHeader('Content-Type', 'text/html'); return res.end('<!doctype html><script type="module" src="/bench.js"></script>') }
  res.setHeader('Content-Type', 'text/javascript'); res.end(readFileSync(join(out, 'bench.js')))
})
let browser
try {
  await build({ configFile: false, logLevel: 'error', root: here, build: { outDir: out, emptyOutDir: true, minify: true, lib: { entry: join(here, 'reader-bench.js'), formats: ['es'], fileName: () => 'bench.js' } } })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  browser = await chromium.launch({ args: ['--js-flags=--expose-gc', '--enable-precise-memory-info'] })
  const results = []
  for (const n of N) {
    const page = await (await browser.newContext()).newPage()
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    await page.waitForFunction(() => window.benchReady)
    results.push(await page.evaluate((n) => window.runBench(n), n))
    console.log(JSON.stringify(results.at(-1)))
    await page.context().close()
  }
  if (process.env.BENCH_OUT) writeFileSync(process.env.BENCH_OUT, JSON.stringify(results, null, 2))
} finally {
  await browser?.close()
  server.close()
  rmSync(out, { recursive: true, force: true })
}
