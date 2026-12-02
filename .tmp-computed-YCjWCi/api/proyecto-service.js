import { ProyectosDemoServiceError, toScopedCompanyUuid, normalizeRecordId, normalizePagination, normalizeSearch, normalizeOptionalString, toCount, firstRow, withDbErrorMapping, isUniqueViolation, recordActivity } from './service-helpers.js'
import { assertRelationTargets, beforeDisable } from './proyecto-relations.js'
import { applyComputed, failedChecks } from './proyecto-computed.js'

const MODULE_KEY = 'custom.proyectos_demo'

export function createProyectoService({ prisma }) {
  async function listProyectos({ companyId, page, pageSize, sortBy = null, sortDir = 'asc', search }) {
    const safeCompanyId = toScopedCompanyUuid(companyId)
    const pagination = normalizePagination({ page, pageSize })
    const normalizedSearch = normalizeSearch(search)
    const likeValue = normalizedSearch ? `%${normalizedSearch}%` : null
    const [rows, totalRows] = await withDbErrorMapping(async () => {
      const data = await prisma.$queryRaw`
        SELECT t.* FROM proyectos_demo_proyecto t
        WHERE t.company_id = ${safeCompanyId}
        AND t.enabled = true
        AND (${likeValue}::text IS NULL OR atlas_unaccent(t.nombre) ILIKE atlas_unaccent(${likeValue}))
        ORDER BY CASE WHEN ${sortBy}::text = 'nombre' AND ${sortDir}::text = 'asc' THEN t.nombre END ASC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'nombre' AND ${sortDir}::text = 'desc' THEN t.nombre END DESC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'horas_estimadas' AND ${sortDir}::text = 'asc' THEN t.horas_estimadas END ASC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'horas_estimadas' AND ${sortDir}::text = 'desc' THEN t.horas_estimadas END DESC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'horas_reales' AND ${sortDir}::text = 'asc' THEN t.horas_reales END ASC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'horas_reales' AND ${sortDir}::text = 'desc' THEN t.horas_reales END DESC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'tareas' AND ${sortDir}::text = 'asc' THEN t.tareas END ASC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'tareas' AND ${sortDir}::text = 'desc' THEN t.tareas END DESC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'mayor_tarea' AND ${sortDir}::text = 'asc' THEN t.mayor_tarea END ASC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'mayor_tarea' AND ${sortDir}::text = 'desc' THEN t.mayor_tarea END DESC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'avance' AND ${sortDir}::text = 'asc' THEN t.avance END ASC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'avance' AND ${sortDir}::text = 'desc' THEN t.avance END DESC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'created_at' AND ${sortDir}::text = 'asc' THEN t.created_at END ASC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'created_at' AND ${sortDir}::text = 'desc' THEN t.created_at END DESC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'updated_at' AND ${sortDir}::text = 'asc' THEN t.updated_at END ASC NULLS LAST,
          CASE WHEN ${sortBy}::text = 'updated_at' AND ${sortDir}::text = 'desc' THEN t.updated_at END DESC NULLS LAST,
          t.created_at DESC, t.id DESC
        LIMIT ${pagination.pageSize} OFFSET ${pagination.offset}
      `
      const count = await prisma.$queryRaw`
        SELECT COUNT(*)::bigint AS total FROM proyectos_demo_proyecto t
        WHERE t.company_id = ${safeCompanyId}
        AND t.enabled = true
        AND (${likeValue}::text IS NULL OR atlas_unaccent(t.nombre) ILIKE atlas_unaccent(${likeValue}))
      `
      return [data, count]
    })
    return { data: rows, pagination: { page: pagination.page, pageSize: pagination.pageSize, total: toCount(firstRow(totalRows)?.total) } }
  }

  async function getProyectoById({ companyId, id }) {
    const safeCompanyId = toScopedCompanyUuid(companyId)
    const safeId = normalizeRecordId(id, 'Proyecto no encontrado.')
    const row = await withDbErrorMapping(async () => {
      const rows = await prisma.$queryRaw`
        SELECT t.* FROM proyectos_demo_proyecto t WHERE t.id = ${safeId} AND t.company_id = ${safeCompanyId} AND t.enabled = true LIMIT 1
      `
      return firstRow(rows)
    })
    if (!row) throw new ProyectosDemoServiceError('Proyecto no encontrado.', 404)
    return row
  }

  async function createProyecto({ companyId, data, actorId }) {
    const safeCompanyId = toScopedCompanyUuid(companyId)
    const prepared = applyComputed(null, data)
    data = prepared.data
    const broken = failedChecks(prepared.merged)
    if (broken.length) throw new ProyectosDemoServiceError(broken[0], 422)
    try {
      const row = await withDbErrorMapping(async () => {
        const rows = await prisma.$queryRaw`
          INSERT INTO proyectos_demo_proyecto (company_id, nombre, horas_estimadas, horas_reales, tareas, mayor_tarea, avance)
          VALUES (${safeCompanyId}, ${data.nombre}, ${data.horas_estimadas ?? null}, ${data.horas_reales ?? null}, ${data.tareas ?? null}, ${data.mayor_tarea ?? null}, ${data.avance ?? null})
          RETURNING *
        `
        return firstRow(rows)
      })
      await prisma.auditLog.create({ data: { actorId: actorId ?? null, moduleKey: MODULE_KEY, entityType: 'Proyecto', entityId: row?.id ?? null, action: 'proyecto.create', before: null, after: row } })
      await recordActivity(prisma, { companyId: safeCompanyId, actorId, type: 'proyectos_demo.proyecto.' + 'create', verb: 'create', entityType: 'proyectos_demo.proyecto', entityId: row?.id ?? null, entityLabel: 'Proyecto', title: row?.nombre ?? null, before: null, after: row })
      return row
    } catch (error) {
      if (isUniqueViolation(error)) throw new ProyectosDemoServiceError('Ya existe un registro con esos datos.', 409)
      throw error
    }
  }

  async function updateProyecto({ companyId, id, data, actorId, inTransaction = false }) {
    const safeCompanyId = toScopedCompanyUuid(companyId)
    const safeId = normalizeRecordId(id, 'Proyecto no encontrado.')
    if (!inTransaction) {
      return prisma.$transaction((tx) => createProyectoService({ prisma: tx }).updateProyecto({ companyId, id, data, actorId, inTransaction: true }))
    }
    await withDbErrorMapping(() => prisma.$queryRaw`SELECT id FROM proyectos_demo_proyecto WHERE id = ${safeId} AND company_id = ${safeCompanyId} FOR UPDATE`)
    const before = await getProyectoById({ companyId: safeCompanyId, id: safeId })
    const prepared = applyComputed(before, data)
    data = prepared.data
    const broken = failedChecks(prepared.merged)
    if (broken.length) throw new ProyectosDemoServiceError(broken[0], 422)
    const hasNombre = data.nombre !== undefined
    const hasHorasEstimadas = data.horas_estimadas !== undefined
    const hasHorasReales = data.horas_reales !== undefined
    const hasTareas = data.tareas !== undefined
    const hasMayorTarea = data.mayor_tarea !== undefined
    const hasAvance = data.avance !== undefined
    if (!hasNombre && !hasHorasEstimadas && !hasHorasReales && !hasTareas && !hasMayorTarea && !hasAvance) throw new ProyectosDemoServiceError('No hay campos validos para actualizar.', 400)
    try {
      const updated = await withDbErrorMapping(async () => {
        const rows = await prisma.$queryRaw`
          UPDATE proyectos_demo_proyecto
          SET
          nombre = CASE WHEN ${hasNombre} THEN ${data.nombre} ELSE nombre END,
          horas_estimadas = CASE WHEN ${hasHorasEstimadas} THEN ${data.horas_estimadas ?? null} ELSE horas_estimadas END,
          horas_reales = CASE WHEN ${hasHorasReales} THEN ${data.horas_reales ?? null} ELSE horas_reales END,
          tareas = CASE WHEN ${hasTareas} THEN ${data.tareas ?? null} ELSE tareas END,
          mayor_tarea = CASE WHEN ${hasMayorTarea} THEN ${data.mayor_tarea ?? null} ELSE mayor_tarea END,
          avance = CASE WHEN ${hasAvance} THEN ${data.avance ?? null} ELSE avance END,
              updated_at = now()
          WHERE id = ${safeId} AND company_id = ${safeCompanyId} AND enabled = true
          RETURNING *
        `
        return firstRow(rows)
      })
      if (!updated) throw new ProyectosDemoServiceError('Proyecto no encontrado.', 404)
      await prisma.auditLog.create({ data: { actorId: actorId ?? null, moduleKey: MODULE_KEY, entityType: 'Proyecto', entityId: updated.id, action: 'proyecto.update', before, after: updated } })
      await recordActivity(prisma, { companyId: safeCompanyId, actorId, type: 'proyectos_demo.proyecto.' + 'update', verb: 'update', entityType: 'proyectos_demo.proyecto', entityId: updated?.id ?? null, entityLabel: 'Proyecto', title: updated?.nombre ?? null, before: before, after: updated })
      return updated
    } catch (error) {
      if (isUniqueViolation(error)) throw new ProyectosDemoServiceError('Ya existe un registro con esos datos.', 409)
      throw error
    }
  }

  async function setProyectoEnabled({ companyId, id, enabled, actorId, inTransaction = false }) {
    const safeCompanyId = toScopedCompanyUuid(companyId)
    const safeId = normalizeRecordId(id, 'Registro no encontrado.')
    if (!enabled && !inTransaction) {
      return prisma.$transaction((tx) => createProyectoService({ prisma: tx }).setProyectoEnabled({ companyId, id, enabled, actorId, inTransaction: true }))
    }
    if (!enabled) await beforeDisable(prisma, { companyId: safeCompanyId, id: safeId, actorId })
    const before = enabled ? null : await getProyectoById({ companyId: safeCompanyId, id: safeId })
    const updated = await withDbErrorMapping(async () => {
      const rows = await prisma.$queryRaw`
        UPDATE proyectos_demo_proyecto SET enabled = ${Boolean(enabled)}, updated_at = now() WHERE id = ${safeId} AND company_id = ${safeCompanyId} RETURNING *
      `
      return firstRow(rows)
    })
    if (!updated) throw new ProyectosDemoServiceError('Registro no encontrado.', 404)
    await prisma.auditLog.create({ data: { actorId: actorId ?? null, moduleKey: MODULE_KEY, entityType: 'Proyecto', entityId: updated.id, action: 'proyecto.' + (enabled ? 'enable' : 'disable'), before, after: updated } })
    await recordActivity(prisma, { companyId: safeCompanyId, actorId, type: 'proyectos_demo.proyecto.' + (enabled ? 'enable' : 'disable'), verb: (enabled ? 'enable' : 'disable'), entityType: 'proyectos_demo.proyecto', entityId: updated?.id ?? null, entityLabel: 'Proyecto', title: updated?.nombre ?? null, before: before, after: updated })
    return updated
  }

  return { listProyectos, getProyectoById, createProyecto, updateProyecto, setProyectoEnabled }
}
