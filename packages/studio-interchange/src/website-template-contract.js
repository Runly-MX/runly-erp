// Atlas Next template contract: one description for every Website template, whatever its source. It is not a file
// format: built-in templates (JS in the ERP) and Developer Hub packages (runly.website-template ZIP, website-template.js)
// keep their own shape, and these adapters describe both with the Hub manifest's field names (siteKind, builder.min,
// pages[].path, forms, assets). The installer checks a description before it writes anything (checkTemplateCompatibility).
import { describeRequirements } from './website-requirements.js'
import { atlasPageToSections } from './website-document.js'

export const TEMPLATE_CONTRACT_VERSION = 1
// The Hub manifest's siteKind values; a site's siteType is one of them.
export const TEMPLATE_SITE_MODES = Object.freeze(['website', 'landing', 'blog', 'ecommerce', 'bookings', 'restaurant'])
const SEMVER = /^\d+\.\d+\.\d+$/
const FORM_PLACEHOLDER = /^__runly_(?:contact|newsletter)_form__$/

// Data sources and dependencies read from the native Atlas documents (pages and saved designs).
const SOURCES = { ProductCollectionBlock: 'product', ProductDetailTemplateBlock: 'product', PostCollectionBlock: 'post', PostDetailTemplateBlock: 'post', ServicesCollectionBlock: 'service' }
const DEPENDS = [
  [/^(Product|Cart|Checkout|Order)/, 'catalog'], [/^Post(Collection|Detail|Body)/, 'blog'], [/^(ServicesCollection|Booking|CustomerBookings)/, 'bookings'],
  [/^(ContactForm|Newsletter)/, 'forms'], [/^(Menu|Restaurant)/, 'restaurant'],
]
function scanDocuments(documents) {
  const bindings = new Set(), dependencies = new Set(), forms = new Set(), fonts = new Set()
  const visit = (value, key = '') => {
    if (typeof value === 'string') { if (FORM_PLACEHOLDER.test(value)) forms.add(value); if (/font/i.test(key) && !value.startsWith('var(')) fonts.add(value) }
    else if (Array.isArray(value)) value.forEach((item) => visit(item, key))
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) visit(v, k)
  }
  for (const document of documents) for (const block of Object.values(document?.blocks ?? {})) {
    if (SOURCES[block.type]) bindings.add(SOURCES[block.type])
    if (block.props?._bind) bindings.add(block.props._bind.source ?? 'scope')
    for (const [pattern, dependency] of DEPENDS) if (pattern.test(block.type)) dependencies.add(dependency)
    visit(block.props)
  }
  return { bindings: [...bindings].sort(), dependencies: [...dependencies].sort(), forms: [...forms].sort(), fonts: [...fonts].sort() }
}
const themeFonts = (tokens) => [tokens?.font?.heading, tokens?.font?.sans ?? tokens?.font?.body].filter((value) => typeof value === 'string')
const navigationOf = (pages) => pages.filter((page) => !page.path.includes(':')).map((page) => ({ label: page.title, path: page.path }))

/**
 * Built-in template (runlyTemplates). A template declares `version`, `siteModes` and `builder.min`; the originals that
 * predate the contract describe as historical (version null, every mode, no minimum) and install as they always did.
 */
export function describeBuiltInTemplate(template) {
  const pages = (template.pages ?? []).map((page) => ({ id: page.id, title: page.label, path: page.routePath, isHome: page.routePath === '/', required: Boolean(page.required) }))
  const globals = Object.entries(template.components ?? {})
  const documents = [...(template.pages ?? []).map((page) => page.page), ...(template.compositions ?? []).map((c) => c.fragment), ...globals.map(([, c]) => c.page)]
  const scanned = scanDocuments(documents)
  return {
    contract: TEMPLATE_CONTRACT_VERSION, origin: 'builtin', id: template.id, version: template.version ?? null,
    title: template.label, summary: template.description ?? '', category: template.category ?? null,
    siteModes: template.siteModes ?? [...TEMPLATE_SITE_MODES], builder: { min: template.builder?.min ?? null },
    previews: [template.cover, ...(template.previews ?? [])].filter(Boolean),
    theme: template.themeTokens ? { tokens: template.themeTokens, fonts: themeFonts(template.themeTokens) } : null,
    pages, navigation: template.navigation ?? navigationOf(pages),
    compositions: (template.compositions ?? []).map((c) => ({ name: c.name, kind: c.kind })),
    // Global (synced) compositions: header, footer, announcement bar... installed once per site, referenced by pages.
    components: globals.map(([id, c]) => ({ id, name: c.name })),
    assets: { root: template.assetRoot ?? null, policy: template.assetRoot ? 'packaged' : null },
    fonts: [...new Set([...themeFonts(template.themeTokens), ...scanned.fonts])],
    bindings: scanned.bindings, dependencies: scanned.dependencies, forms: scanned.forms,
    install: { theme: Boolean(template.themeTokens), compositions: (template.compositions ?? []).length, components: globals.length, forms: scanned.forms.length },
  }
}

/**
 * A built-in template's global compositions ({ [id]: { name, page } }, one-root Atlas documents) as site component
 * definitions ({ name, section }). The installer passes documents already through assets, conform and branding;
 * previews pass the template's own.
 */
export function templateComponentDefinitions(components = {}) {
  return Object.fromEntries(Object.entries(components).map(([id, { name, page }]) => {
    const { sections } = atlasPageToSections({ ...page, seo: {} }) // a component has no SEO of its own
    if (sections.length !== 1) throw new TypeError('COMPONENT_ROOT')
    return [id, { name, section: sections[0] }]
  }))
}

/** Developer Hub package, from prepareWebsiteTemplate's result (manifest + report + content). */
export function describeWebsitePackage({ manifest, report = {}, content = {} }, { id = null, version = null } = {}) {
  const pages = manifest.pages.map((page) => ({ id: page.file.replace(/^pages\/|\.json$/g, ''), title: page.title, path: page.path, isHome: page.isHome, required: page.isHome }))
  const requirements = report.requirements ?? describeRequirements({ manifest })
  return {
    contract: TEMPLATE_CONTRACT_VERSION, origin: 'package', id, version,
    title: manifest.title, summary: manifest.summary ?? '', category: null,
    siteModes: [manifest.siteKind], builder: { min: manifest.builder.min },
    previews: [], theme: content.theme ? { tokens: content.theme, fonts: [content.theme.fonts?.heading, content.theme.fonts?.body].filter(Boolean) } : null,
    pages, navigation: navigationOf(pages),
    compositions: [],
    // Hub packages expand their synced components into each page on install (website-import-service).
    components: (report.components ?? []).map((c) => ({ id: c.id, name: c.name })),
    assets: { root: null, policy: manifest.assetPolicy ?? null, count: manifest.assets.length },
    fonts: [content.theme?.fonts?.heading, content.theme?.fonts?.body].filter(Boolean),
    bindings: [], dependencies: requirements.features.map((f) => f.id), forms: [...manifest.forms].sort(),
    install: { theme: Boolean(content.theme), compositions: 0, components: 0, forms: manifest.forms.length },
  }
}

const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false }

/**
 * Issues that stop an install, in Spanish for the person installing. `atlasVersion` is the editor/runtime version the
 * host has adopted (or its candidate); `siteType` the target site's mode.
 */
export function checkTemplateCompatibility(descriptor, { atlasVersion = null, siteType = null } = {}) {
  const issues = []
  if (descriptor.version !== null && !SEMVER.test(String(descriptor.version))) issues.push({ code: 'template_version_invalid', message: 'La versión de la plantilla no es válida.' })
  const min = descriptor.builder?.min
  if (min && (!SEMVER.test(min) || (atlasVersion && newer(min, atlasVersion)))) issues.push({ code: 'builder_unsupported', message: `La plantilla requiere Atlas ${min} o posterior; este sitio usa ${atlasVersion}.` })
  if (siteType && !descriptor.siteModes.includes(siteType)) issues.push({ code: 'site_mode_unsupported', message: `La plantilla es para sitios de tipo ${descriptor.siteModes.join(', ')}.` })
  const paths = descriptor.pages.map((page) => page.path)
  if (!paths.length || new Set(paths).size !== paths.length) issues.push({ code: 'pages_invalid', message: 'La plantilla repite rutas o no tiene páginas.' })
  return issues
}
