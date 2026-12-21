// Builds the web fonts that published Runly sites load from their own origin (apps/api/public/website-fonts).
// Source: the licensed, unmodified OFL files Studio ships (apps/desktop/public/studio-fonts, see sources.json).
// Each face is subset to Latin (Spanish, Portuguese, Western European punctuation and currency) and compressed to WOFF2,
// weights 300-700 plus regular and bold italics: the weights the site themes and the inspector offer.
//
// Needs a Python with fontTools and brotli. Usage:
//   FONTTOOLS_PYTHON=/path/to/python node scripts/build-website-fonts.mjs
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { STUDIO_FONTS, STUDIO_FONT_VARIANTS } from '../packages/studio-interchange/src/studio/fonts.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'apps/desktop/public/studio-fonts')
const output = join(root, 'apps/api/public/website-fonts')
const python = process.env.FONTTOOLS_PYTHON ?? 'python'
const temp = join(root, '.artifacts', 'website-fonts-tmp')
// Variable files keep only their weight axis (width, optical size... pinned to the default): a fraction of the bytes.
const PIN = 'import sys\nfrom fontTools.ttLib import TTFont\nfrom fontTools.varLib import instancer\nf=TTFont(sys.argv[1])\naxes={a.axisTag:None for a in f["fvar"].axes if a.axisTag!="wght"} if "fvar" in f else {}\n(instancer.instantiateVariableFont(f,axes) if axes else f).save(sys.argv[2])'
// Google Fonts' "latin" range.
const UNICODES = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'
const KEEP = (v) => (v.style === 'normal' ? v.weight >= 300 && v.weight <= 700 : v.weight === 400 || v.weight === 700)
const sources = JSON.parse(readFileSync(join(source, 'sources.json'), 'utf8'))

rmSync(output, { recursive: true, force: true })
mkdirSync(output, { recursive: true })
mkdirSync(temp, { recursive: true })
const families = []
for (const font of STUDIO_FONTS) {
  if (!font.file) continue
  // One @font-face per file: a variable file covers the range of weights mapped to it.
  const faces = new Map()
  for (const [variant, file] of Object.entries(font.variants)) {
    const spec = STUDIO_FONT_VARIANTS[variant]
    if (!file || !spec || !KEEP(spec)) continue
    const face = faces.get(file) ?? { file, style: spec.style, min: spec.weight, max: spec.weight }
    face.min = Math.min(face.min, spec.weight); face.max = Math.max(face.max, spec.weight)
    faces.set(file, face)
  }
  const entries = []
  for (const face of faces.values()) {
    const name = face.file.replace(/\.ttf$/, '.woff2')
    const pinned = join(temp, face.file)
    execFileSync(python, ['-c', PIN, join(source, face.file), pinned])
    execFileSync(python, ['-m', 'fontTools.subset', pinned, `--unicodes=${UNICODES}`, '--flavor=woff2', '--layout-features=*', '--no-hinting', '--desubroutinize', `--output-file=${join(output, name)}`])
    const bytes = readFileSync(join(output, name))
    entries.push({ file: name, style: face.style, weight: face.min === face.max ? String(face.min) : `${face.min} ${face.max}`, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
  }
  const license = sources.fonts.find((entry) => entry.file === font.file)?.licenseFile
  if (license) copyFileSync(join(source, license), join(output, license))
  families.push({ family: font.family, category: font.category, license: 'OFL-1.1', licenseFile: license ?? null, faces: entries.sort((a, b) => a.file.localeCompare(b.file)) })
}
rmSync(temp, { recursive: true, force: true })
writeFileSync(join(output, 'fonts.json'), `${JSON.stringify({ source: 'apps/desktop/public/studio-fonts', upstream: sources.repository, commit: sources.commit, unicodes: UNICODES, families }, null, 1)}\n`)
const total = families.flatMap((f) => f.faces).reduce((sum, face) => sum + face.bytes, 0)
console.log(`website-fonts: ${families.length} families, ${families.flatMap((f) => f.faces).length} faces, ${(total / 1024).toFixed(0)} KiB`)
