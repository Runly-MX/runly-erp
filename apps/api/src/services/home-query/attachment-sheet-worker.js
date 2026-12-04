// Reads a spreadsheet (XLSX or CSV) in an isolated worker with its own memory
// cap: every sheet with its header row and the rows as display strings. Cells
// keep the text the file shows, number formats included (no formula is evaluated,
// no macro runs: ExcelJS only reads the cached values). XLSX packages are checked for zip bombs and
// macro projects before ExcelJS sees them.
import { parentPort, workerData } from 'node:worker_threads';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import { parse } from 'csv-parse/sync';
import { displayNumber, shapeSheet } from './sheet-shape.js';

const { buffer, kind, limits } = workerData;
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
      const lossy = new Set();
      row.eachCell({ includeEmpty: true }, (cell, col) => {
        if (col > limits.columns + 1) return;
        // A merged range shows its value once (its first cell); the rest read as empty.
        if (cell.type === ExcelJS.ValueType.Merge) { cells[col - 1] = ''; return; }
        const value = cell.type === ExcelJS.ValueType.Formula ? cell.result : cell.value;
        if (value instanceof Date) cells[col - 1] = iso(value);
        else if (typeof value === 'number') {
          const shown = displayNumber(value, cell.numFmt);
          cells[col - 1] = shown.text;
          if (shown.lossy) lossy.add(col - 1);
        } else cells[col - 1] = cell.text;
      });
      raw.push({ n, cells: Array.from(cells, (v) => v ?? ''), lossy });
    });
    sheets.push(shapeSheet(sheet.name, raw, budget, limits));
  }
  return { sheets, moreSheets: workbook.worksheets.length > limits.sheets };
}

function readCsv() {
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buffer); } catch { text = new TextDecoder('windows-1252').decode(buffer); }
  if (text.includes('\0')) throw new Rejected('El archivo no es un texto válido.');
  const records = parse(text, { delimiter: [',', ';', '\t'], bom: true, relax_column_count: true, relax_quotes: true, skip_empty_lines: true, info: true, to: limits.rows + 25 });
  const raw = records.map(({ record, info }) => ({ n: info.lines, cells: record }));
  return { sheets: [shapeSheet('CSV', raw, { cells: limits.cells }, limits)], moreSheets: false };
}

try {
  parentPort.postMessage(kind === 'xlsx' ? await readXlsx() : readCsv());
} catch (err) {
  parentPort.postMessage({ error: err instanceof Rejected ? err.message : null });
}
