// A save refused because the draft changed elsewhere (API: 409 BUILDER_DRAFT_CONFLICT).
export function draftConflictOf(error) {
  if (error?.status !== 409 || error?.details?.error !== 'BUILDER_DRAFT_CONFLICT') return null
  const d = error.details.details ?? {}
  return { serverDefinition: d.serverDefinition ?? null, currentDraftVersion: Number.isInteger(d.currentDraftVersion) ? d.currentDraftVersion : null, updatedAt: d.updatedAt ?? null }
}

export const IMPACT_META = {
  visual: { label: 'Visual', tone: 'secondary', hint: 'Solo cambia cómo se ve.' },
  compatible: { label: 'Compatible', tone: 'secondary', hint: 'Cambia comportamiento sin tocar el esquema.' },
  backfill: { label: 'Requiere recalcular', tone: 'warning', hint: 'Hay que rellenar o recalcular datos existentes.' },
  migration: { label: 'Requiere migración', tone: 'warning', hint: 'Cambia el esquema de forma aditiva.' },
  destructive: { label: 'Potencialmente destructivo', tone: 'destructive', hint: 'Puede perder o invalidar datos.' },
  incompatible: { label: 'Incompatible', tone: 'destructive', hint: 'Puede romper consumidores o datos.' },
  none: { label: 'Sin cambios', tone: 'secondary', hint: '' },
}

export const AREA_LABEL = { entities: 'Entidades', fields: 'Campos', relations: 'Relaciones', formulas: 'Fórmulas', rollups: 'Resúmenes', uniques: 'Únicos', checks: 'Reglas', actions: 'Acciones', automations: 'Automatizaciones', events: 'Eventos', capabilities: 'Capacidades', pages: 'Páginas', components: 'Componentes', navigation: 'Navegación', permissions: 'Permisos', views: 'Vistas' }
export const KIND_LABEL = { added: 'Nuevo', removed: 'Eliminado', modified: 'Modificado', renamed: 'Renombrado', moved: 'Movido' }
export const REVISION_KIND_LABEL = { PUBLISH: 'Publicada', NAMED: 'Guardada', RESTORE: 'Restaurada' }
