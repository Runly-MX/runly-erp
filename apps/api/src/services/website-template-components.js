// Global (synced) compositions a template installs: header, footer, announcement bar... One definition per site in
// WebsiteSite.draftIdentity.components (spec 2026-11-23-website-synced-components-design.md); pages reference it with
// ComponentRefBlock and the release expands it, so a published version keeps the content it was published with.
export { templateComponentDefinitions } from '@runly/studio-interchange/website-template-contract'
import { COMPONENT_LIMITS, COMPONENT_REF_TYPE, validateComponentDefinitions } from '@runly/studio-interchange/website-components'

// Stable text of a JSON value: Postgres jsonb reorders object keys, so a plain stringify would see a reinstall as a change.
const canonical = (value) => Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
  : value && typeof value === 'object' ? `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`
    : JSON.stringify(value)
const same = (a, b) => canonical(a) === canonical(b)

export const componentRefsIn = (document) => [...new Set(Object.values(document?.blocks ?? {}).filter((b) => b.type === COMPONENT_REF_TYPE).map((b) => b.props?.componentId))]

/**
 * Adds a template's definitions to the site's without changing any existing one: an identical definition is reused
 * (reinstalls are idempotent), a different one under a taken id installs as `<id>-2`, `<id>-3`... `renamed` maps the
 * template id to the id its pages must reference. Returns `errors` (stable codes) instead of throwing.
 */
export function mergeComponentDefinitions(existing = {}, incoming = {}) {
  const components = { ...existing }, renamed = {}, added = []
  for (const [id, definition] of Object.entries(incoming)) {
    if (!Object.hasOwn(components, id)) { components[id] = definition; added.push(id); continue }
    if (same(components[id], definition)) continue
    const copies = Object.keys(components).filter((key) => new RegExp(`^${id.slice(0, 36)}-\\d+$`).test(key))
    const reuse = copies.find((key) => same(components[key], definition))
    if (reuse) { renamed[id] = reuse; continue }
    let n = 2
    while (Object.hasOwn(components, `${id.slice(0, 36)}-${n}`)) n += 1
    renamed[id] = `${id.slice(0, 36)}-${n}`
    components[renamed[id]] = definition; added.push(renamed[id])
  }
  const errors = Object.keys(components).length > COMPONENT_LIMITS.components ? [{ code: 'component_limit' }] : validateComponentDefinitions(components)
  return { components, renamed, added, errors }
}

/** Points the page's references at the ids the merge chose; returns the ids it references that the site lacks. */
export function retargetComponentRefs(document, renamed, components) {
  for (const block of Object.values(document?.blocks ?? {})) {
    if (block.type === COMPONENT_REF_TYPE && Object.hasOwn(renamed, block.props?.componentId)) block.props = { ...block.props, componentId: renamed[block.props.componentId] }
  }
  return componentRefsIn(document).filter((id) => !Object.hasOwn(components, id))
}
