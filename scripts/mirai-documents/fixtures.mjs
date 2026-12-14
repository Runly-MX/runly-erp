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
