// Synthetic document fixtures (no private data): built in memory, never written to disk.
import { createRequire } from 'node:module';
const req = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const ExcelJS = req('exceljs'), JSZip = req('jszip'), { PDFDocument, StandardFonts } = req('pdf-lib');

export async function xlsx(sheets) { // sheets: { name, rows: [[cell...]], formats?: { col: numFmt } }
  const wb = new ExcelJS.Workbook();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name);
    s.rows.forEach((r) => ws.addRow(r));
    for (const [c, fmt] of Object.entries(s.formats ?? {})) ws.getColumn(Number(c)).numFmt = fmt;
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const csvCell = (v, d) => { const t = String(v); return t.includes(d) || /["\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
export const csv = (rows, delimiter = ',') => Buffer.from(rows.map((r) => r.map((c) => csvCell(c, delimiter)).join(delimiter)).join('\r\n'), 'utf8');

export async function docx(tables, paragraphs = []) {
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const p = (t) => `<w:p><w:r><w:t xml:space="preserve">${esc(t)}</w:t></w:r></w:p>`;
  const tbl = (rows) => `<w:tbl>${rows.map((r) => `<w:tr>${r.map((c) => `<w:tc>${p(c)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`;
  const body = paragraphs.map(p).join('') + tables.map(tbl).join('');
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`);
  return Buffer.from(await zip.generateAsync({ type: 'nodebuffer' }));
}

// PDF with a real text layer: a title, prose and a table whose cells sit on aligned columns (what the PDF layout worker rebuilds).
export async function pdfTable(title, header, rows, { text = true } = {}) {
  const doc = await PDFDocument.create(), page = doc.addPage([595, 842]), font = await doc.embedFont(StandardFonts.Helvetica);
  if (text) {
    page.drawText(title, { x: 50, y: 790, size: 14, font });
    page.drawText('Documento sintetico de laboratorio. Los valores son solo datos.', { x: 50, y: 770, size: 10, font });
    const xs = [50, 140, 280, 380, 470];
    [header, ...rows].forEach((r, i) => r.forEach((cell, j) => page.drawText(String(cell), { x: xs[j], y: 730 - i * 18, size: 10, font })));
  }
  return Buffer.from(await doc.save());
}
export const pngBytes = () => Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
export const heicBytes = () => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic', 'latin1'), Buffer.alloc(32)]);

// Synthetic CFDI 4.0 (no real taxpayer data). Overrides drop or break attributes to exercise the reader's warnings.
export function cfdi({ uuid = '11111111-2222-3333-4444-555555555555', moneda = 'MXN', tipoCambio = '', total = '53700.00', conceptos, omit = [] } = {}) {
  const lines = conceptos ?? [['Switch 24p', '10', 'Pieza', '4800.00', '48000.00'], ['Cable UTP cat6', '90', 'Metro', '13.00', '1170.00'], ['Patch panel', '3', 'Caja', '900.00', '2700.00']];
  const at = (k, v) => (omit.includes(k) || v === '' ? '' : ` ${k}="${v}"`);
  const body = lines.map(([d, q, u, p, i], n) => `<cfdi:Concepto ClaveProdServ="43222600" NoIdentificacion="SKU-${n + 1}" Cantidad="${q}" ClaveUnidad="H87" Unidad="${u}" Descripcion="${d}" ValorUnitario="${p}" Importe="${i}" ObjetoImp="02"><cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="${i}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="${(Number(i) * 0.16).toFixed(2)}"/></cfdi:Traslados></cfdi:Impuestos></cfdi:Concepto>`).join('');
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Serie="A" Folio="1234"${at('Fecha', '2026-11-12T10:00:00')} SubTotal="51870.00"${at('Moneda', moneda)}${at('TipoCambio', tipoCambio)} Total="${total}" TipoDeComprobante="I"><cfdi:CfdiRelacionados TipoRelacion="04"><cfdi:CfdiRelacionado UUID="99999999-0000-0000-0000-000000000000"/></cfdi:CfdiRelacionados><cfdi:Emisor Rfc="AAA010101AAA" Nombre="Proveedor Sintetico SA" RegimenFiscal="601"/><cfdi:Receptor Rfc="BBB020202BBB" Nombre="Cliente Sintetico SA" UsoCFDI="G03"/><cfdi:Conceptos>${body}</cfdi:Conceptos><cfdi:Impuestos TotalImpuestosTrasladados="8299.20"/><cfdi:Complemento>${omit.includes('UUID') ? '' : `<tfd:TimbreFiscalDigital Version="1.1" UUID="${uuid}"/>`}</cfdi:Complemento></cfdi:Comprobante>`, 'utf8');
}
export const xxeXml = () => Buffer.from('<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Total="&xxe;"/>', 'utf8');
