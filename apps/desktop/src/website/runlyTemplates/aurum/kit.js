// Aurum design kit: the page document builder and the visual system shared by every section.
// Everything is made of ordinary Atlas elements (BoxBlock + Text/Button/Link/Image/Icon/Shape/Divider) and the
// official dynamic blocks; there is no Aurum-specific block or CSS. Pure JS: the API imports it too.

// Images ship with the template (apps/desktop/public/website-templates/aurum). The admin preview loads them from the
// web origin; applying the template copies each one into the company's Files and stores `file:<id>` instead.
export const ASSET_ROOT = '/website-templates/aurum/'
export const img = (name) => `${ASSET_ROOT}${name}.webp`

// Base colors follow the site theme (var(--atlas-color-<key>, fallback)): a global color change reaches every section,
// while a color picked in the inspector stays as the user set it. Tonal variants (deep sand, stone, light champagne and
// the dark-band greys) are explicit hex. Catalogs before Atlas 0.15.0 keep the fallback (website-template-conform.js).
const ref = (key, hex) => `var(--atlas-color-${key}, ${hex})`
export const C = {
  ivory: ref('bg', '#F6F1E8'), sand: ref('surface', '#ECE3D5'), sandDeep: '#DCCDB6', stone: '#C9B79A',
  black: ref('fg', '#1C1814'), ink: ref('fg', '#2A241F'), muted: ref('muted', '#6E645A'), mutedOnDark: '#B9AD9C', line: ref('border', '#D9CCB8'), lineDark: '#3A322B',
  champagne: ref('accent', '#B8956A'), champagneLight: '#D9C3A0',
}
// Display family follows the theme's heading font, so a global font change reaches every title and serif accent.
export const SERIF = 'var(--atlas-font-heading, var(--atlas-font-serif))'

/** One page document: `create(api)` returns the root ids, in order. */
export function page(templateId, id, title, path, description, create) {
  const blocks = {}
  let n = 0
  const node = (type, props = {}, children) => {
    const key = `au-${id}-${++n}`
    blocks[key] = { id: key, type, props, children: children ? (Array.isArray(children) ? { children: children.flat().filter(Boolean) } : children) : {} }
    return key
  }
  const named = (name, key) => { blocks[key].name = name; return key } // readable in Capas
  const box = (props, ...children) => node('BoxBlock', { widthMode: 'fill', layout: 'column', mobileLayout: 'column', gap: 16, ...props }, children)
  const text = (value, props = {}) => node('TextElementBlock', { text: value, tag: 'p', widthMode: 'fill', ...props })
  const button = (label, href, props = {}) => node('ButtonElementBlock', { label, href, ...props })
  const link = (label, href, props = {}) => node('LinkElementBlock', { label, href, ...props })
  const image = (src, alt, props = {}) => node('ImageElementBlock', { src, alt, widthMode: 'fill', fit: 'cover', ...props })
  const icon = (name, props = {}) => node('IconElementBlock', { icon: name, decorative: true, ...props })
  const shape = (props = {}) => node('ShapeElementBlock', { decorative: true, ...props })
  const divider = (props = {}) => node('DividerElementBlock', props)
  const slots = (type, props, map) => node(type, props, Object.fromEntries(Object.entries(map).map(([slot, list]) => [slot, list.flat().filter(Boolean)])))
  const api = { node, named, box, text, button, link, image, icon, shape, divider, slots }
  const roots = create(api).flat().filter(Boolean)
  return {
    schemaVersion: 1,
    id: `page_${templateId}_${id}`,
    slug: path,
    title,
    visibility: 'public',
    regions: { main: { id: `region_${templateId}_${id}`, children: roots } },
    blocks,
    seo: { title: `${title} · {{brand}}`, description, canonical: null, ogImageAssetId: null },
  }
}

// ---- Rhythm and motion -------------------------------------------------------------------------------------------
export const pad = (y, x = 48, { tablet = Math.round(y * 0.75), mobile = Math.round(y * 0.45), tabletX = 32, mobileX = 20 } = {}) => ({
  paddingTop: y, paddingBottom: y, paddingLeft: x, paddingRight: x,
  tabletPaddingTop: tablet, tabletPaddingBottom: tablet, tabletPaddingLeft: tabletX, tabletPaddingRight: tabletX,
  mobilePaddingTop: mobile, mobilePaddingBottom: mobile, mobilePaddingLeft: mobileX, mobilePaddingRight: mobileX,
})
/** Full-bleed band with the content held to the 2xl container. */
export const band = (props = {}) => ({ fullBleed: true, containerPreset: '2xl', gap: 40, ...pad(120), ...props })
export const reveal = (delay = 0, preset = 'slide-fade-up') => ({ _animation: { preset, duration: 900, delay, easing: 'ease-out', distance: 28, once: true }, _scrollReveal: true })
export const softHover = { _hover: { scale: '', shadow: '', brightness: 100, duration: 500, easing: 'ease-out', lift: 0, focus: true } }
export const zoomHover = { _hover: { scale: '1.04', shadow: '', brightness: 100, duration: 900, easing: 'ease-out', focus: true } }

// ---- Type ------------------------------------------------------------------------------------------------------------
export const eyebrow = (a, value, props = {}) => a.text(value, { fontSize: 12, fontWeight: '500', letterSpacing: 3.2, textTransform: 'uppercase', textColor: C.champagne, ...props })
export const display = (a, value, props = {}) => a.text(value, { tag: 'h1', fontFamily: SERIF, fontWeight: '400', fontSize: 96, tabletFontSize: 68, mobileFontSize: 46, lineHeight: 0.98, letterSpacing: -1.5, mobileLetterSpacing: -0.5, ...props })
export const h2 = (a, value, props = {}) => a.text(value, { tag: 'h2', fontFamily: SERIF, fontWeight: '400', fontSize: 60, tabletFontSize: 48, mobileFontSize: 36, lineHeight: 1.04, letterSpacing: -0.8, ...props })
export const h3 = (a, value, props = {}) => a.text(value, { tag: 'h3', fontFamily: SERIF, fontWeight: '500', fontSize: 30, mobileFontSize: 26, lineHeight: 1.12, ...props })
export const body = (a, value, props = {}) => a.text(value, { fontSize: 17, mobileFontSize: 16, lineHeight: 1.7, textColor: C.muted, ...props })
export const small = (a, value, props = {}) => a.text(value, { fontSize: 13, lineHeight: 1.6, textColor: C.muted, ...props })

// ---- Actions ---------------------------------------------------------------------------------------------------------
// Solid buttons keep the theme colors (Tema > primario), so a palette change reaches every call to action.
const btnBase = { fontSize: 12, fontWeight: '600', letterSpacing: 2.4, textTransform: 'uppercase', cornerRadius: 0, paddingTop: 18, paddingBottom: 18, paddingLeft: 34, paddingRight: 34, mobilePaddingLeft: 26, mobilePaddingRight: 26, widthMode: 'auto', _pressed: { scale: 0.98, brightness: 100 } }
export const primary = (a, label, href, props = {}) => a.button(label, href, { ...btnBase, buttonVariant: 'solid', _hover: { scale: '', shadow: '', brightness: 100, duration: 300, easing: 'ease', backgroundColor: '#B8956A', textColor: '#1C1814', focus: true }, ...props })
export const ghost = (a, label, href, props = {}) => a.button(label, href, { ...btnBase, buttonVariant: 'outline', borderWidth: 1, borderColor: C.ink, textColor: C.ink, _hover: { scale: '', shadow: '', brightness: 100, duration: 300, easing: 'ease', backgroundColor: '#1C1814', textColor: '#F6F1E8', focus: true }, ...props })
export const ghostLight = (a, label, href, props = {}) => ghost(a, label, href, { borderColor: C.ivory, textColor: C.ivory, _hover: { scale: '', shadow: '', brightness: 100, duration: 300, easing: 'ease', backgroundColor: '#F6F1E8', textColor: '#1C1814', focus: true }, ...props })
export const textLink = (a, label, href, props = {}) => a.link(label, href, { fontSize: 12, fontWeight: '600', letterSpacing: 2.4, textTransform: 'uppercase', textDecoration: 'underline', textColor: C.ink, widthMode: 'auto', ...props })
