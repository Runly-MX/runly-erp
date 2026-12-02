import { ProyectosDemoServiceError, toScopedCompanyUuid, normalizeRecordId, normalizePagination, normalizeSearch, normalizeOptionalString, toCount, firstRow, withDbErrorMapping, isUniqueViolation, recordActivity } from './service-helpers.js'
import { assertRelationTargets, beforeDisable } from './tarea-relations.js'
import { refreshRollups as refreshProyecto } from './proyecto-computed.js'

const MODULE_KEY = 'custom.proyectos_demo'
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Rollups that aggregate this entity: refreshed in the same transaction, owners locked in id order.
const ROLLUP_PARENTS = [{ key: 'proyecto', refresh: refreshProyecto, via: 'proyecto' }]


export function createTareaService({ prisma }) {
  async function refreshRollupParents(companyId, ...rows) {
    const targets = new Map()
    for (const row of rows) for (const { key, refresh, via } of ROLLUP_PARENTS) { const id = row?.[via]; if (id) targets.set(key + ':' + id, { refresh, id }) }
    for (const { refresh, id } of [...targets.values()].sort((a, b) => String(a.id).localeCompare(String(b.id)))) await refresh(prisma, { companyId, id })
  }

  async function listTareas({ companyId, page, pageSize, sortBy = null, sortDir = 'asc', search, proyecto }) {
    const safeCompanyId = toScopedCompanyUuid(companyId)
    const pagination = normalizePagination({ page, pageSize })
    const normalizedSearch = normalizeSearch(search)
    const likeValue = normalizedSearch ? `%${normalizedSearch}%` : null
    const proyectoFilter = UUID_PATTERN.test(String(proyecto ?? '')) ? String(proyecto) : null
    const [rows, totalRows] = await withDbErrorMapping(async () => {
      const data = await prisma.$queryRaw`
        SELECT t.*, r0.nombre AS proyecto__label FROM proyectos_demo_tarea t LEFT JOIN proyectos_demo_proyecto r0 ON r0.id = t.proyecto AND r0.company_id = t.company_id
        WHERE t.company_id = ${safeCompanyId}
        AND t.enabled = true
        AND (${likeValue}::text IS NULL OR atlas_unaccent(t.titulo) ILIKE atlas_unaccent(${likeValue}))
        AND (${proyectoFilter}::uuid IS NULL OR t.proyecto = ${proyectoFilter}::uuid)
        ORDER BY CASE WHEN ${sortBy}::text = 'titulo' AND ${sortDir}::text = 'asc' THEN t.titulo END ASC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'titulo' AND ${sortDir}::text = 'desc' THEN t.titulo END DESC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'horas' AND ${sortDir}::text = 'asc' THEN t.horas END ASC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'horas' AND ${sortDir}::text = 'desc' THEN t.horas END DESC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'created_at' AND ${sortDir}::text = 'asc' THEN t.created_at END ASC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'created_at' AND ${sortDir}::text = 'desc' THEN t.created_at END DESC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'updated_at' AND ${sortDir}::text = 'asc' THEN t.updated_at END ASC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'updated_at' AND ${sortDir}::text = 'desc' THEN t.updated_at END DESC NULLS LAST,
          t.created_at DESC, t.id DESC
        LIMIT ${pagination.pageSize} OFFSET ${pagination.offset}
      `
      const count = await prisma.$queryRaw`
        SELECT COUNT(*)::bigint AS total FROM proyectos_demo_tarea t
        WHERE t.company_id = ${safeCompanyId}
        AND t.enabled = true
        AND (${likeValue}::text IS NULL OR atlas_unaccent(t.titulo) ILIKE atlas_unaccent(${likeValue}))
        AND (${proyectoFilter}::uuid IS NULL OR t.proyecto = ${proyectoFilter}::uuid)
      `
      return [data, count]
    })
    return { data: rows, pagination: { page: pagination.page, pageSize: pagination.pageSize, total: toCount(firstRow(totalRows)?.total) } }
  }

  async function getTareaById({ companyId, id }) {
    const safeCompanyId = toScopedCompanyUuid(companyId)
    const safeId = normalizeRecordId(id, 'Tarea no encontrado.')
    const row = await withDbErrorMapping(async () => {
      const rows = await prisma.$queryRaw`
        SELECT t.*, r0.nombre AS proyecto__label FROM proyectos_demo_tarea t LEFT JOIN proyectos_demo_proyecto r0 ON r0.id = t.proyecto AND r0.company_id = t.company_id WHERE t.id = ${safeId} AND t.company_id = ${safeCompanyId} AND t.enabled = true LIMIT 1
      `
      return firstRow(rows)
    })
    if (!row) throw new ProyectosDemoServiceError('Tarea no encontrado.', 404)
    return row
  }

  async function createTarea({ companyId, data, actorId, inTransaction = false }) {
    const safeCompanyId = toScopedCompanyUuid(companyId)
    if (!inTransaction) {
      return prisma.$transaction((tx) => createTareaService({ prisma: tx }).createTarea({ companyId, data, actorId, inTransaction: true }))
    }
    await assertRelationTargets(prisma, { companyId: safeCompanyId, data })
    try {
      const row = await withDbErrorMapping(async () => {
        const rows = await prisma.$queryRaw`
          INSERT INTO proyectos_demo_tarea (company_id, titulo, horas, proyecto)
          VALUES (${safeCompanyId}, ${data.titulo}, ${data.horas ?? null}, ${data.proyecto ?? null})
          RETURNING *
        `
        return firstRow(rows)
      })
      await refreshRollupParents(safeCompanyId, row)
      await prisma.auditLog.create({ data: { actorId: actorId ?? null, moduleKey: MODULE_KEY, entityType: 'Tarea', entityId: row?.id ?? null, action: 'tarea.create', before: null, after: row } })
      await recordActivity(prisma, { companyId: safeCompanyId, actorId, type: 'proyectos_demo.tarea.' + 'create', verb: 'create', entityType: 'proyectos_demo.tarea', entityId: row?.id ?? null, entityLabel: 'Tarea', title: row?.titulo ?? null, before: null, after: row })
      return row
    } catch (error) {
      if (isUniqueViolation(error)) throw new ProyectosDemoServiceError('Ya existe un registro con esos datos.', 409)
      throw error
    }
  }

  async function updateTarea({ companyId, id, data, actorId, inTransaction = false }) {
    const safeCompanyId = toScopedCompanyUuid(companyId)
    const safeId = normalizeRecordId(id, 'Tarea no encontrado.')
    if (!inTransaction) {
      return prisma.$transaction((tx) => createTareaService({ prisma: tx }).updateTarea({ companyId, id, data, actorId, inTransaction: true }))
    }
    await withDbErrorMapping(() => prisma.$queryRaw`SELECT id FROM proyectos_demo_tarea WHERE id = ${safeId} AND company_id = ${safeCompanyId} FOR UPDATE`)
    const before = await getTareaById({ companyId: safeCompanyId, id: safeId })
    const hasTitulo = data.titulo !== undefined
    const hasHoras = data.horas !== undefined
    const hasProyecto = data.proyecto !== undefined
    if (!hasTitulo && !hasHoras && !hasProyecto) throw new ProyectosDemoServiceError('No hay campos validos para actualizar.', 400)
    await assertRelationTargets(prisma, { companyId: safeCompanyId, data })
    try {
      const updated = await withDbErrorMapping(async () => {
        const rows = await prisma.$queryRaw`
          UPDATE proyectos_demo_tarea
          SET
          titulo = CASE WHEN ${hasTitulo} THEN ${data.titulo} ELSE titulo END,
          horas = CASE WHEN ${hasHoras} THEN ${data.horas ?? null} ELSE horas END,
          proyecto = CASE WHEN ${hasProyecto} THEN ${data.proyecto ?? null} ELSE proyecto END,
              updated_at = now()
          WHERE id = ${safeId} AND company_id = ${safeCompanyId} AND enabled = true
          RETURNING *
        `
        return firstRow(rows)
      })
      if (!updated) throw new ProyectosDemoServiceError('Tarea no encontrado.', 404)
      await refreshRollupParents(safeCompanyId, before, updated)
      await prisma.auditLog.create({ data: { actorId: actorId ?? null, moduleKey: MODULE_KEY, entityType: 'Tarea', entityId: updated.id, action: 'tarea.update', before, after: updated } })
      await recordActivity(prisma, { companyId: safeCompanyId, actorId, type: 'proyectos_demo.tarea.' + 'update', verb: 'update', entityType: 'proyectos_demo.tarea', entityId: updated?.id ?? null, entityLabel: 'Tarea', title: updated?.titulo ?? null, before: before, after: await getTareaById({ companyId: safeCompanyId, id: updated.id }).catch(() => updated) })
      return updated
    } catch (error) {
      if (isUniqueViolation(error)) throw new ProyectosDemoServiceError('Ya existe un registro con esos datos.', 409)
      throw error
    }
  }

  async function setTareaEnabled({ companyId, id, enabled, actorId, inTransaction = false }) {
    const safeCompanyId = toScopedCompanyUuid(companyId)
    const safeId = normalizeRecordId(id, 'Registro no encontrado.')
    if (!inTransaction) {
      return prisma.$transaction((tx) => createTareaService({ prisma: tx }).setTareaEnabled({ companyId, id, enabled, actorId, inTransaction: true }))
    }
    const before = enabled ? null : await getTareaById({ companyId: safeCompanyId, id: safeId })
    const updated = await withDbErrorMapping(async () => {
      const rows = await prisma.$queryRaw`
        UPDATE proyectos_demo_tarea SET enabled = ${Boolean(enabled)}, updated_at = now() WHERE id = ${safeId} AND company_id = ${safeCompanyId} RETURNING *
      `
      return firstRow(rows)
    })
    if (!updated) throw new ProyectosDemoServiceError('Registro no encontrado.', 404)
    await refreshRollupParents(safeCompanyId, updated)
    await prisma.auditLog.create({ data: { actorId: actorId ?? null, moduleKey: MODULE_KEY, entityType: 'Tarea', entityId: updated.id, action: 'tarea.' + (enabled ? 'enable' : 'disable'), before, after: updated } })
    await recordActivity(prisma, { companyId: safeCompanyId, actorId, type: 'proyectos_demo.tarea.' + (enabled ? 'enable' : 'disable'), verb: (enabled ? 'enable' : 'disable'), entityType: 'proyectos_demo.tarea', entityId: updated?.id ?? null, entityLabel: 'Tarea', title: updated?.titulo ?? null, before: before, after: updated })
    return updated
  }

  return { listTareas, getTareaById, createTarea, updateTarea, setTareaEnabled }
}
