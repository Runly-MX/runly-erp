// Home 2.1 Q3: files attached to the Home composer, read deterministically and
// never stored. inspect() identifies a file by its real signature and returns
// what the Home can work with (sheets, document text, identifiers); images
// are never read here (no vision, no AI). compareSerials() checks identifiers
// against the active items the person can see, with the Inventory rule
// (trimmed, case-insensitive). The lookup only ever reaches permitted items,
// so a serial outside the person's areas is indistinguishable from one that
// does not exist: same category, same message, no counts, no ids.
import { Worker } from 'node:worker_threads';
import { readDocument } from '../ai/attachment-reader.js';
import { LIST_SELECT, toListRow } from '../capabilities/inventory-analytics.js';
import { scopeSql } from '../inventory-scope.js';
import { HomeQueryError } from './index.js';

export const ATTACHMENT_LIMITS = Object.freeze({
  fileBytes: 10 * 1024 * 1024,
  sheets: 10, rows: 5000, columns: 50, cells: 150_000, cellChars: 200,
  zipEntries: 3000, zipBytes: 150 * 1024 * 1024,
  workerMemoryMb: 256, workerMs: 20_000,
  documentChars: 200_000, pdfPages: 100, pdfMs: 30_000, identifiers: 500,
  compareValues: 10_000, valueChars: 500, identifierChars: 120,
});

const EXT = /\.([a-z0-9]{1,5})$/i;

// Real type from the first bytes; the extension must agree with it.
export function sniff(buffer, name) {
  const ext = (EXT.exec(String(name ?? ''))?.[1] ?? '').toLowerCase();
  const head = buffer.subarray(0, 16);
  const is = (...bytes) => bytes.every((b, i) => head[i] === b);
  let kind = null;
  if (is(0x50, 0x4b, 0x03, 0x04)) kind = ext === 'xlsx' ? 'xlsx' : ext === 'docx' ? 'docx' : null;
  else if (buffer.subarray(0, 1024).includes(Buffer.from('%PDF-'))) kind = ext === 'pdf' ? 'pdf' : null;
  else if (is(0x89, 0x50, 0x4e, 0x47) || is(0xff, 0xd8, 0xff) || (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP')
    || /^ftyp(heic|heix|mif1|hevc)/.test(head.toString('latin1', 4, 12))) kind = ['png', 'jpg', 'jpeg', 'webp', 'heic'].includes(ext) ? 'image' : null;
  else if (['csv', 'txt', 'md'].includes(ext) && !buffer.subarray(0, 8192).includes(0)) kind = ext === 'csv' ? 'csv' : 'text';
  if (!kind) throw new HomeQueryError(`«${name}» no coincide con un formato admitido (Excel, CSV, PDF, Word, texto o imagen).`, 400);
  return kind;
}

function runSheetWorker(buffer, kind, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new HomeQueryError('Solicitud cancelada.', 499));
    const worker = new Worker(new URL('./attachment-sheet-worker.js', import.meta.url), {
      workerData: { buffer, kind, limits: ATTACHMENT_LIMITS },
      resourceLimits: { maxOldGenerationSizeMb: ATTACHMENT_LIMITS.workerMemoryMb, maxYoungGenerationSizeMb: 32 },
    });
    // Settles only when the thread has really exited, so the caller's concurrency slot is freed when the resources are.
    let outcome = null;
    const done = (fn) => (value) => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); outcome ??= () => fn(value); void worker.terminate(); };
    const onAbort = done(() => reject(new HomeQueryError('Solicitud cancelada.', 499)));
    const timer = setTimeout(done(() => reject(new HomeQueryError('El archivo tardó demasiado en leerse.', 422))), ATTACHMENT_LIMITS.workerMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.once('exit', () => (outcome ?? (() => reject(new HomeQueryError('El archivo es demasiado grande o complejo para leerlo aquí.', 422))))());
    worker.once('message', done((out) => (out.error !== undefined ? reject(new HomeQueryError(out.error ?? 'No se pudo leer el archivo. Comprueba que no esté dañado ni protegido con contraseña.', 422)) : resolve(out))));
    worker.once('error', done(() => reject(new HomeQueryError('El archivo es demasiado grande o complejo para leerlo aquí.', 422))));
  });
}

// Tokens that look like identifiers (at least 5 characters with a digit), in order, unique.
export function extractIdentifiers(text, max = ATTACHMENT_LIMITS.identifiers) {
  const out = new Map();
  for (const raw of String(text).match(/[A-Za-z0-9][A-Za-z0-9\-_/.]{3,79}/g) ?? []) {
    const token = raw.replace(/[.\-_/]+$/, '');
    if (token.length < 5 || !/\d/.test(token)) continue;
    const key = token.toLowerCase();
    if (!out.has(key)) out.set(key, token);
    if (out.size >= max) break;
  }
  return [...out.values()];
}

// What the Home shows about a PDF: how it reads (digital / scanned / mixed), what was read of how many pages (a limit is
// said, never silent) and each page with its status. Tables are approximate reconstructions and say so.
const pdfFields = (pdf) => ({
  docKind: pdf.docKind, pageCount: pdf.totalPages, pagesRead: pdf.pagesRead,
  pages: pdf.pages.map((p) => ({ page: p.page, status: p.status, columns: p.columns, rotated: p.rotated, tables: p.tables, text: p.text })),
});

// -> { kind: 'sheet', sheets, moreSheets } | { kind: 'document', text, truncated, identifiers, scanned } | { kind: 'image' }
export async function inspectAttachment({ buffer, name, signal }) {
  if (!buffer?.length) throw new HomeQueryError(`«${name}» está vacío.`, 400);
  if (buffer.length > ATTACHMENT_LIMITS.fileBytes) throw new HomeQueryError(`«${name}» supera el límite de 10 MB.`, 413);
  const kind = sniff(buffer, name);
  if (kind === 'xlsx' || kind === 'csv') return { kind: 'sheet', ...(await runSheetWorker(buffer, kind, signal)) };
  if (kind === 'image') return { kind: 'image' };
  let text = '';
  let truncated = false;
  let pdf = null;
  if (kind === 'text') {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buffer); } catch { text = new TextDecoder('windows-1252').decode(buffer); }
    truncated = text.length > ATTACHMENT_LIMITS.documentChars;
  } else {
    const out = await readDocument(buffer, kind, { maxPages: ATTACHMENT_LIMITS.pdfPages, maxChars: ATTACHMENT_LIMITS.documentChars, timeoutMs: ATTACHMENT_LIMITS.pdfMs, signal }).catch(() => { if (signal?.aborted) throw new HomeQueryError('Solicitud cancelada.', 499); throw new HomeQueryError(`No se pudo leer «${name}». Comprueba que no esté dañado ni protegido con contraseña.`, 422); });
    if (out.pages) pdf = out;
    if (out.empty) return { kind: 'document', format: kind, text: '', truncated: false, identifiers: [], scanned: kind === 'pdf', ...(pdf && pdfFields(pdf)) };
    ({ text, truncated } = out);
  }
  text = text.slice(0, ATTACHMENT_LIMITS.documentChars);
  // The PDF's own pages (reading order, per-page status, rebuilt tables) travel with the text; identifiers come from all of it.
  const body = pdf ? pdf.pages.map((p) => p.text).join('\n') : text;
  return { kind: 'document', format: kind, text, truncated, identifiers: extractIdentifiers(body), scanned: pdf ? pdf.docKind === 'scanned' : false, ...(pdf && pdfFields(pdf)) };
}

const normKey = (v) => String(v).trim().toLowerCase();

// values: [{ row, value }] -> { total, counts, rows: [{ row, value, result, firstRow?, items? }] }
// One category per row, so the indicators always add up to the total.
export async function compareSerials(prisma, { companyId, scope, values }) {
  if (!Array.isArray(values) || !values.length) throw new HomeQueryError('No hay valores para comparar.', 400);
  if (values.length > ATTACHMENT_LIMITS.compareValues) throw new HomeQueryError(`Compara como máximo ${ATTACHMENT_LIMITS.compareValues.toLocaleString('es-MX')} valores a la vez.`, 400);
  const rows = values.map((v, i) => {
    const row = Number.isInteger(v?.row) && v.row > 0 ? v.row : i + 1;
    const value = String(v?.value ?? '').slice(0, ATTACHMENT_LIMITS.valueChars);
    return { row, value };
  });
  const first = new Map();
  for (const r of rows) {
    const trimmed = r.value.trim();
    if (!trimmed) r.result = 'empty';
    // eslint-disable-next-line no-control-regex
    else if (trimmed.length > ATTACHMENT_LIMITS.identifierChars || /[\u0000-\u001f\u007f]/.test(trimmed)) r.result = 'invalid';
    else if (first.has(normKey(trimmed))) { r.result = 'duplicate'; r.firstRow = first.get(normKey(trimmed)); }
    else first.set(normKey(trimmed), r.row);
  }
  const keys = [...first.keys()];
  const byKey = new Map();
  for (let i = 0; i < keys.length; i += 1000) {
    const chunk = keys.slice(i, i + 1000);
    const hits = await prisma.$queryRaw`
      SELECT id, lower(btrim(serial_number)) AS key FROM inv_item
      WHERE company_id = ${companyId}::uuid AND enabled = true AND lower(btrim(serial_number)) = ANY(${chunk}::text[]) AND ${scopeSql(scope)}`;
    for (const h of hits) byKey.set(h.key, [...(byKey.get(h.key) ?? []), h.id]);
  }
  const ids = [...byKey.values()].flat();
  const details = new Map();
  for (let i = 0; i < ids.length; i += 1000) {
    const found = await prisma.invItem.findMany({ where: { companyId, id: { in: ids.slice(i, i + 1000) } }, select: LIST_SELECT });
    for (const item of found) details.set(item.id, toListRow(item));
  }
  for (const r of rows) {
    if (r.result) continue;
    const items = (byKey.get(normKey(r.value)) ?? []).map((id) => details.get(id)).filter(Boolean);
    r.result = items.length === 0 ? 'not_found' : items.length === 1 ? 'found' : 'multiple';
    if (items.length) r.items = items;
  }
  const counts = { found: 0, multiple: 0, not_found: 0, duplicate: 0, empty: 0, invalid: 0 };
  for (const r of rows) counts[r.result] += 1;
  return { total: rows.length, counts, rows };
}

export const RESULT_LABELS = {
  found: 'Encontrado', multiple: 'Varios activos', not_found: 'No encontrado en tus áreas',
  duplicate: 'Repetido en el archivo', empty: 'Vacío', invalid: 'No válido',
};

// Comparison -> export table (text cells: identifiers keep leading zeros and never become formulas).
export function comparisonTable(comparison, only = null) {
  const headers = ['Fila', 'Valor en el archivo', 'Resultado', 'Activo', 'Número de activo', 'Número de serie', 'Marca', 'Ubicación', 'Área', 'Estado administrativo'];
  const rows = [];
  for (const r of comparison.rows) {
    if (only && r.result !== only) continue;
    const label = r.result === 'duplicate' ? `${RESULT_LABELS.duplicate} (fila ${r.firstRow})` : RESULT_LABELS[r.result];
    const items = r.items?.length ? r.items : [null];
    for (const it of items) rows.push([r.row, r.value, label, it?.name ?? '', it?.assetTag ?? '', it?.serialNumber ?? '', it?.brand ?? '', it?.location ?? '', it?.area ?? '', it?.adminStatus ?? '']);
  }
  return { headers, rows, numeric: new Set([0]) };
}
