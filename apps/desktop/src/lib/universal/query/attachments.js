// Pure helpers of the Home attachments (Home 2.1 Q3): what may be attached,
// which column holds serial numbers and what the file contains before any
// comparison. No React, unit-tested with node --test.

export const ATTACH_LIMITS = Object.freeze({ files: 5, fileBytes: 10 * 1024 * 1024, totalBytes: 20 * 1024 * 1024, concurrency: 2 });
export const ACCEPT = ".xlsx,.csv,.pdf,.docx,.txt,.md,.png,.jpg,.jpeg,.webp,.heic";
const KINDS = { xlsx: "sheet", csv: "sheet", pdf: "document", docx: "document", txt: "document", md: "document", png: "image", jpg: "image", jpeg: "image", webp: "image", heic: "image" };

export const extOf = (name) => (/\.([a-z0-9]{1,5})$/i.exec(String(name ?? ""))?.[1] ?? "").toLowerCase();
export const kindOf = (name) => KINDS[extOf(name)] ?? null;

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// existing: [{ size }], incoming: File[] -> { accepted: File[], rejected: [{ name, reason }] }
export function admitFiles(existing, incoming) {
  const accepted = [];
  const rejected = [];
  let count = existing.length;
  let total = existing.reduce((s, f) => s + f.size, 0);
  for (const file of incoming) {
    const reason = !kindOf(file.name) ? "Formato no admitido."
      : file.size === 0 ? "El archivo está vacío."
      : file.size > ATTACH_LIMITS.fileBytes ? "Supera 10 MB."
      : count >= ATTACH_LIMITS.files ? `Máximo ${ATTACH_LIMITS.files} archivos.`
      : total + file.size > ATTACH_LIMITS.totalBytes ? "Entre todos superan 20 MB."
      : null;
    if (reason) { rejected.push({ name: file.name, reason }); continue; }
    accepted.push(file);
    count += 1;
    total += file.size;
  }
  return { accepted, rejected };
}

const fold = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const SERIAL_HEADER = /\b(serie|serial|s\/?n|sn|n(o|um|umero)?\.?\s*(de\s*)?serie)\b/;
const looksLikeId = (v) => /^[a-z0-9][a-z0-9\-_/.]{2,}$/i.test(v) && /\d/.test(v);

// -> column index: a header that names the serial number, otherwise the column whose values look most like identifiers.
export function detectSerialColumn(headers, rows) {
  const byName = headers.findIndex((h) => SERIAL_HEADER.test(fold(h)) && !/activo|asset|inventario/.test(fold(h)));
  if (byName >= 0) return byName;
  let best = -1;
  let bestScore = 0.5;
  headers.forEach((_, i) => {
    const values = rows.slice(0, 200).map((r) => String(r.c[i] ?? "").trim()).filter(Boolean);
    if (values.length < 2) return;
    const score = (values.filter(looksLikeId).length / values.length) * (new Set(values.map((v) => v.toLowerCase())).size / values.length);
    if (score > bestScore) { best = i; bestScore = score; }
  });
  return best;
}

// Before comparing: how many values, empty cells and repeated values (trimmed, case-insensitive, the Inventory rule).
export function columnStats(rows, col) {
  const seen = new Set();
  let empty = 0;
  let repeated = 0;
  for (const r of rows) {
    const v = String(r.c[col] ?? "").trim();
    if (!v) { empty += 1; continue; }
    const k = v.toLowerCase();
    if (seen.has(k)) repeated += 1; else seen.add(k);
  }
  return { rows: rows.length, empty, repeated, unique: seen.size };
}

// Recognized text (Content Intelligence) -> identifier candidates: decoded barcodes first (exact), then
// text tokens of at least 5 characters with a digit, unique (case-insensitive). Same rule as the server reader.
export function recognizedIdentifiers(pages, max = 50) {
  const out = new Map();
  const add = (raw) => {
    const token = String(raw ?? "").trim().replace(/[.\-_/]+$/, "");
    if (token.length < 5 || token.length > 120 || !/\d/.test(token)) return;
    if (!out.has(token.toLowerCase())) out.set(token.toLowerCase(), token);
  };
  for (const p of pages ?? []) for (const c of p.codes ?? []) add(c.value);
  for (const p of pages ?? []) for (const t of String(p.text ?? "").match(/[A-Za-z0-9][A-Za-z0-9\-_/.]{3,79}/g) ?? []) add(t);
  return [...out.values()].slice(0, max);
}

// The server returns every non-empty row; the header is a row number the person can move (null = no header).
export function withHeader(sheet, headerRow) {
  const at = headerRow == null ? -1 : sheet.rows.findIndex((r) => r.n === headerRow);
  const head = at >= 0 ? sheet.rows[at].c : [];
  const headers = Array.from({ length: sheet.width }, (_, i) => String(head[i] ?? "").trim() || `Columna ${i + 1}`);
  return { headers, rows: sheet.rows.slice(at + 1) };
}

export const columnValues =(rows, col) => rows.map((r) => ({ row: r.n, value: String(r.c[col] ?? "") }));

export const RESULT_META = {
  found: { label: "Encontrados", row: "Encontrado" },
  multiple: { label: "Varios activos", row: "Varios activos" },
  not_found: { label: "No encontrados en tus áreas", row: "No encontrado en tus áreas" },
  duplicate: { label: "Repetidos en el archivo", row: "Repetido en el archivo" },
  empty: { label: "Vacíos", row: "Vacío" },
  invalid: { label: "No válidos", row: "No válido" },
};
