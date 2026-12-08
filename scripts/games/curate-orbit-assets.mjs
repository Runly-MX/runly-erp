// Curates the MirAI Orbit runtime art from the cumulative package into apps/desktop/src/assets/games/orbit/.
//   node scripts/games/curate-orbit-assets.mjs <path to the extracted mirai-orbit-v1.5 folder>
// Verifies the package checksums first, copies only what the game draws (no concept/, previews/, audio/source/, atlases or
// standalone HTML), rebuilds the liquid ribbons from the 2172 px sources as WebP, and removes green spill from the
// semi-transparent edges of the raster sprites (reported per file). Idempotent; prints the bytes per folder.
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const sharp = createRequire(new URL('../../apps/api/package.json', import.meta.url))('sharp')
const PKG = process.argv[2]
if (!PKG) { console.error('usage: node scripts/games/curate-orbit-assets.mjs <mirai-orbit-v1.5 folder>'); process.exit(1) }
const OUT = new URL('../../apps/desktop/src/assets/games/orbit/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const RT = join(PKG, 'runtime')

// 1. Checksums.
let bad = 0, n = 0
for (const line of readFileSync(join(PKG, 'checksums.sha256'), 'utf8').split(/\r?\n/).filter(Boolean)) {
  const [hash, file] = line.split(/\s+\*?/)
  n += 1
  if (createHash('sha256').update(readFileSync(join(PKG, file))).digest('hex') !== hash) { bad += 1; console.error(`checksum mismatch: ${file}`) }
}
if (bad) process.exit(2)
console.log(`checksums ok (${n} files)`)

rmSync(OUT, { recursive: true, force: true })
const copies = {
  planets: ['crystal', 'garden', 'gas', 'ice', 'moon', 'ocean', 'ringed', 'station', 'volcanic'].map((k) => `planets/${k}.webp`),
  hazards: ['asteroid', 'comet', 'black-hole', 'solar-flare'].map((k) => `hazards/${k}.webp`),
  collectibles: ['star', 'crystal', 'shield-glass', 'magnet', 'time-warp'].map((k) => `collectibles/${k}.webp`),
  character: ['flight', 'celebrate', 'surprised'].map((k) => `character/${k}.webp`)
    .concat(['default', 'violet', 'mint', 'gold'].flatMap((c) => ['torso', 'left-arm', 'right-arm'].map((p) => `character/motion/${c}-${p}.webp`)))
    .concat(['character/modular/head.webp'])
    .concat(['neutral', 'happy', 'blink', 'surprised', 'focused', 'sad', 'dizzy', 'celebrate'].map((e) => `character/modular/expressions/${e}.webp`)),
  wardrobe: ['character/wardrobe/halo.svg', 'character/wardrobe/antenna.svg', 'character/wardrobe/star-pin.svg', 'character/wardrobe/orbit-pin.svg',
    'character/modular/wardrobe/crystal-pin.svg', 'character/modular/wardrobe/signal-pin.svg'],
  environments: ['cradle', 'crystal', 'solar'].flatMap((r) => [`environments/${r}.webp`, `environments/${r}-stars-0.webp`, `environments/${r}-stars-1.webp`]),
  effects: ['gravity-ripple', 'capture', 'capture-perfect', 'impact-ring', 'shield-pulse', 'spark'].map((k) => `effects/${k}.svg`),
  branding: ['branding/logo.svg', 'branding/catalog.webp', 'ui/trophy.webp'],
  audio: ['capture', 'crystal', 'defeat', 'impact', 'launch', 'low-energy', 'magnet', 'pause', 'perfect', 'record', 'region', 'resume', 'shield', 'star', 'time-warp', 'ambient-cradle', 'ambient-crystal', 'ambient-solar'].map((k) => `audio/${k}.ogg`),
}

// Green spill: semi-transparent edge pixels whose green clearly dominates red and blue (the package's own criterion,
// G > R+40 and G > B+40, widened to every alpha below 250). Green is pulled down to max(R, B).
async function despill(src, dst) {
  const { data, info } = await sharp(src).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let fixed = 0
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]]
    if (a > 0 && a < 250 && g > r + 40 && g > b + 40) { data[i + 1] = Math.max(r, b); fixed += 1 }
  }
  if (!fixed) { copyFileSync(src, dst); return 0 }
  await sharp(data, { raw: info }).webp({ quality: 90, alphaQuality: 100, effort: 6 }).toFile(dst)
  return fixed
}

const sizes = {}
for (const [group, files] of Object.entries(copies)) {
  for (const f of files) {
    const name = f.replace(/^(character\/modular\/wardrobe\/|character\/modular\/|character\/motion\/|character\/wardrobe\/|character\/|planets\/|hazards\/|collectibles\/|environments\/|effects\/|branding\/|ui\/|audio\/)/, '')
    const dst = join(OUT, group, name)
    mkdirSync(dirname(dst), { recursive: true })
    // Planets/hazards/collectibles/character are drawn over colored space: check them for spill. Greens of the garden
    // planet are opaque, so they are never touched.
    const spill = /\.webp$/.test(f) && ['planets', 'hazards', 'collectibles', 'character'].includes(group) ? await despill(join(RT, f), dst) : (copyFileSync(join(RT, f), dst), 0)
    if (spill) console.log(`despill ${f}: ${spill} px`)
    sizes[group] = (sizes[group] ?? 0) + statSync(dst).size
  }
}

// Liquid ribbons rebuilt from the full-resolution panoramas (the runtime ones are 1600 x 173).
for (const r of ['cradle', 'crystal', 'solar']) {
  const dst = join(OUT, 'environments', `${r}-ribbon.webp`)
  await sharp(join(PKG, 'environments', `${r}-panorama.png`)).webp({ quality: 80, effort: 6 }).toFile(dst)
  sizes.environments += statSync(dst).size
}

writeFileSync(join(OUT, 'SOURCE.md'), `# MirAI Orbit runtime art\n\nCurated by \`scripts/games/curate-orbit-assets.mjs\` from the MirAI Orbit V1.5 RC package (manifest 0.1.5-rc, ${n} checksums verified). Do not edit by hand: change the package and re-run the script. Provenance and licensing: see \`docs/games/MIRAI_ORBIT.md\`.\n`)
let total = 0
for (const [g, b] of Object.entries(sizes)) { total += b; console.log(`${g.padEnd(13)} ${(b / 1024).toFixed(1)} KB`) }
console.log(`total         ${(total / 1024).toFixed(1)} KB -> ${OUT}`)
