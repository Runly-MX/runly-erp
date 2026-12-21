// One resolver from a stored website theme ({ tokens, typography }) to what Atlas renders, shared by the public
// runtime, the draft preview and the editor so all three show the same thing.
//
// Contract (atlas-web-builder 0.14): every group of `theme.tokens` becomes CSS custom properties
// `--atlas-<group>-<key>` on the theme element, and blocks read them (`var(--atlas-color-primary, fallback)`).
// Rules implemented here:
//  - Inheritance: a site theme overrides key by key, per group, on top of the Atlas defaults (a theme that only sets
//    color.primary keeps the default bg/fg instead of losing them).
//  - Older flat themes ({ primary, background, text, ... }) are mapped onto the same color keys.
//  - typography.baseFontSize scales the whole type scale (fontSize.*), relative to 16px.
//  - typography.headingWeight reaches headings through --runly-heading-weight; weights set inside a block still win.
//  - Explicit values in a page (block props) are never touched: they sit below the theme in the cascade.

const FLAT_TO_COLOR = { primary: 'primary', accent: 'accent', background: 'bg', text: 'fg', muted: 'muted', surface: 'surface', border: 'border', error: 'danger' }
const isPlain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

export function mergeTokens(base = {}, site = {}) {
  const out = { ...base }
  for (const [group, value] of Object.entries(site ?? {})) {
    out[group] = isPlain(value) && isPlain(base[group]) ? { ...base[group], ...value } : value
  }
  return out
}

// Flat legacy keys -> tokens.color (only the ones present; an explicit tokens.color wins).
export function normalizeTokens(tokens = {}) {
  if (isPlain(tokens.color)) return tokens
  const color = {}
  const rest = {}
  for (const [key, value] of Object.entries(tokens)) {
    if (FLAT_TO_COLOR[key] && typeof value === 'string') color[FLAT_TO_COLOR[key]] = value
    else rest[key] = value
  }
  return Object.keys(color).length ? { ...rest, color } : tokens
}

const px = (value) => { const n = parseFloat(value); return Number.isFinite(n) && n > 0 ? n : null }

// rem values of the scale are multiplied by base/16; non-rem values are left alone.
export function scaleFontSizes(fontSize = {}, baseFontSize) {
  const base = px(baseFontSize)
  if (!base || base === 16) return fontSize
  const ratio = base / 16
  return Object.fromEntries(Object.entries(fontSize).map(([key, value]) => {
    const match = /^(\d*\.?\d+)rem$/.exec(String(value))
    return [key, match ? `${Math.round(parseFloat(match[1]) * ratio * 1000) / 1000}rem` : value]
  }))
}

// -> { tokens, headingWeight }: `tokens` goes to defineTheme, `headingWeight` to the page frame.
export function resolveSiteTheme({ baseTokens, siteTheme }) {
  const merged = mergeTokens(baseTokens, normalizeTokens(siteTheme?.tokens ?? {}))
  const typography = siteTheme?.typography ?? {}
  const tokens = typography.baseFontSize ? { ...merged, fontSize: scaleFontSizes(merged.fontSize, typography.baseFontSize) } : merged
  const weight = String(typography.headingWeight ?? '').trim()
  return { tokens, headingWeight: /^[1-9]00$/.test(weight) ? weight : null }
}

// Colors for the sample card / editor from any theme shape (builder or flat).
export function paletteOf(tokens = {}, fallback = {}) {
  const c = isPlain(tokens.color) ? tokens.color : normalizeTokens(tokens).color ?? {}
  return { ...fallback, ...Object.fromEntries(Object.entries(c).filter(([, v]) => typeof v === 'string' && v)) }
}
