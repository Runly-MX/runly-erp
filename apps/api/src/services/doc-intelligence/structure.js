// Structured view of a document, built ONLY from the readers Runly already has (no second parser stack):
//   xlsx / csv   Home sheet worker (text cells, zero-padded and lossy identifiers flagged)
//   pdf / text   Home PDF layout worker (digital text, approximate tables per page) or published OCR text
//   docx         a small safe table reader below (the existing readers flatten Word tables to text)
// Table = { index, name, reference, headers, rows: [{ n, v: { header: text }, ref }], approximate, warnings }. Cell text is exactly what was read.
import JSZip from 'jszip';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { extractIdentifiers } from '../home-query/attachments.js';

export const MAX_ROWS = 10000;
const uniqueHeaders = (cells) => {
  const seen = new Map();
  return cells.map((c, i) => {
    const base = String(c ?? '').trim().slice(0, 80) || `columna_${i + 1}`, n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n); return n === 1 ? base : `${base}_${n}`;
  });
};
function build({ index, name, reference, grid, headerRow = 0, approximate = false, warnings = [], firstRowNumber = 1 }) {
  const header = grid[headerRow]?.cells ?? [], headers = uniqueHeaders(header);
  const rows = [];
  for (const r of grid.slice(headerRow + 1)) {
    if (rows.length >= MAX_ROWS) { warnings = [...warnings, 'ROWS_TRUNCATED']; break; }
    if (!r.cells.some((c) => String(c ?? '').trim())) continue;
    rows.push({ n: r.n ?? firstRowNumber + rows.length, v: Object.fromEntries(headers.map((h, i) => [h, String(r.cells[i] ?? '')])), ref: `${reference} fila ${r.n ?? ''}`.trim() });
  }
  return { index, name, reference, headers, rows, rowCount: rows.length, approximate, warnings };
}

export function tablesFromInspection(out, name) {
  const tables = [], warnings = [];
  if (out.kind === 'sheet') {
    out.sheets.forEach((s, i) => {
      const grid = s.rows.map((r) => ({ n: r.n, cells: r.c })), at = Math.max(0, grid.findIndex((r) => r.n === s.headerRow));
      const w = [];
      if (s.truncated) w.push('SHEET_TRUNCATED');
      const lossy = Object.keys(s.lossy ?? {});
      if (lossy.length) w.push(`LOSSY_IDENTIFIER_COLUMNS:${lossy.join(',')}`); // Excel already dropped digits: shown, never repaired
      if ((s.headerConfidence ?? 1) < 0.5) w.push('HEADER_UNCERTAIN');
      tables.push(build({ index: i, name: s.name, reference: s.name, grid, headerRow: at, warnings: w }));
    });
    if (out.moreSheets) warnings.push('MORE_SHEETS_NOT_READ');
  } else if (out.kind === 'document' && out.pages) {
    for (const p of out.pages) (p.tables ?? []).forEach((t, k) => {
      const grid = t.rows.map((cells, i) => ({ n: i + 1, cells }));
      tables.push(build({ index: tables.length, name: `Página ${p.page} · tabla ${k + 1}`, reference: `Página ${p.page}`, grid, approximate: true, warnings: ['APPROXIMATE_TABLE'] }));
    });
  }
  return { tables, warnings };
}

// OCR / PDF text: identifier candidates with their page and line. Method and doubt are explicit; nothing here is a confirmed value.
export function candidateTable(pages, { method }) {
  const rows = [];
  for (const p of pages) {
    const lines = String(p.text ?? '').split(/\r?\n/);
    lines.forEach((line, li) => { for (const value of extractIdentifiers(line, 200)) if (rows.length < MAX_ROWS) rows.push({ n: rows.length + 1, v: { valor: value, pagina: String(p.unit ?? p.page ?? ''), linea: String(li + 1), estado: 'candidato' }, ref: `Página ${p.unit ?? p.page} línea ${li + 1}` }); });
  }
  return { index: 0, name: `Candidatos (${method})`, reference: 'texto', headers: ['valor', 'pagina', 'linea', 'estado'], rows, rowCount: rows.length, approximate: true, warnings: ['CANDIDATES_ONLY'] };
}

// ---- DOCX tables: word/document.xml -> w:tbl/w:tr/w:tc. Limits first; DOCTYPE/ENTITY refused; no macros or embeddings are opened.
const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
function runText(node) {
  let out = '';
  for (const p of asArray(node?.['w:p'])) {
    const line = asArray(p?.['w:r']).map((r) => asArray(r?.['w:t']).map((t) => (typeof t === 'object' ? t['#text'] ?? '' : t)).join('')).join('');
    out += (out ? ' ' : '') + line;
  }
  return out.trim();
}
export async function docxTables(buffer) {
  const zip = await JSZip.loadAsync(buffer, { checkCRC32: false });
  const names = Object.keys(zip.files);
  if (names.length > 400) throw Object.assign(new Error('Documento Word con demasiadas partes.'), { status: 422 });
  const entry = zip.file('word/document.xml');
  if (!entry) throw Object.assign(new Error('No es un documento Word válido.'), { status: 422 });
  const xml = await entry.async('string');
  if (xml.length > 12 * 1024 * 1024) throw Object.assign(new Error('Documento Word excesivo.'), { status: 413 });
  if (/<!DOCTYPE|<!ENTITY/i.test(xml) || XMLValidator.validate(xml) !== true) throw Object.assign(new Error('Documento Word no seguro.'), { status: 422 });
  const doc = new XMLParser({ ignoreAttributes: true, parseTagValue: false, processEntities: false, isArray: (n) => ['w:tbl', 'w:tr', 'w:tc', 'w:p', 'w:r', 'w:t'].includes(n) }).parse(xml);
  const body = doc?.['w:document']?.['w:body'] ?? {};
  const tables = [];
  asArray(body['w:tbl']).forEach((tbl, i) => {
    const grid = asArray(tbl['w:tr']).map((tr, r) => ({ n: r + 1, cells: asArray(tr['w:tc']).map(runText) }));
    if (grid.length > 1) tables.push(build({ index: tables.length, name: `Tabla ${i + 1}`, reference: `Tabla ${i + 1}`, grid, warnings: ['WORD_TABLE_MERGED_CELLS_NOT_EXPANDED'] }));
  });
  const text = asArray(body['w:p']).map((p) => asArray(p['w:r']).map((r) => asArray(r['w:t']).map((t) => (typeof t === 'object' ? t['#text'] ?? '' : t)).join('')).join('')).filter(Boolean).join('\n');
  return { tables, text };
}
