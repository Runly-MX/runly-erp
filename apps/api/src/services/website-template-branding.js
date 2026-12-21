// Puts the person's brand into a template document: the navbar gets the name and (when given) the logo,
// the footer the name. Logo is a `file:<id>` reference, the form the release pipeline pins and publishes.
export const LOGO_HEIGHTS = ['24', '32', '40', '48', '64']
const nearestHeight = (value) => LOGO_HEIGHTS.reduce((best, h) => (Math.abs(h - value) < Math.abs(best - value) ? h : best), LOGO_HEIGHTS[2])

// A template writes {{brand}} wherever its own name would otherwise be hard-coded (copyright, story, SEO title).
export const BRAND_TOKEN = '{{brand}}'
const BRAND_TYPES = ['NavbarBlock', 'StoreNavbarBlock', 'FooterBlock', 'SiteFooterBlock', 'MercadoHeaderBlock', 'MercadoFooterBlock', 'LogoElementBlock']

export function applyTemplateBranding(document, { name, logoFileId, logoHeight } = {}) {
  // Without a name the template keeps its own placeholder brand (the navbar's), so the page never shows the raw token.
  const navbar = Object.values(document?.blocks ?? {}).find((b) => b.type === 'NavbarBlock' && b.props?.brand)
  const label = name || (navbar ? String(navbar.props.brand).replace(/^(\S)(\S*)$/, (m, a, b) => (m === m.toUpperCase() ? a + b.toLowerCase() : m)) : '')
  for (const block of Object.values(document?.blocks ?? {})) {
    if (typeof block.props?.text === 'string' && block.props.text.includes(BRAND_TOKEN)) block.props.text = block.props.text.replaceAll(BRAND_TOKEN, label)
    if (!BRAND_TYPES.includes(block.type)) continue
    const previous = block.props.brand
    if (name) {
      block.props.brand = name
      // Templates repeat the placeholder brand in the copyright line.
      if (previous && typeof block.props.copyright === 'string') block.props.copyright = block.props.copyright.replaceAll(previous, name)
    }
    if (block.type === 'NavbarBlock' && logoFileId) {
      block.props.logoSrc = `file:${logoFileId}`
      block.props.logoHeight = nearestHeight(Number(logoHeight) || 40)
    }
    if (block.type === 'MercadoHeaderBlock' && logoFileId) block.props.logoSrc = `file:${logoFileId}`
  }
  for (const key of ['title', 'description']) if (typeof document?.seo?.[key] === 'string') document.seo[key] = document.seo[key].replaceAll(BRAND_TOKEN, label)
  return document
}
