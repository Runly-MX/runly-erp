// Web fonts of published sites: Latin WOFF2 subsets of the OFL families the editor offers, served from the site's own
// origin (no third-party request, CSP default-src 'self'). Built by scripts/build-website-fonts.mjs into
// apps/api/public/website-fonts; fonts.json lists every face with its weight range and hash.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const WEBSITE_FONTS_DIR = fileURLToPath(new URL('../../public/website-fonts/', import.meta.url))
export const WEBSITE_FONTS_PATH = '/public/website/fonts/'
export const WEBSITE_FONT_FILE = /^[a-z0-9-]{1,60}\.woff2$/

let manifest
const families = () => {
  manifest ??= (() => { try { return JSON.parse(readFileSync(`${WEBSITE_FONTS_DIR}fonts.json`, 'utf8')).families } catch { return [] } })()
  return manifest
}

// Font stacks live under keys such as font.heading, fontFamily or headingFont, in the theme and in element props.
function fontStrings(value, key = '', out = []) {
  if (typeof value === 'string') { if (/font/i.test(key)) out.push(value) } else if (Array.isArray(value)) for (const item of value) fontStrings(item, key, out)
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) fontStrings(v, /font/i.test(k) ? k : (/font/i.test(key) ? key : k), out)
  return out
}
const named = (stack, family) => new RegExp(`(^|[,'"\\s])${family.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(['"]|\\s*,|\\s*$)`).test(stack)

/** The families a theme and its pages ask for, theme heading and body first (they are preloaded). */
export function websiteFontFamilies(theme, pages = []) {
  const tokens = theme?.tokens?.font ?? theme?.font ?? {}
  const primary = [tokens.heading, tokens.sans ?? tokens.body].filter((stack) => typeof stack === 'string')
  const stacks = [...primary, ...fontStrings(theme), ...fontStrings(pages)]
  const used = []
  for (const stack of stacks) for (const family of families()) if (!used.includes(family) && named(stack, family.family)) used.push(family)
  return { used, preload: used.filter((family) => primary.some((stack) => named(stack, family.family))).slice(0, 2) }
}

/** <style> with @font-face for the used families and <link rel=preload> for the theme's heading/body regular face. */
export function websiteFontHead(theme, pages = []) {
  const { used, preload } = websiteFontFamilies(theme, pages)
  if (!used.length) return ''
  const faces = used.flatMap((family) => family.faces.map((face) => `@font-face{font-family:'${family.family}';font-style:${face.style};font-weight:${face.weight};font-display:swap;src:url(${WEBSITE_FONTS_PATH}${face.file}) format('woff2')}`))
  const links = preload.map((family) => family.faces.find((face) => face.style === 'normal')).filter(Boolean)
    .map((face) => `<link rel="preload" href="${WEBSITE_FONTS_PATH}${face.file}" as="font" type="font/woff2" crossorigin>`)
  return `${links.join('')}<style data-runly-fonts>${faces.join('')}</style>`
}
