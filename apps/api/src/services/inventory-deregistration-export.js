// Excel export of the bitácora de bajas: one row per baja with everything known
// about the asset and its authorization trail, plus the photos embedded in the
// cell (not links). Photos are shrunk with sharp so the file stays small.
import { InventoryServiceError } from './inventory-guards.js';

const REASONS = { obsolescence: 'Obsolescencia', damage: 'Daño', loss: 'Pérdida', theft: 'Robo', sale: 'Venta', donation: 'Donación', destruction: 'Destrucción', other: 'Otro' };
const reasonLabel = (value) => REASONS[value] ?? value ?? '';

const PAGE = 200;
const MAX_ROWS = 1000;
const MAX_ROWS_WITH_IMAGES = 400;
const MAX_IMAGES = 3;
const THUMB = 240; // px; row height follows it
const CONCURRENCY = 6;

const day = (v) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : '');
const stamp = (v) => (v ? new Date(v).toLocaleString('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'medium', timeStyle: 'short' }) : '');
const person = (e) => (e ? [e.firstName, e.lastName].filter(Boolean).join(' ') : '');

async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (next < list.length) { const i = next++; out[i] = await fn(list[i]); }
  }));
  return out;
}

export function createInventoryDeregistrationExport({ prisma, supabaseAdmin = null, report }) {
  async function thumbnail(file) {
    if (!supabaseAdmin?.storage) return null;
    try {
      const { data, error } = await supabaseAdmin.storage.from(file.bucket).download(file.objectKey);
      if (error || !data) return null;
      const { default: sharp } = await import('sharp');
      return await sharp(Buffer.from(await data.arrayBuffer()), { failOn: 'none' }).rotate()
        .resize(THUMB, THUMB, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer();
    } catch { return null; } // an unreadable photo never fails the export
  }

  // filters: same as the bitácora list; images: embed up to MAX_IMAGES photos per asset.
  async function exportXlsx(companyId, filters = {}, scope = null, { images = true } = {}) {
    const rows = [];
    let total = 0;
    for (let page = 1; ; page += 1) {
      const res = await report.list(companyId, { ...filters, page, pageSize: PAGE }, scope);
      total = res.total;
      const limit = images ? MAX_ROWS_WITH_IMAGES : MAX_ROWS;
      if (total > limit) throw new InventoryServiceError(`Son ${total} bajas; el máximo por exportación${images ? ' con fotos' : ''} es ${limit}. Filtra por fecha o motivo${images ? ' o exporta sin fotos' : ''}.`, 400);
      rows.push(...res.data);
      if (rows.length >= total || !res.data.length) break;
    }
    if (!rows.length) throw new InventoryServiceError('No hay bajas que exportar con esos filtros.', 404);

    const items = await prisma.invItem.findMany({
      where: { companyId, id: { in: [...new Set(rows.map((r) => r.itemId))] } },
      select: {
        id: true, folio: true, description: true, notes: true, partNumber: true, model: true, vendorName: true, invoiceNumber: true,
        purchaseDate: true, warrantyExpiry: true, registeredAt: true, itemType: true,
        brand: { select: { name: true } }, location: { select: { name: true } }, area: { select: { name: true } },
        assignedTo: { select: { firstName: true, lastName: true } },
        files: { select: { isCover: true, sortOrder: true, fileAsset: { select: { bucket: true, objectKey: true, mimeType: true, enabled: true } } } },
      },
    });
    const byId = new Map(items.map((i) => [i.id, i]));
    const photosOf = (id) => (byId.get(id)?.files ?? [])
      .filter((f) => f.fileAsset?.enabled && f.fileAsset.mimeType?.startsWith('image/'))
      .sort((a, b) => Number(b.isCover) - Number(a.isCover) || a.sortOrder - b.sortOrder)
      .map((f) => f.fileAsset);

    const { default: ExcelJS } = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Bajas', { views: [{ state: 'frozen', ySplit: 1, xSplit: 4 }] });
    const columns = [
      ['Fecha de baja', 14, (r) => day(r.effectiveDate)],
      ['Folio del activo', 20, (r, i) => i?.folio ?? ''],
      ['N.º de activo', 16, (r) => r.assetTag ?? ''],
      ['Nombre', 32, (r) => r.name],
      ['Tipo', 18, (r) => r.category ?? ''],
      ['Marca', 16, (r, i) => i?.brand?.name ?? ''],
      ['Modelo', 20, (r, i) => i?.model ?? ''],
      ['No. serie', 22, (r) => r.serialNumber ?? ''],
      ['N.º de parte', 18, (r, i) => i?.partNumber ?? ''],
      ['Área', 20, (r, i) => i?.area?.name ?? ''],
      ['Ubicación', 20, (r, i) => i?.location?.name ?? ''],
      ['Último responsable', 24, (r, i) => person(i?.assignedTo)],
      ['Descripción', 36, (r, i) => i?.description ?? ''],
      ['Notas', 36, (r, i) => i?.notes ?? ''],
      ['Proveedor', 22, (r, i) => i?.vendorName ?? ''],
      ['Factura', 16, (r, i) => i?.invoiceNumber ?? ''],
      ['Fecha de compra', 14, (r, i) => day(i?.purchaseDate)],
      ['Garantía hasta', 14, (r, i) => day(i?.warrantyExpiry)],
      ['Fecha de alta', 14, (r, i) => day(i?.registeredAt)],
      ['Motivo de la baja', 20, (r) => reasonLabel(r.reason)],
      ['Situación', 14, (r) => (r.reverted ? 'Revertida' : 'Vigente')],
      ['Propuesta por', 24, (r) => r.proposedBy ?? (r.migrated ? 'Migrada' : '')],
      ['Fecha de propuesta', 20, (r) => stamp(r.proposedAt)],
      ['Comentario de la propuesta', 36, (r) => r.proposalComment ?? ''],
      ['Autorizada por', 24, (r) => r.authorizedBy ?? ''],
      ['Fecha de autorización', 20, (r) => stamp(r.authorizedAt)],
      ['Comentario de autorización', 36, (r) => r.comment ?? ''],
      ['Acta', 16, (r) => r.act?.folio ?? ''],
      ['Activos en el lote', 12, (r) => r.act?.itemCount ?? r.batchSize ?? 1],
      ['Fotos del activo', 10, (r) => photosOf(r.itemId).length],
    ];
    const imageStart = columns.length; // zero based column of "Foto 1"
    sheet.columns = [...columns.map(([header, width]) => ({ header, width })),
      ...(images ? Array.from({ length: MAX_IMAGES }, (_, n) => ({ header: `Foto ${n + 1}`, width: Math.round(THUMB / 7) })) : [])];
    sheet.getRow(1).font = { bold: true };
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };

    const thumbs = images ? await mapLimit(rows, CONCURRENCY, (r) => mapLimit(photosOf(r.itemId).slice(0, MAX_IMAGES), 3, thumbnail)) : [];
    rows.forEach((r, index) => {
      const row = sheet.addRow(columns.map(([, , get]) => get(r, byId.get(r.itemId))));
      row.alignment = { vertical: 'top', wrapText: true };
      if (!images) return;
      const shots = (thumbs[index] ?? []).filter(Boolean);
      if (shots.length) row.height = THUMB * 0.75 + 6; // points
      shots.forEach((buffer, n) => {
        const id = workbook.addImage({ buffer, extension: 'jpeg' });
        sheet.addImage(id, { tl: { col: imageStart + n + 0.05, row: row.number - 1 + 0.05 }, ext: { width: THUMB * 0.9, height: THUMB * 0.9 }, editAs: 'oneCell' });
      });
    });

    const summary = workbook.addWorksheet('Resumen');
    summary.columns = [{ header: 'Motivo', width: 28 }, { header: 'Bajas', width: 10 }];
    summary.getRow(1).font = { bold: true };
    const counts = new Map();
    for (const r of rows) counts.set(reasonLabel(r.reason) || 'Sin motivo', (counts.get(reasonLabel(r.reason) || 'Sin motivo') ?? 0) + 1);
    [...counts].sort((a, b) => b[1] - a[1]).forEach(([label, n]) => summary.addRow([label, n]));
    summary.addRow(['Total', rows.length]).font = { bold: true };

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const stampName = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Mexico_City' });
    return { buffer, total: rows.length, filename: `bajas-${stampName}.xlsx`, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  }

  return { exportXlsx };
}
