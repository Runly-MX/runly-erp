// F06-BI: imports the selected files of an approved Runly Bump brand runtime pack into the game assets. Never imports
// the whole pack, originals, candidates or previews. Each selected PNG (lossless source of the pack) is encoded once as
// WebP quality 90 with lossless alpha (inventory delivery convention for alpha art); no resize, recolour or redraw.
// Writes apps/desktop/src/assets/games/bump/brand/*.webp, brand/SOURCE.sha256 (pinned output hashes) and
// brand/PROVENANCE.json (pack, version, source file and its sha256 for every output).
//   node scripts/bump-brand-import.mjs --src=<extracted runtime pack root> [--check]
// --check re-encodes in memory and compares with the committed files (sharp output is deterministic per version).
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const sharp = createRequire(new URL('../apps/api/package.json', import.meta.url))('sharp')
const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3)
const SRC = arg('src')
const OUT = new URL('../apps/desktop/src/assets/games/bump/brand/', import.meta.url)
const check = process.argv.includes('--check')

// output name -> source file in <pack>/runtime/. Usage is documented in docs/games/RUNLY_BUMP_ART_INVENTORY.md.
export const SELECTION = Object.freeze({
  'logo-main-high.webp': 'logo-main-512.png',
  'logo-main-low.webp': 'logo-main-256.png',
  'logo-compact-high.webp': 'logo-compact-512.png',
  'logo-compact-low.webp': 'logo-compact-256.png',
  'icon-256.webp': 'icon-256.png',
  'icon-128.webp': 'icon-128.png',
  'icon-64.webp': 'icon-64.png',
  'decor-crown.webp': 'decor-crown.png',
  'decor-spark-gold.webp': 'decor-spark-gold.png',
  'decor-spark-purple-small.webp': 'decor-spark-purple-small.png',
  'decor-island-green-small.webp': 'decor-island-green-small.png',
})

const sha = (b) => createHash('sha256').update(b).digest('hex')
if (!SRC || !existsSync(join(SRC, 'manifest.json'))) throw new Error('Uso: --src=<raíz del paquete runtime extraído (con manifest.json)>')
const manifest = JSON.parse(readFileSync(join(SRC, 'manifest.json'), 'utf8'))
const sums = Object.fromEntries(readFileSync(join(SRC, 'checksums.sha256'), 'utf8').trim().split(/\r?\n/).map((l) => { const [h, p] = l.split(/\s+\*?/); return [p.replace(/^\.\//, ''), h] }))
mkdirSync(OUT, { recursive: true })
const pins = [], provenance = { pack: 'runly-bump-brand-runtime', version: manifest.version, phase: manifest.phase, encode: 'webp quality 90, alphaQuality 100, effort 6, smartSubsample (sharp)', files: {} }
let mismatch = 0
for (const [out, src] of Object.entries(SELECTION)) {
  const srcBytes = readFileSync(join(SRC, 'runtime', src))
  const srcSha = sha(srcBytes)
  if (sums[`runtime/${src}`] !== srcSha) throw new Error(`checksum del paquete no coincide: ${src}`)
  const meta = await sharp(srcBytes).metadata()
  if (!meta.hasAlpha) throw new Error(`${src} no tiene canal alfa`)
  const bytes = await sharp(srcBytes).webp({ quality: 90, alphaQuality: 100, effort: 6, smartSubsample: true }).toBuffer()
  if (check) { const cur = readFileSync(new URL(out, OUT)); if (sha(cur) !== sha(bytes)) { mismatch++; console.log(`difiere: ${out}`) } }
  else writeFileSync(new URL(out, OUT), bytes)
  pins.push(`${sha(bytes)} *./${out}`)
  provenance.files[out] = { source: `runtime/${src}`, sourceSha256: srcSha, width: meta.width, height: meta.height, bytes: bytes.length }
  console.log(`${out.padEnd(32)} ${meta.width}x${meta.height}  ${(bytes.length / 1024).toFixed(1)} KB`)
}
if (check) { console.log(mismatch ? `${mismatch} archivos difieren` : 'todos coinciden'); process.exitCode = mismatch ? 1 : 0 }
else {
  writeFileSync(new URL('SOURCE.sha256', OUT), `${pins.join('\n')}\n`)
  writeFileSync(new URL('PROVENANCE.json', OUT), `${JSON.stringify(provenance, null, 2)}\n`)
  const total = Object.values(provenance.files).reduce((s, f) => s + f.bytes, 0)
  console.log(`${pins.length} archivos, ${(total / 1024).toFixed(1)} KB en total`)
}
