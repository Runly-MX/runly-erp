// F05-B: Ticket Designer service. Drafts are editable; publishing freezes an immutable version (body + sha256 of its
// canonical JSON, guarded by a database trigger) that every document printed with it keeps naming. Assignments choose
// the template per document type at terminal > outlet > company scope; no assignment means the built-in layout v1.
// Templates never touch printers: the F04-B printer assignment is separate and unchanged by anything here.
import { createHash } from 'node:crypto';
import { canonicalJson, validateTemplate, starterTemplate, exportTemplate, parseTemplateImport, TEMPLATE_SCHEMA, TEMPLATE_DOC_TYPES, TEMPLATE_LIMITS, STARTER_DESIGNS } from '@runly/local-identity';
import { createPosCommandService } from './pos-command-service.js';
import { fail } from './pos-contracts.js';

export const templateSha = (body) => createHash('sha256').update(canonicalJson(body)).digest('hex');
const SCOPES = ['TERMINAL', 'OUTLET', 'COMPANY'];
const text = (v, max, field) => {
  const s = String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩﻿]/g, ' ').replace(/ {2,}/g, ' ').trim();
  if (s.length > max) fail('VALIDATION_ERROR', `El campo ${field} admite como máximo ${max} caracteres.`, 400);
  return s;
};
const bytes = (body) => { try { return Buffer.byteLength(canonicalJson(body)); } catch { return Infinity; } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createPosReceiptTemplateService({ prisma }) {
  const commands = createPosCommandService({ prisma });
  const summary = (t) => ({ id: t.id, name: t.name, description: t.description, documentType: t.documentType, status: t.status, draftRevision: t.draftRevision,
    publishedVersion: t.publishedVersion, origin: t.origin, updatedAt: t.updatedAt, createdAt: t.createdAt, paper: t.draftBody?.paper ?? null });
  const own = async (db, companyId, id) => {
    if (!companyId) fail('FORBIDDEN', 'Empresa requerida.', 403);
    // A malformed id is simply not found (never a database error).
    const t = UUID.test(String(id ?? '')) ? await db.posReceiptTemplate.findFirst({ where: { id: String(id), companyId } }) : null;
    if (!t) fail('NOT_FOUND', 'Plantilla no encontrada.', 404);
    return t;
  };
  const checkBody = (body, documentType) => {
    if (bytes(body) > TEMPLATE_LIMITS.bytes) fail('TEMPLATE_TOO_LARGE', 'La plantilla excede el tamaño permitido.', 400);
    if (body?.documentType !== documentType) fail('VALIDATION_ERROR', 'El tipo de documento de la plantilla no puede cambiar.', 400);
    return validateTemplate(body, { canonicalBytes: bytes(body) });
  };

  async function list({ companyId }) {
    if (!companyId) fail('FORBIDDEN', 'Empresa requerida.', 403);
    const [rows, assignments, outlets, terminals] = await Promise.all([
      prisma.posReceiptTemplate.findMany({ where: { companyId }, orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }] }),
      prisma.posReceiptTemplateAssignment.findMany({ where: { companyId }, orderBy: [{ documentType: 'asc' }, { scope: 'asc' }] }),
      prisma.posOutlet.findMany({ where: { companyId, enabled: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      prisma.posTerminal.findMany({ where: { companyId, enabled: true }, select: { id: true, name: true, outletId: true }, orderBy: { name: 'asc' } }),
    ]);
    // Published versions per template, for pinning (rollback) in the assignment editor.
    const versions = await prisma.posReceiptTemplateVersion.findMany({ where: { companyId }, select: { templateId: true, version: true, state: true, publishedAt: true }, orderBy: [{ templateId: 'asc' }, { version: 'desc' }] });
    return { templates: rows.map((t) => ({ ...summary(t), versions: versions.filter((v) => v.templateId === t.id) })), assignments, scopes: { outlets, terminals }, starters: STARTER_DESIGNS };
  }

  async function get({ companyId, id }) {
    const t = await own(prisma, companyId, id);
    const versions = await prisma.posReceiptTemplateVersion.findMany({ where: { templateId: t.id }, orderBy: { version: 'desc' }, select: { version: true, sha256: true, state: true, paper: true, publishedAt: true, publishedById: true } });
    return { ...summary(t), draftBody: t.draftBody, validation: validateTemplate(t.draftBody), versions };
  }

  async function version({ companyId, id, version: v }) {
    const t = await own(prisma, companyId, id);
    const row = await prisma.posReceiptTemplateVersion.findFirst({ where: { templateId: t.id, version: Number(v) } });
    if (!row) fail('NOT_FOUND', 'Versión no encontrada.', 404);
    return { version: row.version, sha256: row.sha256, state: row.state, body: row.body, publishedAt: row.publishedAt };
  }

  /** New draft from a starter design, a copy of another template (its draft) or an imported file. */
  async function create({ companyId, actorId, input = {} }) {
    if (!companyId) fail('FORBIDDEN', 'Empresa requerida.', 403);
    let body, origin, name = text(input.name, TEMPLATE_LIMITS.name, 'name'), description = text(input.description, TEMPLATE_LIMITS.description, 'description') || null;
    if (input.fromTemplateId) {
      const src = await own(prisma, companyId, input.fromTemplateId);
      body = src.draftBody; origin = 'COPY'; name ||= `${src.name} (copia)`.slice(0, TEMPLATE_LIMITS.name);
    } else if (input.import) {
      const p = parseTemplateImport(input.import, { canonicalBytes: bytes(input.import?.body) });
      if (!p.ok) fail('IMPORT_INVALID', p.errors[0]?.message ?? 'Archivo no válido.', 400);
      body = p.body; origin = 'IMPORT'; name ||= p.name; description ??= p.description;
    } else {
      body = starterTemplate(input.design ?? 'clasico', input.documentType, Number(input.paper ?? 80));
      if (!body) fail('VALIDATION_ERROR', 'Diseño, tipo de documento o papel no válidos.', 400);
      origin = `STARTER:${input.design ?? 'clasico'}`; name ||= `${STARTER_DESIGNS[input.design ?? 'clasico']} ${body.paper} mm`;
    }
    if (!name) fail('VALIDATION_ERROR', 'El nombre es obligatorio.', 400);
    if (bytes(body) > TEMPLATE_LIMITS.bytes) fail('TEMPLATE_TOO_LARGE', 'La plantilla excede el tamaño permitido.', 400);
    return prisma.$transaction(async (tx) => {
      const t = await tx.posReceiptTemplate.create({ data: { companyId, name, description, documentType: body.documentType, draftBody: body, origin, createdById: actorId, updatedById: actorId } });
      await commands.audit(tx, { companyId, actorId, entityType: 'PosReceiptTemplate', entityId: t.id, action: 'pos.receipt.template.create', after: summary(t), metadata: { origin } });
      return { ...summary(t), draftBody: t.draftBody, validation: validateTemplate(t.draftBody) };
    });
  }

  /** Saves the draft (optimistic on draftRevision). An invalid draft may be saved; it can never be published. */
  async function update({ companyId, actorId, id, input = {} }) {
    return prisma.$transaction(async (tx) => {
      await commands.lock(tx, `receipt-template:${id}`);
      const t = await own(tx, companyId, id);
      if (t.status === 'ARCHIVED') fail('TEMPLATE_ARCHIVED', 'La plantilla está archivada.', 409);
      if (Number(input.draftRevision) !== t.draftRevision) fail('VERSION_CONFLICT', 'La plantilla cambió en otra sesión. Recarga antes de guardar.', 409);
      const data = { draftRevision: t.draftRevision + 1, updatedById: actorId };
      if (input.name !== undefined) { data.name = text(input.name, TEMPLATE_LIMITS.name, 'name'); if (!data.name) fail('VALIDATION_ERROR', 'El nombre es obligatorio.', 400); }
      if (input.description !== undefined) data.description = text(input.description, TEMPLATE_LIMITS.description, 'description') || null;
      if (input.draftBody !== undefined) { checkBody(input.draftBody, t.documentType); data.draftBody = input.draftBody; }
      const row = await tx.posReceiptTemplate.update({ where: { id: t.id }, data });
      await commands.audit(tx, { companyId, actorId, entityType: 'PosReceiptTemplate', entityId: t.id, action: 'pos.receipt.template.update', before: summary(t), after: summary(row), metadata: { bodyChanged: input.draftBody !== undefined } });
      return { ...summary(row), draftBody: row.draftBody, validation: validateTemplate(row.draftBody) };
    });
  }

  /** Freezes the draft as version N+1. Earlier versions become SUPERSEDED but stay usable by documents and pins. */
  async function publish({ companyId, actorId, id, draftRevision }) {
    return prisma.$transaction(async (tx) => {
      await commands.lock(tx, `receipt-template:${id}`);
      const t = await own(tx, companyId, id);
      if (t.status === 'ARCHIVED') fail('TEMPLATE_ARCHIVED', 'La plantilla está archivada.', 409);
      if (Number(draftRevision) !== t.draftRevision) fail('VERSION_CONFLICT', 'La plantilla cambió en otra sesión. Recarga antes de publicar.', 409);
      const v = checkBody(t.draftBody, t.documentType);
      if (!v.ok) fail('TEMPLATE_INVALID', v.errors[0].message, 400);
      const sha256 = templateSha(t.draftBody);
      const last = await tx.posReceiptTemplateVersion.findFirst({ where: { templateId: t.id }, orderBy: { version: 'desc' } });
      if (last?.sha256 === sha256) fail('NOTHING_TO_PUBLISH', 'No hay cambios desde la última versión publicada.', 409);
      const n = (last?.version ?? 0) + 1;
      await tx.posReceiptTemplateVersion.updateMany({ where: { templateId: t.id, state: 'PUBLISHED' }, data: { state: 'SUPERSEDED' } });
      const row = await tx.posReceiptTemplateVersion.create({ data: { companyId, templateId: t.id, version: n, documentType: t.documentType, paper: t.draftBody.paper, body: t.draftBody, sha256, publishedById: actorId } });
      const up = await tx.posReceiptTemplate.update({ where: { id: t.id }, data: { status: 'PUBLISHED', publishedVersion: n, updatedById: actorId } });
      await commands.audit(tx, { companyId, actorId, entityType: 'PosReceiptTemplate', entityId: t.id, action: 'pos.receipt.template.publish', before: summary(t), after: summary(up), metadata: { version: n, sha256, warnings: v.warnings.map((w) => w.code) } });
      return { ...summary(up), published: { version: row.version, sha256 }, warnings: v.warnings };
    });
  }

  async function archive({ companyId, actorId, id }) {
    return prisma.$transaction(async (tx) => {
      await commands.lock(tx, `receipt-template:${id}`);
      const t = await own(tx, companyId, id);
      if (await tx.posReceiptTemplateAssignment.count({ where: { companyId, templateId: t.id } })) fail('TEMPLATE_ASSIGNED', 'La plantilla está asignada. Quita sus asignaciones antes de archivarla.', 409);
      const row = await tx.posReceiptTemplate.update({ where: { id: t.id }, data: { status: 'ARCHIVED', updatedById: actorId } });
      await commands.audit(tx, { companyId, actorId, entityType: 'PosReceiptTemplate', entityId: t.id, action: 'pos.receipt.template.archive', before: summary(t), after: summary(row) });
      return summary(row);
    });
  }

  /**
   * Sets (templateId) or clears (templateId null) the template of a document type at a scope. pinnedVersion freezes a
   * version (rollback); null follows the latest published one. Optimistic on `revision` (0 when none exists).
   */
  async function assign({ companyId, actorId, input = {} }) {
    if (!companyId) fail('FORBIDDEN', 'Empresa requerida.', 403);
    const documentType = TEMPLATE_DOC_TYPES.includes(input.documentType) ? input.documentType : fail('VALIDATION_ERROR', 'Tipo de documento no válido.', 400);
    const scope = SCOPES.includes(input.scope) ? input.scope : fail('VALIDATION_ERROR', 'Alcance no válido.', 400);
    const scopeId = scope === 'COMPANY' ? '' : String(input.scopeId ?? '');
    if (scope !== 'COMPANY' && !UUID.test(String(scopeId ?? ''))) fail('NOT_FOUND', scope === 'OUTLET' ? 'Sucursal no encontrada.' : 'Caja no encontrada.', 404);
    if (scope === 'OUTLET' && !(await prisma.posOutlet.findFirst({ where: { id: scopeId, companyId }, select: { id: true } }))) fail('NOT_FOUND', 'Sucursal no encontrada.', 404);
    if (scope === 'TERMINAL' && !(await prisma.posTerminal.findFirst({ where: { id: scopeId, companyId }, select: { id: true } }))) fail('NOT_FOUND', 'Caja no encontrada.', 404);
    return prisma.$transaction(async (tx) => {
      await commands.lock(tx, `receipt-template-assign:${companyId}:${documentType}`);
      const where = { companyId_documentType_scope_scopeId: { companyId, documentType, scope, scopeId } };
      const before = await tx.posReceiptTemplateAssignment.findUnique({ where });
      if (Number(input.revision ?? 0) !== (before?.revision ?? 0)) fail('VERSION_CONFLICT', 'La asignación cambió en otra sesión. Recarga antes de guardar.', 409);
      let row = null;
      if (input.templateId == null) { if (before) await tx.posReceiptTemplateAssignment.delete({ where }); }
      else {
        const t = await own(tx, companyId, input.templateId);
        if (t.status !== 'PUBLISHED') fail('TEMPLATE_NOT_PUBLISHED', 'Solo se asignan plantillas publicadas.', 409);
        if (t.documentType !== documentType) fail('VALIDATION_ERROR', 'La plantilla es de otro tipo de documento.', 400);
        const pinnedVersion = input.pinnedVersion == null ? null : Number(input.pinnedVersion);
        if (pinnedVersion !== null && !(await tx.posReceiptTemplateVersion.findFirst({ where: { templateId: t.id, version: pinnedVersion }, select: { id: true } }))) fail('NOT_FOUND', 'Versión no encontrada.', 404);
        const data = { templateId: t.id, pinnedVersion, updatedById: actorId };
        row = before ? await tx.posReceiptTemplateAssignment.update({ where, data: { ...data, revision: before.revision + 1 } }) : await tx.posReceiptTemplateAssignment.create({ data: { companyId, documentType, scope, scopeId, ...data } });
      }
      await commands.audit(tx, { companyId, actorId, entityType: 'PosReceiptTemplateAssignment', entityId: row?.id ?? before?.id ?? null, action: 'pos.receipt.template.assign', before, after: row, metadata: { documentType, scope, scopeId } });
      return row ?? { companyId, documentType, scope, scopeId, templateId: null, revision: 0 };
    });
  }

  /** The version each document type resolves to for a register: terminal > outlet > company > none (layout v1). */
  async function resolve({ companyId, outletId = null, terminalId = null, need = [], db = prisma }) {
    const rows = await db.posReceiptTemplateAssignment.findMany({ where: { companyId, OR: [{ scope: 'COMPANY' }, ...(outletId ? [{ scope: 'OUTLET', scopeId: outletId }] : []), ...(terminalId ? [{ scope: 'TERMINAL', scopeId: terminalId }] : [])] } });
    const out = {};
    for (const documentType of TEMPLATE_DOC_TYPES) {
      const a = SCOPES.map((s) => rows.find((r) => r.documentType === documentType && r.scope === s)).find(Boolean);
      if (!a) { out[documentType] = null; continue; }
      const t = await db.posReceiptTemplate.findFirst({ where: { id: a.templateId, companyId } });
      const v = t && await db.posReceiptTemplateVersion.findFirst({ where: { templateId: t.id, ...(a.pinnedVersion != null ? { version: a.pinnedVersion } : {}) }, orderBy: { version: 'desc' } });
      out[documentType] = v ? { templateId: t.id, name: t.name, version: v.version, sha256: v.sha256, scope: a.scope, body: v.body } : null;
    }
    // Recovery of absent historical versions: the register verifies each hash and inserts what it lacks (never activates it), so a restored copy can reprint old documents faithfully.
    // shortcut: the 60 newest versions (published or superseded) of this company; raise it or page it if a company keeps more printable history than that.
    const past = await db.posReceiptTemplateVersion.findMany({ where: { companyId }, orderBy: { publishedAt: 'desc' }, take: 60, include: { template: { select: { name: true } } } });
    // Specific versions a register's own documents reference but it lacks (older than the newest 60): company-scoped, content-addressed, at most 20 per request.
    const wanted = [...new Set((need ?? []).filter((x) => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)))].slice(0, 20).filter((x) => !past.some((v) => v.sha256 === x));
    if (wanted.length) past.push(...await db.posReceiptTemplateVersion.findMany({ where: { companyId, sha256: { in: wanted } }, include: { template: { select: { name: true } } } }));
    out.history = past.map((v) => ({ templateId: v.templateId, name: v.template.name, version: v.version, sha256: v.sha256, documentType: v.documentType, body: v.body }));
    return out;
  }

  /** Portable file of the draft or of a published version: name, description and body only. */
  async function exportFile({ companyId, id, version: v = null }) {
    const t = await own(prisma, companyId, id);
    const body = v == null ? t.draftBody : (await version({ companyId, id, version: v })).body;
    return exportTemplate({ name: t.name, description: t.description, body });
  }

  return { list, get, version, create, update, publish, archive, assign, resolve, exportFile, schema: TEMPLATE_SCHEMA };
}
