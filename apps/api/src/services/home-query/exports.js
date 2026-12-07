// Files for a Home query result: the table as XLSX/CSV and a deterministic
// statistical PDF report (company branding, filters, totals, table, bars).
// Fixed Spanish templates only: nothing here writes conclusions.
import { csvCell } from '../inventory-export-service.js';
import { drawPdfFooter, drawPdfHeader, resolvePdfDocumentCtor, resolveRunlyWatermarkBuffer, toSafeText } from '../pdf-branding-service.js';

const BOM = '﻿';
export const LIST_REPORT_ROWS = 200;

const percent = (count, total) => (total > 0 ? `${((count / total) * 100).toFixed(1)}%` : '0%');
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// run() response -> { headers, rows, numeric: Set<columnIndex> }. Labels come from the source declaration.
export function tableOf(response) {
  const r = response.result;
  const src = response.source;
  const many = capital(src.noun?.[1] ?? 'registros');
  const m = r.measure;
  if (r.kind === 'number') {
    const rows = [[src.countLabel ?? 'Total', r.total]];
    if (m) rows.push([m.label, r.value]);
    return { headers: ['Métrica', 'Valor'], rows, numeric: new Set([1]) };
  }
  if (r.kind === 'list') return { headers: src.columns.map((c) => c.label), rows: r.rows.map((row) => src.columns.map((c) => row[c.key] ?? '')), numeric: new Set(src.columns.flatMap((c, i) => (c.number ? [i] : []))) };
  const shown = r.groups.reduce((s, g) => s + g.count, 0);
  const extra = (g) => (m ? [g.value ?? 0] : []);
  if (r.kind === 'series') return { headers: [r.dimensionLabel, many, ...(m ? [m.label] : [])], rows: r.groups.map((g) => [g.label, g.count, ...extra(g)]), numeric: new Set(m ? [1, 2] : [1]), footer: ['Total en el periodo', shown, ...(m ? [r.value] : [])] };
  const rows = r.groups.map((g) => [g.label, g.count, percent(g.count, r.total), ...extra(g)]);
  // Other groups beyond this page are listed as one line so the totals stay honest.
  if (r.kind === 'groups' && r.more) rows.push([`Otros (${r.groupTotal - r.groups.length}${r.groupTotalCapped ? '+' : ''} grupos)`, r.total - shown, percent(r.total - shown, r.total), ...(m ? [r.value - r.groups.reduce((s, g) => s + (g.value ?? 0), 0)] : [])]);
  return { headers: [r.dimensionLabel, many, '% del total', ...(m ? [m.label] : [])], rows, numeric: new Set(m ? [1, 3] : [1]) };
}

export function tableToCsv({ headers, rows }) {
  return `${BOM}${[headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

export async function tableToXlsx({ headers, rows, numeric }, sheetName = 'Resultado') {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = headers.map((h, i) => ({ header: h, width: Math.min(48, Math.max(14, h.length + 4)), style: numeric.has(i) ? {} : { numFmt: '@' } }));
  sheet.getRow(1).font = { bold: true };
  // Text columns are written as strings (identifiers keep leading zeros and are never formulas).
  for (const row of rows) sheet.addRow(row.map((cell, i) => (numeric.has(i) && typeof cell === 'number' ? cell : String(cell ?? ''))));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

// One query result as a typed report block. meta: { chips: [label], sourceLabel }.
function drawResult(p, response, { chips, sourceLabel, stamp, heading = null }) {
  const { doc, left, width, branding } = p;
  const table = tableOf(response);
  const r = response.result;
  if (heading) p.line(heading, { size: 12, bold: true, gap: 4 });
  p.line(`Origen de los datos: ${sourceLabel}. Generado el ${stamp}.`, { color: '#64748B' });
  p.line(`Filtros: ${chips.length ? chips.join(' · ') : `ninguno (${response.source.note ?? 'registros autorizados para ti'})`}`, { color: '#334155', gap: 10 });
  p.line(response.source.countLabel ?? 'Total', { size: 10, bold: true, gap: 2 });
  p.line(new Intl.NumberFormat('es-MX').format(r.total), { size: 22, bold: true, gap: r.measure ? 2 : 12 });
  if (r.measure) p.line(`${r.measure.label}: ${new Intl.NumberFormat('es-MX', { maximumFractionDigits: 2 }).format(r.value ?? 0)}`, { size: 11, bold: true, gap: 12 });

  if (r.kind === 'list' && r.total > r.rows.length) p.line(`La tabla muestra ${r.rows.length} de ${r.total} ${response.source.noun?.[1] ?? 'registros'}. Exporta a Excel para obtener todos.`, { color: '#64748B' });

  // Bars for distributions: drawn as rectangles, so there is no chart image to trust.
  if (r.kind !== 'number' && r.kind !== 'list' && r.groups.length) {
    p.line(`Distribución por ${r.dimensionLabel.toLowerCase()}`, { size: 10, bold: true });
    const max = Math.max(...r.groups.map((g) => g.count), 1);
    const labelW = 150;
    const barW = width - labelW - 60;
    for (const g of r.groups.slice(0, 25)) {
      p.ensure(14);
      doc.font('Helvetica').fontSize(8).fillColor('#0F172A').text(toSafeText(g.label), left, p.y + 1, { width: labelW - 6, lineBreak: false, ellipsis: true });
      doc.rect(left + labelW, p.y + 2, Math.max(1, (g.count / max) * barW), 8).fill(branding.primaryColor || '#0F766E');
      doc.fillColor('#0F172A').text(String(g.count), left + labelW + barW + 6, p.y + 1, { width: 54, lineBreak: false });
      p.y += 14;
    }
    p.y += 8;
  }

  // Table
  const cols = table.headers.length;
  const colW = width / cols;
  const drawRow = (cells, bold) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5);
    const h = Math.max(12, ...cells.map((c) => doc.heightOfString(String(c ?? ''), { width: colW - 4 }))) + 3;
    p.ensure(h);
    cells.forEach((c, i) => doc.fillColor('#0F172A').text(String(c ?? ''), left + i * colW + 2, p.y, { width: colW - 4, align: table.numeric.has(i) ? 'right' : 'left' }));
    p.y += h;
  };
  drawRow(table.headers, true);
  doc.moveTo(left, p.y).lineTo(left + width, p.y).strokeColor('#CBD5E1').stroke();
  p.y += 3;
  for (const row of table.rows.slice(0, LIST_REPORT_ROWS)) drawRow(row, false);
  if (r.kind !== 'list') {
    doc.moveTo(left, p.y).lineTo(left + width, p.y).strokeColor('#CBD5E1').stroke();
    p.y += 3;
    drawRow(table.footer ?? ['Total', r.total, ...(cols >= 3 ? ['100%'] : []), ...(cols === 4 ? [r.value] : [])], true);
  }
  p.y += 12;
}

// Typed blocks only (Block E4): { kind: 'narrative', text } is plain text written by MirAI, labeled as such;
// { kind: 'result', response, chips, sourceLabel, heading? } is a figure Runly computed itself;
// { kind: 'note', text } is a fixed Runly line. Unknown kinds are skipped: nothing is rendered as markup.
// meta: { title, subtitle, generatedAt: Date, timeZone }
export async function renderReportPdf({ branding, meta, blocks }) {
  const PDFDocument = await resolvePdfDocumentCtor();
  const watermark = await resolveRunlyWatermarkBuffer().catch(() => null);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 44, size: 'A4', bufferPages: true });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const stamp = meta.generatedAt.toLocaleString('es-MX', { timeZone: meta.timeZone, dateStyle: 'long', timeStyle: 'short' });
    const header = () => drawPdfHeader(doc, { branding, title: meta.title, subtitle: meta.subtitle, folio: stamp });
    const p = { doc, branding, left: 44, width: doc.page.width - 88, y: 0 };
    p.y = header();
    p.ensure = (h) => { if (p.y + h > doc.page.height - 74) { doc.addPage(); p.y = header(); } };
    p.line = (text, { size = 9, bold = false, color = '#0F172A', gap = 4 } = {}) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color);
      const h = doc.heightOfString(text, { width: p.width });
      p.ensure(h);
      doc.text(text, p.left, p.y, { width: p.width });
      p.y += h + gap;
    };

    for (const block of blocks) {
      if (block.kind === 'result') drawResult(p, block.response, { ...block, stamp });
      else if (block.kind === 'narrative') {
        p.line('Lo que respondió MirAI', { size: 12, bold: true, gap: 2 });
        p.line('Texto generado por IA. Las cifras verificadas son las de las secciones calculadas por Runly.', { color: '#64748B', gap: 6 });
        for (const para of toSafeText(block.text).split(/\n{2,}/)) p.line(para, { size: 10, gap: 6 });
        p.y += 8;
      } else if (block.kind === 'note') p.line(toSafeText(block.text), { color: '#64748B', gap: 8 });
    }

    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i += 1) {
      doc.switchToPage(range.start + i);
      drawPdfFooter(doc, { branding, pageNumber: i + 1, totalPages: range.count, watermarkBuffer: watermark });
    }
    doc.end();
  });
}

// meta: { title, subtitle, chips: [label], sourceLabel, generatedAt: Date, timeZone }
export function buildReportPdf({ branding, response, meta }) {
  return renderReportPdf({ branding, meta, blocks: [{ kind: 'result', response, chips: meta.chips, sourceLabel: meta.sourceLabel }] });
}
