import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeTokens, normalizeTokens, paletteOf, resolveSiteTheme, scaleFontSizes } from '../siteTheme.js'

const base = { color: { primary: '#0F62FE', bg: '#FFFFFF', fg: '#0B0B0F', muted: '#6B7280' }, font: { sans: 'Inter' }, fontSize: { md: '1rem', '3xl': '3rem' }, radius: { md: '8px' } }

test('a theme that sets only some keys inherits the rest per group', () => {
  const merged = mergeTokens(base, { color: { primary: '#ff0000' } })
  assert.equal(merged.color.primary, '#ff0000')
  assert.equal(merged.color.bg, '#FFFFFF')
  assert.equal(merged.radius.md, '8px')
})

test('older flat themes reach the same color keys; an explicit tokens.color wins', () => {
  assert.deepEqual(normalizeTokens({ primary: '#111111', background: '#fafafa', text: '#222222', error: '#f00' }).color, { primary: '#111111', bg: '#fafafa', fg: '#222222', danger: '#f00' })
  const explicit = { color: { primary: '#abc' }, primary: '#000' }
  assert.equal(normalizeTokens(explicit), explicit)
  const { tokens } = resolveSiteTheme({ baseTokens: base, siteTheme: { tokens: { primary: '#123456' } } })
  assert.equal(tokens.color.primary, '#123456')
  assert.equal(tokens.color.fg, '#0B0B0F')
})

test('base font size scales the rem scale only; 16px and invalid values change nothing', () => {
  assert.equal(scaleFontSizes(base.fontSize, '18px')['3xl'], '3.375rem')
  assert.equal(scaleFontSizes({ x: '12px' }, '18px').x, '12px')
  assert.equal(scaleFontSizes(base.fontSize, '16px'), base.fontSize)
  assert.equal(scaleFontSizes(base.fontSize, 'abc'), base.fontSize)
})

test('heading weight is only accepted as a CSS weight; resetting typography leaves the base scale', () => {
  assert.equal(resolveSiteTheme({ baseTokens: base, siteTheme: { tokens: {}, typography: { headingWeight: '800' } } }).headingWeight, '800')
  assert.equal(resolveSiteTheme({ baseTokens: base, siteTheme: { tokens: {}, typography: { headingWeight: 'bold; x' } } }).headingWeight, null)
  const reset = resolveSiteTheme({ baseTokens: base, siteTheme: { tokens: {}, typography: {} } })
  assert.equal(reset.tokens.fontSize.md, '1rem')
  assert.equal(reset.headingWeight, null)
})

test('paletteOf reads builder and flat themes the same way', () => {
  assert.equal(paletteOf({ color: { bg: '#fff' } }).bg, '#fff')
  assert.equal(paletteOf({ background: '#eee' }).bg, '#eee')
})
