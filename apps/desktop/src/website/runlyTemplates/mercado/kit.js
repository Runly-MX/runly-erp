// Mercado Next design kit: tokens, type scale, actions and rhythm shared by every section. Ordinary Atlas elements only
// (BoxBlock + Text/Button/Link/Image/Icon) and the official dynamic blocks: no Mercado-specific block or CSS.
import { createPageBuilder } from '../atlasNextPage.js'

// Images ship with the template (apps/desktop/public/website-templates/mercado); applying it copies each into Files.
export const ASSET_ROOT = '/website-templates/mercado/'
export const img = (name) => `${ASSET_ROOT}${name}.webp`
export const page = createPageBuilder('mn')

// Base colors follow the site theme (var(--atlas-color-<key>, fallback)): a global palette change reaches every section,
// a color picked in the inspector stays as set. Tints without a theme key (sage, butter, coral wash, deep green) are hex.
const ref = (key, hex) => `var(--atlas-color-${key}, ${hex})`
export const C = {
  bg: ref('bg', '#F6F5F0'), surface: ref('surface', '#ECEBE3'), card: '#FFFFFF', fg: ref('fg', '#15241C'), muted: ref('muted', '#56635B'),
  line: ref('border', '#D9DDD3'), green: ref('primary', '#14432F'), coral: ref('accent', '#C93F22'),
  deep: '#0E2F21', sage: '#DDE6D5', butter: '#F3E3B5', coralWash: '#F7E1D9', onDark: '#F6F5F0', onDarkMuted: '#B7C4BB', lineDark: '#2A4A3B',
}
export const HEAD = 'var(--atlas-font-heading)' // the runtime falls back to the sans family when the theme has no heading font
export const R = { sm: 6, md: 12, lg: 20 }

// ---- Rhythm and motion: short and once; the runtime honors prefers-reduced-motion. -----------------------------------
export const pad = (y, x = 40, { tablet = Math.round(y * 0.75), mobile = Math.round(y * 0.4), tabletX = 28, mobileX = 16 } = {}) => ({
  paddingTop: y, paddingBottom: y, paddingLeft: x, paddingRight: x,
  tabletPaddingTop: tablet, tabletPaddingBottom: tablet, tabletPaddingLeft: tabletX, tabletPaddingRight: tabletX,
  mobilePaddingTop: mobile, mobilePaddingBottom: mobile, mobilePaddingLeft: mobileX, mobilePaddingRight: mobileX,
})
/** Full-bleed band, content held to the 2xl container. */
// Tablet and phone spacing follows the section's own desktop spacing (60 % and 45 %), so a tight section stays tight
// on small screens instead of falling back to the default band rhythm.
export const band = (props = {}) => {
  const top = props.paddingTop ?? 72, bottom = props.paddingBottom ?? 72
  return { fullBleed: true, containerPreset: '2xl', gap: 32, tabletGap: 24, mobileGap: 20, ...pad(72), tabletPaddingTop: Math.round(top * 0.6), tabletPaddingBottom: Math.round(bottom * 0.6), mobilePaddingTop: Math.round(top * 0.45), mobilePaddingBottom: Math.round(bottom * 0.45), ...props }
}
export const reveal = (delay = 0, preset = 'slide-fade-up') => ({ _animation: { preset, duration: 600, delay, easing: 'ease-out', distance: 16, once: true }, _scrollReveal: true })
export const lift = { _hover: { scale: '', shadow: 'md', brightness: 100, duration: 250, easing: 'ease-out', lift: 3, focus: true } }
export const zoom = { _hover: { scale: '1.04', shadow: '', brightness: 100, duration: 500, easing: 'ease-out', focus: true } }

// ---- Type ------------------------------------------------------------------------------------------------------------
export const kicker = (a, value, props = {}) => a.text(value, { fontSize: 12, fontWeight: '600', letterSpacing: 1.6, textTransform: 'uppercase', textColor: C.coral, ...props })
export const display = (a, value, props = {}) => a.text(value, { tag: 'h1', fontFamily: HEAD, fontWeight: '700', fontSize: 60, tabletFontSize: 46, mobileFontSize: 32, lineHeight: 1.04, letterSpacing: -1.4, mobileLetterSpacing: -0.6, ...props })
export const h2 = (a, value, props = {}) => a.text(value, { tag: 'h2', fontFamily: HEAD, fontWeight: '700', fontSize: 36, tabletFontSize: 30, mobileFontSize: 23, lineHeight: 1.12, letterSpacing: -0.6, mobileLetterSpacing: -0.2, ...props })
export const h3 = (a, value, props = {}) => a.text(value, { tag: 'h3', fontFamily: HEAD, fontWeight: '600', fontSize: 20, mobileFontSize: 17, lineHeight: 1.25, ...props })
export const body = (a, value, props = {}) => a.text(value, { fontSize: 16, mobileFontSize: 15, lineHeight: 1.6, textColor: C.muted, ...props })
export const small = (a, value, props = {}) => a.text(value, { fontSize: 13, lineHeight: 1.5, textColor: C.muted, ...props })

// ---- Actions: 44 px tall, rounded to the theme's medium radius. --------------------------------------------------------
const btn = { fontSize: 15, fontWeight: '600', cornerRadius: R.md, paddingTop: 13, paddingBottom: 13, paddingLeft: 24, paddingRight: 24, minHeight: 44, widthMode: 'auto', _pressed: { scale: 0.97, brightness: 100 } }
export const primary = (a, label, href, props = {}) => a.button(label, href, { ...btn, buttonVariant: 'solid', _hover: { scale: '', shadow: '', brightness: 112, duration: 200, easing: 'ease', focus: true }, ...props })
export const accentBtn = (a, label, href, props = {}) => primary(a, label, href, { backgroundColor: C.coral, textColor: '#FFFFFF', ...props })
export const outline = (a, label, href, props = {}) => a.button(label, href, { ...btn, buttonVariant: 'outline', borderWidth: 1, borderColor: C.fg, textColor: C.fg, _hover: { scale: '', shadow: '', brightness: 100, duration: 200, easing: 'ease', backgroundColor: '#15241C', textColor: '#F6F5F0', focus: true }, ...props })
export const light = (a, label, href, props = {}) => a.button(label, href, { ...btn, buttonVariant: 'solid', backgroundColor: '#FFFFFF', textColor: '#14432F', _hover: { scale: '', shadow: '', brightness: 96, duration: 200, easing: 'ease', focus: true }, ...props })
export const arrowLink = (a, label, href, props = {}) => a.link(`${label} →`, href, { fontSize: 14, fontWeight: '600', lineHeight: 2, textColor: C.green, textDecoration: 'none', widthMode: 'auto', whiteSpace: 'nowrap', _hover: { scale: '', shadow: '', brightness: 100, duration: 150, easing: 'ease', textColor: '#C93F22', focus: true }, ...props })
/** Transparent link stretched over a tile: the whole image is the target (an element takes one link). */
export const cover = (a, label, href, ratio, props = {}) => a.link(label, href, { position: 'absolute', anchorX: 'left', anchorY: 'top', offsetX: 0, offsetY: 0, widthMode: 'fill', heightMode: 'auto', aspectRatio: ratio, textColor: '#00000000', fontSize: 8, layer: 2, ...props })

/** Image wrapped with a cover link at the same ratio: the picture opens `href`. */
export const linkedImage = (a, src, alt, ratio, href, label, { box = {}, image = {} } = {}) => a.box({ gap: 0, position: 'relative', overflow: 'hidden', ...box },
  a.image(src, alt, { aspectRatio: ratio, ...image }), cover(a, label, href, ratio, image.mobileAspectRatio ? { mobileAspectRatio: image.mobileAspectRatio } : {}))

/** Section heading row: title on the left, a "see all" link on the right (wraps under on phones). */
export const headRow = (a, title, link, { kick, text } = {}) => a.box({ layout: 'row', mobileLayout: 'row', wrap: 'wrap', align: 'end', justify: 'space-between', gap: 12, ...reveal() },
  a.box({ gap: 8, widthMode: 'auto' }, kick && kicker(a, kick), h2(a, title), text && body(a, text, { maxWidth: 560 })),
  link && arrowLink(a, link[0], link[1]))
