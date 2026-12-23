// Files linked to records of any module (spec: docs/superpowers/specs/2026-12-10-file-record-links-design.md).
// Records are found and checked through the global record search, under the caller's own permissions: a link is only
// created for a record the caller can see, and is only shown to readers holding that provider's permission.
import { identifierMatch } from "@runly/core";
import { SEARCH_PROVIDERS } from "../search/index.js";
import { runSearch } from "../search/run-search.js";
import { createCustomProviders } from "../search/custom-module-providers.js";
import { ContentError } from "./service.js";
import { createFileVisibility } from "../files/visibility.js";

const MAX_IDENTIFIERS = 6;
const MAX_SUGGESTIONS = 12;
// Sources that are not records to link a file to.
const NOT_RECORDS = new Set(["files", "help"]);
const TOKEN = /[A-Za-z0-9][A-Za-z0-9._/-]*[A-Za-z0-9]/g;
const DATE = /^\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}$/;

// Identifier-looking values from recognized text and decoded codes: codes first, then the longest tokens with a digit
// that are either letters+digits ("5CD1234XYZ", "ABC-123") or long numbers (serials, folios). Dates and years never count.
export function extractIdentifiers(pages = []) {
  const out = new Map();
  const add = (raw) => {
    const value = String(raw ?? "").trim();
    const key = value.toLowerCase();
    if (value && value.length <= 64 && !out.has(key)) out.set(key, value);
  };
  for (const page of pages) for (const code of page.codes ?? []) add(code.value);
  const tokens = pages.flatMap((page) => String(page.text ?? "").match(TOKEN) ?? [])
    .filter((t) => t.length >= 4 && t.length <= 40 && /\d/.test(t) && !DATE.test(t)
      && (/[a-z]/i.test(t) ? t.replace(/[^A-Za-z0-9]/g, "").length >= 4 : t.replace(/\D/g, "").length >= 6));
  for (const t of [...new Set(tokens)].sort((a, b) => b.length - a.length)) add(t);
  return [...out.values()].slice(0, MAX_IDENTIFIERS);
}

export function createRecordLinks({ prisma, authorized, result, customProviders = createCustomProviders({ prisma }), visibility = createFileVisibility({ prisma }) }) {
  async function searchRecords(ctx, q, { sources = null, limit = 5 } = {}) {
    const extra = await customProviders(ctx.companyId).catch(() => []);
    const providers = [...SEARCH_PROVIDERS, ...extra];
    const permissionOf = new Map(providers.map((p) => [p.source, p.permission]));
    const response = await runSearch({ prisma, providers, tenant: ctx, actorId: ctx.profileId, q, moduleKey: null, limit, sources, suggest: async () => [] });
    return response.groups.filter((g) => !NOT_RECORDS.has(g.source))
      .flatMap((g) => g.items.map((item) => ({ ...item, source: g.source, moduleKey: g.moduleKey, group: g.label, permission: permissionOf.get(g.source) ?? null })));
  }
  const visible = (ctx, link) => ctx.isAdmin || !link.permission || ctx.permissionSet?.has(link.permission);
  const audit = (ctx, action, metadata) => prisma.auditLog.create({ data: { actorId: ctx.profileId, companyId: ctx.companyId, moduleKey: "runly.files", action: `content.${action}`, metadata } });

  async function rows(file) {
    return prisma.$queryRaw`SELECT id,source,module_key AS "moduleKey",record_id AS "recordId",title,subtitle,target,permission,created_at AS "createdAt"
      FROM runly_content.record_link WHERE file_id=${file.id}::uuid AND company_id=${file.entityId}::uuid ORDER BY created_at`;
  }

  async function list(args) {
    const file = await authorized(args);
    return (await rows(file)).filter((link) => visible(args.activeContext, link)).map(({ permission, ...link }) => link);
  }

  async function suggest(args) {
    const file = await authorized(args);
    const content = await result(args);
    const ids = extractIdentifiers(content.pages ?? []);
    if (!ids.length) return { identifiers: [], items: [] };
    const linked = new Set((await rows(file)).map((l) => `${l.source}:${l.recordId}`));
    const seen = new Set();
    const items = [];
    const found = await Promise.all(ids.map((id) => searchRecords(args.activeContext, id).catch(() => [])));
    found.forEach((hits, i) => {
      for (const item of hits) {
        const key = `${item.source}:${item.id}`;
        if (linked.has(key) || seen.has(key) || !identifierMatch([item.title, item.subtitle, item.badge].filter(Boolean).join(" "), ids[i])) continue;
        seen.add(key);
        items.push({ id: item.id, source: item.source, moduleKey: item.moduleKey, group: item.group, title: item.title, subtitle: item.subtitle ?? null, target: item.target, identifier: ids[i] });
      }
    });
    return { identifiers: ids, items: items.slice(0, MAX_SUGGESTIONS) };
  }

  // The client names the record (source + id + the text it was found with); title, target and permission come from the
  // server's own search, so a record the caller cannot see is never linked.
  async function link(args, { source, recordId, q }) {
    const file = await authorized(args);
    const ctx = args.activeContext;
    const record = (await searchRecords(ctx, q, { sources: [source], limit: 10 })).find((item) => String(item.id) === String(recordId));
    if (!record) throw new ContentError("No se encontró el registro o no tienes acceso a él.", 404);
    const [row] = await prisma.$queryRaw`INSERT INTO runly_content.record_link (company_id,file_id,source,module_key,record_id,title,subtitle,target,permission,created_by_id)
      VALUES (${file.entityId}::uuid,${file.id}::uuid,${record.source},${record.moduleKey},${String(record.id)},${String(record.title ?? "Registro")},
        ${record.subtitle ?? null},${record.target},${record.permission},${ctx.profileId}::uuid)
      ON CONFLICT (file_id,source,record_id) DO UPDATE SET title=EXCLUDED.title,subtitle=EXCLUDED.subtitle,target=EXCLUDED.target
      RETURNING id,source,module_key AS "moduleKey",record_id AS "recordId",title,subtitle,target,created_at AS "createdAt"`;
    await audit(ctx, "link", { fileId: file.id, source: record.source, recordId: String(record.id) });
    return row;
  }

  async function unlink(args, linkId) {
    const file = await authorized(args);
    const removed = await prisma.$executeRaw`DELETE FROM runly_content.record_link WHERE id=${linkId}::uuid AND file_id=${file.id}::uuid AND company_id=${file.entityId}::uuid`;
    if (!removed) throw new ContentError("Vínculo no encontrado.", 404);
    await audit(args.activeContext, "unlink", { fileId: file.id, linkId });
    return { removed: true };
  }

  // The record side: files linked to one record, for the attachments panel of any module. Each link keeps its provider
  // permission and every file passes the reader's files visibility; what the reader cannot open is never listed.
  async function filesFor(ctx, recordId) {
    const links = await prisma.$queryRaw`SELECT file_id AS id, permission FROM runly_content.record_link
      WHERE company_id=${ctx.companyId}::uuid AND record_id=${String(recordId)} ORDER BY created_at LIMIT 200`;
    const ids = links.filter((l) => visible(ctx, l)).map((l) => l.id);
    if (!ids.length) return [];
    const readable = await visibility.listWhere({ admin: Boolean(ctx.isAdmin), profileId: ctx.profileId, companyId: ctx.companyId, permissions: ctx.permissionSet });
    const rows = await prisma.fileAsset.findMany({
      where: { id: { in: ids }, entityId: ctx.companyId, enabled: true, AND: [readable] },
      select: { id: true, originalName: true, mimeType: true, sizeBytes: true, createdAt: true },
    });
    return rows.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  }

  return { list, suggest, link, unlink, filesFor, extractIdentifiers };
}
