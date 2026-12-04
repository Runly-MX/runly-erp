// Pure helpers of the spreadsheet reader (attachment-sheet-worker.js): how a
// cell is shown and which row looks like the header. Identifiers are text, not
// quantities: a number keeps the zeros its cell format displays, is never
// written in scientific notation, and a value whose digits Excel already lost
// is flagged instead of being "repaired".

// Excel keeps 15 significant digits; a bigger integer had its tail replaced by zeros.
const EXCEL_DIGITS = 1e15;
const SCIENTIFIC = /^[+-]?\d(?:[.,]\d+)?E[+-]?\d+$/i;
const literal = (s) => s.replace(/"([^"]*)"|\\(.)/g, '$1$2');
// First section of a format made only of quoted/escaped literals around 0/# digits ("00000", "\"SN-\"000000").
const PADDED = /^((?:"[^"]*"|\\.)*)([0#]+)((?:"[^"]*"|\\.)*)$/;

// number + cell format -> { text, lossy }
export function displayNumber(value, numFmt) {
  if (!Number.isFinite(value)) return { text: String(value), lossy: false };
  const integer = Number.isInteger(value);
  const digits = integer ? BigInt(value).toString() : String(value);
  const lossy = integer && Math.abs(value) >= EXCEL_DIGITS;
  const m = integer && value >= 0 ? PADDED.exec(String(numFmt ?? '').split(';')[0]) : null;
  if (!m) return { text: digits, lossy };
  const zeros = (m[2].match(/0/g) ?? []).length;
  return { text: literal(m[1]) + digits.padStart(zeros, '0') + literal(m[3]), lossy };
}

// Text that Excel or a CSV export already turned into scientific notation (1.23457E+11): its digits are gone.
export const isScientific = (text) => SCIENTIFIC.test(String(text).trim());

const filledOf = (cells) => cells.map((v) => String(v ?? '').trim()).filter(Boolean);
// Header cells are names: no long digit runs, not numbers or dates.
const headerish = (v) => !/\d{3,}/.test(v) && !/^[+-]?[\d.,]+$/.test(v) && !/^\d{4}-\d{2}-\d{2}$/.test(v);

function looksLikeHeader(cells, widest) {
  const filled = filledOf(cells);
  if (filled.length < Math.max(1, Math.ceil(widest * 0.6))) return false;
  if (new Set(filled.map((v) => v.toLowerCase())).size < filled.length) return false;
  return filled.filter(headerish).length / filled.length >= 0.7;
}

// rows: [{ n, cells }] (non-empty only) -> { headerRow: n | null, confidence: 'high' | 'low' }
// The first early row wide enough, with distinct name-like cells (a title line above is too narrow).
// Low confidence when there is no such row (a table without headers) or the next row looks like a header too
// (a two-line header, or data made only of words): the person then picks the row.
export function suggestHeader(rows) {
  const early = rows.slice(0, 20);
  if (!early.length) return { headerRow: null, confidence: 'high' };
  const widest = Math.max(...early.map((r) => filledOf(r.cells).length));
  const at = early.findIndex((r) => looksLikeHeader(r.cells, widest));
  if (at < 0) return { headerRow: null, confidence: 'low' };
  const next = early[at + 1];
  const ambiguous = !next || looksLikeHeader(next.cells, widest);
  return { headerRow: early[at].n, confidence: ambiguous ? 'low' : 'high' };
}

// Raw rows -> { name, rows: [{ n, c }], width, headerRow, headerConfidence, lossy: { [col]: count }, truncated }
// Every non-empty row is returned (row numbers kept) so the person can move the header without reading the file again.
export function shapeSheet(name, raw, budget, limits) {
  const rows0 = raw.filter((r) => r.cells.some((v) => String(v ?? '').trim()));
  const { headerRow, confidence } = suggestHeader(rows0);
  const width = rows0.length ? Math.min(limits.columns, Math.max(...rows0.slice(0, 200).map((r) => r.cells.length))) : 0;
  const clip = (v) => String(v ?? '').slice(0, limits.cellChars);
  const rows = [];
  const lossy = {};
  let truncated = raw.some((r) => r.cells.length > limits.columns);
  for (const r of rows0) {
    if (rows.length >= limits.rows || budget.cells <= 0) { truncated = true; break; }
    const c = Array.from({ length: width }, (_, i) => clip(r.cells[i]));
    c.forEach((v, i) => { if (r.lossy?.has(i) || isScientific(v)) lossy[i] = (lossy[i] ?? 0) + 1; });
    rows.push({ n: r.n, c });
    budget.cells -= width;
  }
  return { name, rows, width, headerRow, headerConfidence: confidence, lossy, truncated };
}
