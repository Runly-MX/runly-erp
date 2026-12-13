import { parse } from 'csv-parse/sync';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import JSZip from 'jszip';
import { inspectZip } from './safe-zip.js';
import { detectMime } from '../content-intelligence/temp-jobs.js';

const MAX_TEXT = 2 * 1024 * 1024;
const fail = (code = 'unsupported_format') => { throw Object.assign(new Error('Formato no compatible o datos excesivos.'), { code, status: 422 }); };
const xml = text => {
  if (/<!DOCTYPE|<!ENTITY/i.test(text) || XMLValidator.validate(text) !== true) fail('unsafe_xml');
  return new XMLParser({ ignoreAttributes: false, parseTagValue: false, parseAttributeValue: false, processEntities: false }).parse(text);
};
function flattenXml(value) {
  const record = {}, stack = [{ value, path: '', depth: 0 }]; let nodes = 0;
  while (stack.length) {
    const entry = stack.pop();
    if (++nodes > 10000 || entry.depth > 32) fail('xml_limit');
    if (entry.value != null && typeof entry.value === 'object') {
      for (const [key, child] of Object.entries(entry.value)) stack.push({ value: child, path: entry.path ? `${entry.path}.${key}` : key, depth: entry.depth + 1 });
    } else record[entry.path] = String(entry.value ?? '');
  }
  return record;
}
export async function extractDocument(bytes, { name = '', encoding = 'utf-8', delimiter, declaredMime = '' } = {}) {
  const pages = [], tables = [], warnings = [];
  let format, mimeType, partial = false, totalUnits = 0, archiveEntries;
  const page = (text, reference, unit = pages.length + 1) => pages.push({ unit, reference, text, source: 'digital' });
  const media = detectMime(bytes);
  if (media === 'application/pdf') {
    format = 'pdf'; mimeType = media;
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: false, disableFontFace: true,
      useWorkerFetch: false, enableXfa: false, stopAtErrors: true });
    const doc = await task.promise;
    try {
      totalUnits = doc.numPages;
      if (totalUnits > 200) partial = true;
      for (let n = 1; n <= Math.min(200, totalUnits); n++) {
        const p = await doc.getPage(n), content = await p.getTextContent();
        const text = content.items.map(i => i.str + (i.hasEOL ? '\n' : ' ')).join('');
        const regions = content.items.filter(i => typeof i.str === 'string').slice(0, 2000).map(i => ({ text: i.str, transform: i.transform, width: i.width, height: i.height }));
        pages.push({ unit: n, reference: `Página ${n}`, text, source: 'digital', regions, coordinateSpace: 'pdf-user-space' });
        if (!text.trim()) partial = true;
        if (pages.reduce((sum, p) => sum + p.text.length, 0) > MAX_TEXT) fail('text_limit');
      }
    } finally { await doc.destroy(); }
  } else if (media) {
    return { format: media.split('/')[1], mimeType: media, needsOcr: true, pages: [], tables: [], warnings: [], totalUnits: null, state: 'unprocessed' };
  } else if (bytes.subarray(0, 4).toString('hex') === '504b0304') {
    const checked = inspectZip(bytes);
    const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
    const types = zip.file('[Content_Types].xml') ? await zip.file('[Content_Types].xml').async('string') : '';
    if (/macroEnabled|vbaProject|activeX/i.test(types)) fail('unsafe_archive');
    if (zip.file('xl/workbook.xml') && /spreadsheetml/.test(types)) {
      format = 'xlsx'; mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      const { default: ExcelJS } = await import('exceljs');
      const book = new ExcelJS.Workbook(); await book.xlsx.load(bytes);
      totalUnits = book.worksheets.length;
      for (const sheet of book.worksheets) {
        if (sheet.rowCount > 10001 || sheet.columnCount > 128) fail('table_limit');
        const rows = [], cells = [];
        sheet.eachRow({ includeEmpty: false }, row => {
          const values = [];
          row.eachCell({ includeEmpty: true }, (cell, col) => {
            let raw = cell.value, value;
            if (raw == null) value = '';
            else if (raw instanceof Date) { value = raw.toISOString(); warnings.push('EXCEL_DATE_SERIAL_INTERPRETED'); }
            else if (typeof raw === 'object') {
              if ('formula' in raw || 'sharedFormula' in raw) { value = String(raw.result ?? ''); warnings.push('CACHED_FORMULA_VALUE'); }
              else if (raw.richText) value = raw.richText.map(x => x.text).join('');
              else value = String(raw.text ?? raw.error ?? '');
            } else value = String(raw);
            if (typeof raw === 'number' && /^0{2,30}$/.test(cell.numFmt) && Number.isSafeInteger(raw) && raw >= 0) value = String(raw).padStart(cell.numFmt.length, '0');
            if (typeof raw === 'number' && !Number.isSafeInteger(raw)) warnings.push('NUMERIC_CELL_REQUIRES_REVIEW');
            values[col - 1] = value;
            cells.push({ cell: cell.address, row: row.number, value, rawValue: raw, numberFormat: cell.numFmt ?? null });
          });
          rows.push({ row: row.number, values });
        });
        tables.push({ reference: sheet.name, rows, cells });
        page(cells.map(c => `${c.cell}: ${c.value}`).join('\n'), sheet.name);
      }
    } else if (zip.file('word/document.xml') && /wordprocessingml/.test(types)) {
      format = 'docx'; mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      for (const entry of checked.entries.filter(e => /^word\/(document|header\d+|footer\d+)\.xml$/.test(e.name))) {
        const text = await zip.file(entry.name).async('string'); xml(text);
        const values = [...text.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map(m => m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'"));
        page(values.join('\n'), entry.name);
      }
    } else if (zip.file('ppt/presentation.xml') && /presentationml/.test(types)) {
      format = 'pptx'; mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
      const slides = checked.entries.filter(e => /^ppt\/slides\/slide\d+\.xml$/.test(e.name)).sort((a, b) => Number(a.name.match(/\d+/)[0]) - Number(b.name.match(/\d+/)[0]));
      for (const entry of slides) { const text = await zip.file(entry.name).async('string'); xml(text); page([...text.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g)].map(m => m[1]).join('\n'), entry.name); }
    } else {
      format = 'zip'; mimeType = 'application/zip';
      const entries = checked.entries.filter(e => !e.name.endsWith('/'));
      if (entries.length > 20) fail('archive_entry_limit');
      archiveEntries = [];
      for (const entry of entries) {
        const data = await zip.file(entry.name).async('nodebuffer');
        const result = await extractDocument(data, { name: entry.name, encoding, delimiter });
        if (result.format === 'zip') fail('nested_archive');
        if (result.needsOcr) fail('zip_ocr_not_supported');
        archiveEntries.push({ name: entry.name, ...result });
        for (const p of result.pages) pages.push({ ...p, originalUnit: p.unit, unit: pages.length + 1, reference: `${entry.name}: ${p.reference}`, archiveEntry: entry.name });
        for (const t of result.tables) tables.push({ ...t, reference: `${entry.name}: ${t.reference}` });
        partial ||= result.state === 'partial';
      }
      totalUnits = archiveEntries.length;
    }
  } else {
    if (bytes.subarray(0, 8).toString('hex') === 'd0cf11e0a1b11ae1') fail('xls_not_supported');
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text) || bytes.length > MAX_TEXT) fail('invalid_text');
    const ext = name.split('.').at(-1).toLowerCase();
    if (ext === 'json' || declaredMime === 'application/json') {
      format = 'json'; mimeType = 'application/json';
      const data = JSON.parse(text, (_key, value, context) => typeof value === 'number' ? context.source : value);
      const records = Array.isArray(data) ? data : [data];
      if (records.length > 10000) fail('table_limit');
      tables.push({ reference: 'JSON', records }); page(text, 'JSON');
    } else if (ext === 'xml' || /^(?:<\?xml|<[^>]+>)/.test(text.trimStart())) {
      format = 'xml'; mimeType = 'application/xml'; const data = xml(text); page(text, 'XML');
      tables.push({ reference: 'XML', records: [flattenXml(data)] });
    } else if (['csv', 'tsv'].includes(ext) || declaredMime === 'text/csv') {
      format = ext === 'tsv' ? 'tsv' : 'csv'; mimeType = format === 'csv' ? 'text/csv' : 'text/tab-separated-values';
      const values = parse(text, { delimiter: delimiter ?? (format === 'tsv' ? '\t' : ','), bom: true, skip_empty_lines: true, max_record_size: 65536, cast: false });
      if (values.length > 10001 || values.some(r => r.length > 128)) fail('table_limit');
      tables.push({ reference: 'Tabla', headers: values[0] ?? [], rows: values.slice(1).map((values, i) => ({ row: i + 2, values })) });
      page(text, 'Tabla');
    } else { format = ext === 'md' ? 'markdown' : 'text'; mimeType = 'text/plain'; page(text, 'Documento'); }
  }
  if (pages.length > 200) fail('unit_limit');
  if (JSON.stringify({ pages, tables, archiveEntries }).length > MAX_TEXT) fail('result_limit');
  if (declaredMime && !['application/octet-stream', mimeType].includes(declaredMime)
    && !(mimeType.startsWith('text/') && (declaredMime.startsWith('text/') || declaredMime === 'application/vnd.ms-excel'))) fail('mime_mismatch');
  return { format, mimeType, pages, tables, warnings: [...new Set(warnings)], totalUnits: totalUnits || pages.length, state: partial ? 'partial' : pages.some(p => p.text.trim()) || archiveEntries?.length ? 'done' : 'empty',
    needsOcr: format === 'pdf' && partial, ...(archiveEntries ? { archiveEntries } : {}) };
}
