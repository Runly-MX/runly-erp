// Site purpose belongs to the draft. A ZIP is a publication source, never a site type.
export const SITE_TYPES = [
  { value: 'website', label: 'Sitio informativo' },
  { value: 'ecommerce', label: 'Sitio con Catálogo' },
  { value: 'blog', label: 'Blog' },
  { value: 'landing', label: 'Landing page' },
]

export function draftType(site) {
  return site?.draftIdentity?.siteType ?? site?.siteType ?? 'website'
}

export function sectionForMode(id, type) {
  return !['catalog', 'payments', 'orders'].includes(id) || type === 'ecommerce'
}

// Existing drafts remain intact after a type change. The chooser only offers
// sections whose blocks the current registry can render.
export function supportsFragment(fragment, registry) {
  return Object.values(fragment?.blocks ?? {}).every(block => registry.has(block.type))
}

// A reference to a global composition (ComponentRefBlock) is expanded on publish: what must render is the definition.
export function supportsTemplate(template, registry) {
  const withRefs = new Set([...registry, 'ComponentRefBlock'])
  return template.pages.every(entry => supportsFragment(entry.page, withRefs))
    && Object.values(template.components ?? {}).every(component => supportsFragment(component.page, registry))
}
