// Reads a spreadsheet (XLSX or CSV) in an isolated worker with its own memory
// cap: every sheet with its header row and the rows as display strings. Cells
// keep the text the file shows (no formula is evaluated, no macro runs: ExcelJS
// only reads the cached values). XLSX packages are checked for zip bombs and
// macro projects before ExcelJS sees them.
import { parentPort, workerData } from 'node:worker_threads';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import { parse } from 'csv-parse/sync';

const { buffer, kind, limits } = workerData;
const clip = (v) => String(v ?? '').slice(0, limits.cellChars);
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

class Rejected extends Error {}

async function checkZip(buf) {
  const zip = await JSZip.loadAsync(buf, { checkCRC32: false });
  const entries = Object.values(zip.files);
  if (entries.length > limits.zipEntries) throw new Rejected('El archivo tiene demasiadas partes internas.');
  let total = 0;
  for (const entry of entries) {
    const size = entry._data?.uncompressedSize ?? 0;
    const packed = entry._data?.compressedSize ?? 0;
    total += size;
    if (size > 8 * 1024 * 1024 && packed > 0 && size / packed > 100) throw new Rejected('El archivo está comprimido de forma sospechosa y no se abrirá.');
    if (/vbaProject\.bin$/i.test(entry.name)) throw new Rejected('El libro contiene macros. Guárdalo como .xlsx sin macros e inténtalo de nuevo.');
  }
  if (total > limits.zipBytes) throw new Rejected('El contenido del archivo es demasiado grande para abrirlo aquí.');
  if (!zip.file('xl/workbook.xml')) throw new Rejected('El archivo no es un libro de Excel válido.');
}

// Rows -> { headers, headerRow, rows: [{ n, c: [] }], rowCount, truncated }: the header is the row
// with the most filled cells among the first 20; rows without any value are skipped (their numbers are kept).
function shape(name, raw, budget) {
  // A title line above the table has fewer filled cells than the header row: the fullest early row wins (ties: the first).
  const filled = (r) => r.cells.filter((v) => String(v ?? '').trim()).length;
  let headerAt = -1;
  raw.slice(0, 20).forEach((r, i) => { if (filled(r) > (headerAt < 0 ? 0 : filled(raw[headerAt]))) headerAt = i; });
  if (headerAt < 0) return { name, headers: [], headerRow: null, rows: [], rowCount: 0, truncated: false };
  const width = Math.min(limits.columns, Math.max(...raw.slice(headerAt, headerAt + 200).map((r) => r.cells.length)));
  const headers = Array.from({ length: width }, (_, i) => clip(raw[headerAt].cells[i]).trim() || `Columna ${i + 1}`);
  const rows = [];
  let rowCount = 0;
  let truncated = raw.some((r) => r.cells.length > limits.columns);
  for (const r of raw.slice(headerAt + 1)) {
    if (!r.cells.some((v) => String(v ?? '').trim())) continue;
    rowCount += 1;
    if (rows.length >= limits.rows || budget.cells <= 0) { truncated = true; continue; }
    rows.push({ n: r.n, c: Array.from({ length: width }, (_, i) => clip(r.cells[i])) });
    budget.cells -= width;
  }
  return { name, headers, headerRow: raw[headerAt].n, rows, rowCount, truncated };
}

async function readXlsx() {
  await checkZip(buffer);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const budget = { cells: limits.cells };
  const sheets = [];
  for (const sheet of workbook.worksheets.slice(0, limits.sheets)) {
    const raw = [];
    sheet.eachRow({ includeEmpty: false }, (row, n) => {
      if (raw.length > limits.rows + 25) return;
      const cells = [];
      row.eachCell({ includeEmpty: true }, (cell, col) => {
        if (col > limits.columns + 1) return;
        cells[col - 1] = cell.value instanceof Date ? iso(cell.value) : cell.text;
      });
      raw.push({ n, cells: Array.from(cells, (v) => v ?? '') });
    });
    sheets.push(shape(sheet.name, raw, budget));
  }
  return { sheets, moreSheets: workbook.worksheets.length > limits.sheets };
}

function readCsv() {
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buffer); } catch { text = new TextDecoder('windows-1252').decode(buffer); }
  if (text.includes('\0')) throw new Rejected('El archivo no es un texto válido.');
  const records = parse(text, { delimiter: [',', ';', '\t'], bom: true, relax_column_count: true, relax_quotes: true, skip_empty_lines: true, info: true, to: limits.rows + 25 });
  const raw = records.map(({ record, info }) => ({ n: info.lines, cells: record }));
  return { sheets: [shape('CSV', raw, { cells: limits.cells })], moreSheets: false };
}

try {
  parentPort.postMessage(kind === 'xlsx' ? await readXlsx() : readCsv());
} catch (err) {
  parentPort.postMessage({ error: err instanceof Rejected ? err.message : null });
}
