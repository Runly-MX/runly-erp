// Bundles the harness with the esbuild that ships with Vite (no new dependency). Usage: node build.mjs <outDir>
import { createRequire } from 'node:module'
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
// pnpm keeps esbuild next to the real vite package, not in apps/desktop/node_modules.
const viteRequire = createRequire(realpathSync(resolve('apps/desktop/node_modules/vite/package.json')))
const esbuild = await import(pathToFileURL(viteRequire.resolve('esbuild')).href)
const out = process.argv[2]
await esbuild.build({
  entryPoints: [resolve('scripts/website-theme-harness/entry.jsx')], bundle: true, outdir: out, format: 'iife', platform: 'browser', jsx: 'automatic',
  loader: { '.js': 'jsx', '.woff2': 'dataurl', '.woff': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl', '.webp': 'dataurl', '.jpg': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [resolve('apps/desktop/node_modules')], logLevel: 'error',
})
