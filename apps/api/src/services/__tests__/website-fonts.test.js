import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { WEBSITE_FONTS_DIR, websiteFontFamilies, websiteFontHead } from '../website-fonts.js'

const theme = { tokens: { font: { heading: "'Cormorant Garamond', Georgia, serif", sans: "'DM Sans', system-ui, sans-serif" } } }

test('theme and element fonts resolve to the shipped WOFF2 faces; heading/body are preloaded', () => {
  const page = { blocks: { a: { props: { fontFamily: "'Playfair Display', serif", text: 'Inter y Lato en el texto no cuentan' } } } }
  const { used, preload } = websiteFontFamilies(theme, [page])
  assert.deepEqual(used.map((f) => f.family), ['Cormorant Garamond', 'DM Sans', 'Playfair Display'])
  assert.deepEqual(preload.map((f) => f.family), ['Cormorant Garamond', 'DM Sans'])
  for (const face of used.flatMap((f) => f.faces)) assert.ok(existsSync(WEBSITE_FONTS_DIR + face.file), face.file)
  const head = websiteFontHead(theme, [page])
  assert.match(head, /@font-face\{font-family:'Cormorant Garamond';font-style:normal;font-weight:300 700;font-display:swap;src:url\(\/public\/website\/fonts\/cormorantgaramond\.woff2\)/)
  assert.equal((head.match(/rel="preload"/g) ?? []).length, 2)
})

test('system stacks and unknown families add nothing', () => {
  assert.equal(websiteFontHead({ tokens: { font: { heading: 'system-ui, sans-serif', sans: "'Comic Neue', sans-serif" } } }), '')
})
