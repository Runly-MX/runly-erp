// F06-AVI: imports the delta of a Runly Bump premium integration package (A05-A08) into the game assets, byte for byte.
// Verifies the package (checksums.sha256 over the whole package, SOURCE.sha256 over the delta, manifest sizes/hashes),
// then copies delta/<path> to apps/desktop/src/assets/games/bump/<path>. No re-encoding: the delivered files are already
// runtime WebP/SVG/OGG/M4A. Pins every file in the SOURCE.sha256 of its folder (brand/ keeps its F06-BI lines) and
// records the source package of each one in that folder's PROVENANCE.json. Never copies ZIPs, labs, masters or docs.
//   node scripts/bump-premium-import.mjs --src=<extracted integration package root> [--check]
//        [--only=<regex over delta paths>] [--package=<package name>] [--source=<source ZIP name>]
// --check compares the committed files with the package instead of writing. F06-AFI imports only the six A09 loops of the
// Premium Master Integration V1 RC1 (its manifest maps delta/<path> -> {bytes, sha256}, with no per-file source):
//   --only="^audio/[a-z]+-loop\." --package=runly-bump-premium-master-integration-v1-rc1
//   --source=runly-bump-original-soundtrack-runtime-v1-rc1.zip
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3)
const SRC = arg('src')
const check = process.argv.includes('--check')
const OUT = new URL('../apps/desktop/src/assets/games/bump/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const sha = (b) => createHash('sha256').update(b).digest('hex')
const sums = (f) => Object.fromEntries(readFileSync(f, 'utf8').trim().split(/\r?\n/).map((l) => { const [h, p] = l.split(/\s+\*?/); return [p.replace(/^\.\//, ''), h] }))

if (!SRC || !existsSync(join(SRC, 'manifest.json'))) throw new Error('Uso: --src=<raíz del paquete de integración extraído (con manifest.json)>')
for (const [p, h] of Object.entries(sums(join(SRC, 'checksums.sha256')))) if (sha(readFileSync(join(SRC, p))) !== h) throw new Error(`checksums.sha256 no coincide: ${p}`)
const manifest = JSON.parse(readFileSync(join(SRC, 'manifest.json'), 'utf8'))
const source = sums(join(SRC, 'SOURCE.sha256'))
const all = Array.isArray(manifest.files) ? manifest.files
  : Object.entries(manifest.files).map(([k, v]) => ({ path: k.replace(/^delta\//, ''), bytes: v.bytes, sha256: v.sha256, source: arg('source') ?? manifest.version }))
if (all.length !== Object.keys(source).length) throw new Error('manifest y SOURCE.sha256 no listan los mismos archivos')
const only = arg('only') ? new RegExp(arg('only')) : null
const files = only ? all.filter((f) => only.test(f.path)) : all
if (!files.length) throw new Error('--only no selecciona ningún archivo')

// Folder of the pin + provenance files for each delta path.
const pinDir = (p) => (p.startsWith('audio/sfx/') ? 'audio/sfx' : p.split('/')[0])
const groups = {}
let differ = 0
for (const f of files) {
  const from = join(SRC, 'delta', f.path), bytes = readFileSync(from), h = sha(bytes)
  if (h !== f.sha256 || bytes.length !== f.bytes || (source[f.path] ?? source[`delta/${f.path}`]) !== h) throw new Error(`hash o tamaño no coincide: ${f.path}`)
  const to = join(OUT, f.path)
  if (check) { if (!existsSync(to) || sha(readFileSync(to)) !== h) { differ++; console.log(`difiere: ${f.path}`) } }
  else { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to) }
  const dir = pinDir(f.path), name = f.path.slice(dir.length + 1)
  ;(groups[dir] ??= []).push({ name, h, bytes: f.bytes, source: f.source })
}
if (check) { console.log(differ ? `${differ} archivos difieren` : `${files.length} archivos coinciden`); process.exit(differ ? 1 : 0) }

const pkg = { package: arg('package') ?? 'runly-bump-premium-integration-a04-a08-rc1', version: manifest.version, encode: 'none: delivered runtime files copied byte for byte' }
for (const [dir, list] of Object.entries(groups)) {
  const pinFile = join(OUT, dir, 'SOURCE.sha256'), provFile = join(OUT, dir, 'PROVENANCE.json')
  const names = new Set(list.map((x) => x.name))
  const kept = existsSync(pinFile) ? readFileSync(pinFile, 'utf8').trim().split(/\r?\n/).filter((l) => l && !names.has(l.split(/\s+\*?/)[1].replace(/^\.\//, ''))) : []
  writeFileSync(pinFile, `${[...kept, ...list.map((x) => `${x.h} *./${x.name}`)].join('\n')}\n`)
  const prov = existsSync(provFile) ? JSON.parse(readFileSync(provFile, 'utf8')) : { ...pkg, files: {} }
  for (const x of list) prov.files[x.name] = { ...(dir === 'brand' ? pkg : {}), source: `${x.source}:${dir}/${x.name}`, sourceSha256: x.h, bytes: x.bytes }
  writeFileSync(provFile, `${JSON.stringify(prov, null, 2)}\n`)
  console.log(`${dir.padEnd(10)} ${list.length} archivos, ${(list.reduce((s, x) => s + x.bytes, 0) / 1000).toFixed(1)} KB`)
}
