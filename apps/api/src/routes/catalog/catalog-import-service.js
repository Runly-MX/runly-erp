// Catalog import/export (Commerce Pro). Products are matched by SKU. `preview` never writes; `apply` re-validates the
// same file, refuses a file that already has errors unless skipErrors is set, runs in chunks inside transactions, writes
// through the existing cost/meta services (append-only cost history, audit) and is idempotent per file hash.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import { Prisma } from '@prisma/client';
import { decimal } from '../pos/pos-contracts.js';
import { PosServiceError, writeAudit } from '../pos/service-helpers.js';
import { createPosCostService } from '../pos/pos-cost-service.js';

const { sql } = Prisma;
export const MAX_ROWS = 5000;
const CHUNK = 500;
const UNITS = ['PIECE', 'KG', 'L', 'M'];
const bad = (m, s = 400) => new PosServiceError(m, s);

// canonical key -> accepted header names (lowercase, accents stripped)
const COLUMNS = {
  sku: ['sku', 'codigo', 'clave'], name: ['nombre', 'name', 'producto'], barcode: ['codigo de barras', 'barcode', 'codigo_barras'],
  price: ['precio', 'price'], category: ['categoria', 'category'], brand: ['marca', 'brand'], minStock: ['stock minimo', 'stock_minimo', 'min stock'],
  unit: ['unidad', 'unit'], cost: ['costo', 'cost'],
};
export const TEMPLATE_HEADERS = ['SKU', 'Nombre', 'Codigo de barras', 'Precio', 'Categoria', 'Marca', 'Stock minimo', 'Unidad', 'Costo'];
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const text = (v) => {
  if (v == null) return '';
  if (typeof v === 'object') return String(v.text ?? v.result ?? '').trim();
  return String(v).trim();
};
const slugify = (s) => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'producto';

// Spreadsheet formula neutralization for exported text cells.
const safe = (v) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

async function readRows(buffer, filename) {
  const wb = new ExcelJS.Workbook();
  const isCsv = /\.csv$/i.test(filename ?? '');
  try {
    if (isCsv) await wb.csv.read(Readable.from([buffer]));
    else await wb.xlsx.load(buffer);
  } catch { throw bad('No se pudo leer el archivo. Usa la plantilla en CSV o XLSX.'); }
  const ws = wb.worksheets[0];
  if (!ws) throw bad('El archivo esta vacio.');
  const header = {};
  ws.getRow(1).eachCell({ includeEmpty: false }, (cell, col) => {
    const key = Object.keys(COLUMNS).find((k) => COLUMNS[k].includes(norm(text(cell.value))));
    if (key) header[key] = col;
  });
  if (!header.sku || !header.name) throw bad('Faltan las columnas obligatorias SKU y Nombre.');
  if (ws.rowCount - 1 > MAX_ROWS) throw bad(`El archivo supera ${MAX_ROWS} filas. Dividelo en partes.`);
  const rows = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const raw = {};
    for (const [k, col] of Object.entries(header)) raw[k] = text(row.getCell(col).value);
    if (Object.values(raw).every((v) => !v)) continue;
    rows.push({ line: r, raw });
  }
  return { rows, columns: Object.keys(header) };
}

function parseDecimal(v, { max = 1e10, places }) {
  let d;
  try { d = decimal(v.replace(',', '.')); } catch { return null; }
  return d.isFinite() && d.gte(0) && d.lt(max) && d.decimalPlaces() <= places ? d : null;
}

export function createCatalogImportService({ prisma }) {
  async function analyze(companyId, buffer, filename, { allowCost }) {
    const { rows, columns } = await readRows(buffer, filename);
    if (columns.includes('cost') && !allowCost) throw bad('La columna Costo requiere permiso de administracion de costos.', 403);
    const [cats, existing, barcodes] = await Promise.all([
      prisma.catalogCategory.findMany({ where: { companyId }, select: { id: true, name: true } }),
      prisma.catalogProduct.findMany({ where: { companyId, enabled: true, sku: { not: null } }, select: { id: true, sku: true, name: true, barcode: true, price: true, categoryId: true, brand: true, minStock: true, quantityUnit: true } }),
      prisma.catalogProduct.findMany({ where: { companyId, enabled: true, barcode: { not: null } }, select: { id: true, barcode: true } }),
    ]);
    const catByName = new Map(cats.map((c) => [norm(c.name), c.id]));
    const bySku = new Map(existing.map((p) => [norm(p.sku), p]));
    const barcodeOwner = new Map(barcodes.map((p) => [p.barcode, p.id]));
    const seenSku = new Map(), seenBarcode = new Map();
    const out = rows.map(({ line, raw }) => {
      const errors = [], v = {};
      const sku = raw.sku, key = norm(sku);
      if (!sku) errors.push('SKU requerido');
      else if (seenSku.has(key)) errors.push(`SKU duplicado en el archivo (fila ${seenSku.get(key)})`);
      else seenSku.set(key, line);
      if (!raw.name) errors.push('Nombre requerido'); else if (raw.name.length > 200) errors.push('Nombre mayor a 200 caracteres');
      v.sku = sku; v.name = raw.name;
      const current = bySku.get(key) ?? null;
      if (raw.barcode) {
        if (seenBarcode.has(raw.barcode)) errors.push(`Codigo de barras repetido en el archivo (fila ${seenBarcode.get(raw.barcode)})`);
        else seenBarcode.set(raw.barcode, line);
        const owner = barcodeOwner.get(raw.barcode);
        if (owner && owner !== current?.id) errors.push('Codigo de barras ya pertenece a otro producto');
        v.barcode = raw.barcode;
      }
      if ('price' in raw && raw.price !== '') {
        const p = parseDecimal(raw.price, { max: 1e8, places: 4 });
        if (!p) errors.push('Precio invalido'); else v.price = p.toFixed(4);
      } else if (!current) errors.push('Precio requerido para productos nuevos');
      if (raw.category) { const id = catByName.get(norm(raw.category)); if (!id) errors.push(`Categoria inexistente: ${raw.category}`); else v.categoryId = id; }
      if (raw.brand) v.brand = raw.brand.slice(0, 80);
      if (raw.minStock) { const m = parseDecimal(raw.minStock, { places: 3 }); if (!m) errors.push('Stock minimo invalido'); else v.minStock = m.toFixed(3); }
      if (raw.unit) {
        const u = raw.unit.toUpperCase();
        if (!UNITS.includes(u)) errors.push(`Unidad invalida (${UNITS.join(', ')})`);
        else if (current && current.quantityUnit !== u) errors.push('La unidad no puede cambiar en un producto existente');
        else v.unit = u;
      }
      if (raw.cost) { const c = parseDecimal(raw.cost, { places: 4 }); if (!c) errors.push('Costo invalido'); else v.cost = c.toFixed(4); }
      let action = 'ERROR';
      if (!errors.length) {
        if (!current) action = 'CREATE';
        else {
          const changed = (v.name !== current.name) || (v.barcode !== undefined && v.barcode !== current.barcode) || (v.price !== undefined && !decimal(v.price).eq(current.price.toString()))
            || (v.categoryId !== undefined && v.categoryId !== current.categoryId) || (v.brand !== undefined && v.brand !== current.brand)
            || (v.minStock !== undefined && (current.minStock == null || !decimal(v.minStock).eq(current.minStock.toString()))) || v.cost !== undefined;
          action = changed ? 'UPDATE' : 'UNCHANGED';
        }
      }
      return { line, action, errors, sku, name: raw.name, values: v, productId: current?.id ?? null };
    });
    return { rows: out, columns };
  }

  const summarize = (rows) => rows.reduce((a, r) => ({ ...a, [r.action]: (a[r.action] ?? 0) + 1 }), { CREATE: 0, UPDATE: 0, UNCHANGED: 0, ERROR: 0 });
  const hash = (companyId, buffer) => createHash('sha256').update(companyId).update(buffer).digest('hex');

  async function preview(companyId, buffer, filename, opts) {
    const { rows } = await analyze(companyId, buffer, filename, opts);
    return { fileHash: hash(companyId, buffer), summary: summarize(rows), rows: rows.slice(0, 1000).map(({ values, ...r }) => r), truncated: rows.length > 1000 };
  }

  async function apply(companyId, actorId, buffer, filename, { skipErrors = false, allowCost }) {
    const fileHash = hash(companyId, buffer);
    const done = await prisma.auditLog.findFirst({ where: { moduleKey: 'runly.pos', action: 'CATALOG_IMPORT', AND: [{ metadata: { path: ['fileHash'], equals: fileHash } }, { metadata: { path: ['companyId'], equals: companyId } }] }, select: { after: true } });
    if (done) return { ...done.after, replay: true };
    const { rows } = await analyze(companyId, buffer, filename, { allowCost });
    const summary = summarize(rows);
    if (summary.ERROR && !skipErrors) throw bad(`El archivo tiene ${summary.ERROR} filas con errores. Corrigelas o confirma omitirlas.`, 409);
    const work = rows.filter((r) => r.action === 'CREATE' || r.action === 'UPDATE');
    const slugs = new Set((await prisma.catalogProduct.findMany({ where: { companyId }, select: { slug: true } })).map((p) => p.slug));
    for (let i = 0; i < work.length; i += CHUNK) {
      await prisma.$transaction(async (tx) => {
        const ccosts = createPosCostService({ prisma: tx });
        for (const r of work.slice(i, i + CHUNK)) {
          const v = r.values;
          let id = r.productId;
          if (r.action === 'CREATE') {
            let slug = slugify(v.name), n = 2; const base = slug;
            while (slugs.has(slug)) slug = `${base}-${n++}`;
            slugs.add(slug);
            const [p] = await tx.$queryRaw(sql`
              INSERT INTO catalog_product (id, company_id, category_id, name, slug, sku, barcode, price, currency, quantity_unit, brand, min_stock, updated_at)
              VALUES (uuidv7(), ${companyId}::uuid, ${v.categoryId ?? null}::uuid, ${v.name}, ${slug}, ${v.sku}, ${v.barcode ?? null}, ${v.price}::numeric,
                COALESCE((SELECT currency FROM pos_settings WHERE company_id = ${companyId}::uuid), 'USD'), ${v.unit ?? 'PIECE'}, ${v.brand ?? null}, ${v.minStock ?? null}::numeric, now())
              RETURNING id`);
            id = p.id;
          } else {
            await tx.$executeRaw(sql`UPDATE catalog_product SET name = ${v.name},
              barcode = COALESCE(${v.barcode ?? null}, barcode), price = COALESCE(${v.price ?? null}::numeric, price),
              category_id = COALESCE(${v.categoryId ?? null}::uuid, category_id), brand = COALESCE(${v.brand ?? null}, brand),
              min_stock = COALESCE(${v.minStock ?? null}::numeric, min_stock), updated_at = now()
              WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid`);
          }
          if (v.cost !== undefined) await ccosts.setCost(companyId, actorId, id, { unitCost: v.cost, note: 'Importacion de catalogo' });
        }
      });
    }
    const result = { created: summary.CREATE, updated: summary.UPDATE, unchanged: summary.UNCHANGED, skipped: summary.ERROR, errors: rows.filter((r) => r.action === 'ERROR').slice(0, 200).map(({ line, sku, errors }) => ({ line, sku, errors })) };
    await writeAudit(prisma, { actorId, entityType: 'catalog_import', entityId: null, action: 'CATALOG_IMPORT', after: result, metadata: { companyId, fileHash, filename: String(filename ?? '').slice(0, 120) } });
    return result;
  }

  // Export in the same shape as the template so a download can be edited and re-imported.
  async function exportRows(companyId, { includeCost }) {
    const prods = await prisma.$queryRaw(sql`
      SELECT p.sku, p.name, p.barcode, p.price::text AS price, c.name AS category, p.brand, p.min_stock::text AS min_stock, p.quantity_unit AS unit, k.unit_cost::text AS cost
      FROM catalog_product p LEFT JOIN catalog_category c ON c.id = p.category_id
      LEFT JOIN LATERAL (SELECT unit_cost FROM catalog_product_cost x WHERE x.company_id = p.company_id AND x.product_id = p.id AND x.variant_id IS NULL AND x.outlet_id IS NULL AND x.effective_from <= now() ORDER BY x.effective_from DESC, x.created_at DESC LIMIT 1) k ON true
      WHERE p.company_id = ${companyId}::uuid AND p.enabled ORDER BY p.name, p.id LIMIT ${MAX_ROWS + 1}`);
    const truncated = prods.length > MAX_ROWS;
    return { truncated, headers: includeCost ? TEMPLATE_HEADERS : TEMPLATE_HEADERS.slice(0, -1),
      rows: prods.slice(0, MAX_ROWS).map((p) => { const r = [p.sku, p.name, p.barcode, p.price, p.category, p.brand, p.min_stock, p.unit].map((x) => safe(x ?? '')); if (includeCost) r.push(p.cost ?? ''); return r; }) };
  }

  async function build(companyId, { format, includeCost, template }) {
    const data = template ? { truncated: false, headers: includeCost ? TEMPLATE_HEADERS : TEMPLATE_HEADERS.slice(0, -1), rows: [['SKU-001', 'Producto de ejemplo', '7501000000001', '25.00', 'General', 'Marca', '5', 'PIECE', ...(includeCost ? ['12.50'] : [])]] } : await exportRows(companyId, { includeCost });
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Catalogo', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.addRow(data.headers).font = { bold: true };
    data.rows.forEach((r) => ws.addRow(r));
    ws.columns.forEach((c) => { c.width = 18; });
    const buffer = format === 'csv' ? Buffer.from(await wb.csv.writeBuffer()) : Buffer.from(await wb.xlsx.writeBuffer());
    return { buffer, truncated: data.truncated, contentType: format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  }

  return { preview, apply, build };
}
