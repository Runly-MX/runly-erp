#!/usr/bin/env node
// Builds the visual prototype (demo data only) into public/. Uses the React, lucide and esbuild already in the monorepo.
// Usage: node design/pos-identity/build.mjs
import { createRequire } from 'node:module'
import { readdirSync, statSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = resolve(HERE, '../..')
const pnpmDir = join(ROOT, 'node_modules/.pnpm')
const esbuildDir = readdirSync(pnpmDir).find((d) => /^esbuild@/.test(d))
if (!esbuildDir) throw new Error('esbuild no esta instalado: ejecuta pnpm install')
const { buildSync } = createRequire(import.meta.url)(join(pnpmDir, esbuildDir, 'node_modules/esbuild'))

const shared = { bundle: true, minify: true, outdir: join(HERE, 'public'), nodePaths: [join(ROOT, 'apps/desktop/node_modules')], logLevel: 'warning' }
buildSync({ ...shared, entryPoints: { app: join(HERE, 'src/app.jsx') }, jsx: 'automatic', format: 'iife', target: 'chrome111', define: { 'process.env.NODE_ENV': '"production"' } })
buildSync({ ...shared, entryPoints: { app: join(HERE, 'src/app.css') }, external: ['./fonts/*'] })
for (const f of ['app.js', 'app.css']) {
  const p = join(HERE, 'public', f)
  console.log(`${f}: ${(statSync(p).size / 1024).toFixed(0)} KB, ${(gzipSync(readFileSync(p)).length / 1024).toFixed(0)} KB gzip`)
}
