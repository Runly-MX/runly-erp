// Central resolution of what a site offers. Pure: the UI only reads it; every command is still authorised by the server.
// Four independent axes describe a site and must not be mixed:
//   type              what the draft is for (website | ecommerce | blog | landing)     -> draft.siteType
//   draft source      always Atlas: pages, blog, theme and menus are edited there
//   publication kind  what the ACTIVE release serves: 'builder' (Atlas) | 'dist' (imported ZIP) | null (nothing published)
//   template origin   only the starting point of the draft; it never creates a second source
import { draftType } from './websiteMode.js'

export const STATUS = Object.freeze({
  available: 'available',
  readOnly: 'readOnly',
  notApplicable: 'notApplicable',
  needsConfig: 'needsConfig',
  needsIntegration: 'needsIntegration',
  blocked: 'blocked',
  unavailable: 'unavailable',
  historical: 'historical',
})

export const STATUS_LABEL = {
  available: 'Disponible',
  readOnly: 'Solo lectura',
  notApplicable: 'No aplica',
  needsConfig: 'Requiere configuración',
  needsIntegration: 'Requiere integración',
  blocked: 'Sin permiso',
  unavailable: 'No disponible por ahora',
  historical: 'Datos históricos',
}

// Server reason codes (capabilities contract) -> status + readable text.
const REASONS = {
  permission_denied: [STATUS.blocked, 'Tu rol no incluye este permiso.'],
  lifecycle_state: [STATUS.readOnly, 'El sitio está archivado. Restáuralo para usar esta función.'],
  isolation_required: [STATUS.needsConfig, 'Esta instalación todavía no tiene configurado el dominio aislado de vistas previas. Pide al administrador que lo active.'],
  namespace_unavailable: [STATUS.needsConfig, 'Esta instalación todavía no tiene configurada la dirección base de los sitios.'],
  form_scope_unresolved: [STATUS.unavailable, 'Los formularios todavía no se pueden publicar en el sitio.'],
  dynamic_binding_unavailable: [STATUS.unavailable, 'Calendar todavía no se puede publicar en el sitio.'],
  feature_unavailable: [STATUS.unavailable, 'Esta función todavía no está disponible.'],
  integration_required: [STATUS.needsIntegration, 'Necesita una integración que todavía no está conectada.'],
  loading: [STATUS.unavailable, 'Cargando…'],
}

export function resolveCapability(capability) {
  if (!capability || capability.allowed) return { status: STATUS.available, allowed: true, text: '' }
  const [status, text] = REASONS[capability.reason?.code] ?? [STATUS.unavailable, 'No disponible por ahora.']
  return { status, allowed: false, text }
}

// Section catalogue. `group` drives the sidebar blocks; `needs` lists what the section requires beyond its permission.
export const SECTION_RULES = {
  overview: { group: null },
  pages: { group: 'content', draft: true },
  blog: { group: 'content', draft: true },
  appearance: { group: 'content', draft: true },
  catalog: { group: 'business', store: true },
  forms: { group: 'business', draft: true },
  orders: { group: 'business', store: true, history: true },
  payments: { group: 'business', store: true },
  requests: { group: 'business' },
  commerce: { group: 'business' },
  publishing: { group: 'admin' },
  domains: { group: 'admin' },
  import: { group: 'admin' },
  advanced: { group: 'admin' },
  settings: { group: 'admin' },
}

export const GROUP_LABEL = { content: 'Contenido', business: 'Negocio', admin: 'Administración', draft: 'Borrador Atlas · sin publicar' }

// What the published site is, from the state endpoint (`publicationKind`) or the active release.
export function publicationKind(site, release) {
  const kind = site?.publicationKind ?? release?.kind ?? null
  if (site?.activeReleaseId || kind) return kind === 'dist' ? 'dist' : 'builder'
  return site?.releaseManaged === false && site?.status === 'published' ? 'legacy' : null
}

export function describeSite(site, release) {
  const kind = publicationKind(site, release)
  return {
    type: draftType(site),
    draftSource: 'atlas',
    publicationKind: kind,
    publicationLabel: { builder: 'Atlas', dist: 'Sitio importado (ZIP)', legacy: 'Versión histórica', null: 'Sin publicar' }[kind ?? 'null'],
    archived: site?.lifecycle === 'archived',
  }
}

// One entry per section: { status, reason, group, ...rule }. `caps.sections[id]` is the server's permission verdict.
export function resolveSections({ site, release = null, caps = {} }) {
  const info = describeSite(site, release)
  const zip = info.publicationKind === 'dist'
  const result = {}
  for (const [id, rule] of Object.entries(SECTION_RULES)) {
    let status = STATUS.available
    let reason = ''
    let group = rule.group
    const permission = caps.sections?.[id]
    if (permission && !permission.allowed) {
      const resolved = resolveCapability(permission)
      status = resolved.status; reason = resolved.text
    } else if (rule.store && info.type !== 'ecommerce') {
      status = rule.history ? STATUS.historical : STATUS.notApplicable
      reason = rule.history ? 'El sitio ya no es una tienda. Tus pedidos anteriores se conservan.' : 'Solo disponible en sitios con Catálogo. Cámbialo en Configuración.'
    } else if (zip && rule.draft) {
      // The ZIP is what visitors get; the Atlas draft is kept but cannot reach them until Atlas publishes again.
      status = STATUS.historical; group = 'draft'
      reason = id === 'forms'
        ? 'El sitio publicado es un ZIP: sus formularios no envían datos. Se conservan los formularios y respuestas anteriores.'
        : 'El sitio publicado es un ZIP. Estos cambios no se ven en el sitio hasta que vuelvas a publicar desde Atlas.'
    } else if (info.archived && !['overview', 'publishing'].includes(id)) {
      status = rule.history ? STATUS.historical : STATUS.readOnly
      reason = 'El sitio está archivado. Restáuralo para modificarlo.'
    } else if (id === 'import' && resolveCapability(caps.importZip).status === STATUS.needsConfig) {
      status = STATUS.needsConfig; reason = resolveCapability(caps.importZip).text
    }
    result[id] = { ...rule, id, status, reason, group }
  }
  return result
}

// Sections that appear in the sidebar, in order. Not-applicable and blocked sections are not offered.
export function visibleSections(resolved, order) {
  return order.filter((id) => resolved[id] && ![STATUS.notApplicable, STATUS.blocked].includes(resolved[id].status))
}

// Theme lifecycle: saved in the library, chosen in the draft, or live. `pending` comes from state.changes.
export function themeStage({ themeId, draftThemeId, hasRelease, themePending }) {
  if (!themeId || themeId !== draftThemeId) return 'saved'
  return hasRelease && !themePending ? 'published' : 'draft'
}
