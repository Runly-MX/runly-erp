// Pure helpers of the Home attachments (Home 2.1 Q3): what may be attached,
// which column holds serial numbers and what the file contains before any
// comparison. No React, unit-tested with node --test.

export const ATTACH_LIMITS = Object.freeze({ files: 5, fileBytes: 10 * 1024 * 1024, totalBytes: 20 * 1024 * 1024, concurrency: 2 });
export const ACCEPT = ".xlsx,.csv,.pdf,.docx,.xml,.txt,.md,.png,.jpg,.jpeg,.webp,.heic";
const KINDS = { xlsx: "sheet", csv: "sheet", pdf: "document", docx: "document", xml: "xml", txt: "document", md: "document", png: "image", jpg: "image", jpeg: "image", webp: "image", heic: "image" };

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

// ---- Clipboard (Home 2.2): a paste attaches what a drop would; plain text is left to the browser. ----

const MIME_EXT = {
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/heic": "heic", "image/heif": "heic",
  "application/pdf": "pdf", "text/csv": "csv", "text/plain": "txt",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
};
// Chromium and WebKit name a pasted bitmap "image.png".
const GENERIC_PASTE = /^image\.(png|jpe?g|webp)$/i;
const stampOf = (d) => [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, "0")).join(".");

// A pasted screenshot gets a readable name; a file without an extension gets the one of its MIME type.
function named(file, stamp) {
  const generic = !file.name || GENERIC_PASTE.test(file.name);
  if (kindOf(file.name) && !generic) return file;
  const ext = kindOf(file.name) ? extOf(file.name) : MIME_EXT[file.type];
  if (!ext) return file; // admitFiles rejects it as "Formato no admitido."
  const base = generic ? `${file.type.startsWith("image/") ? "Captura" : "Pegado"} ${stamp}` : file.name;
  return new File([file], `${base}.${ext}`, { type: file.type, lastModified: file.lastModified });
}

// Excel / Google Sheets text: tab-separated, a cell with tabs, quotes or line breaks comes "quoted".
export function parseTsv(text) {
  const s = String(text ?? "").replace(/\r\n?/g, "\n");
  const rows = [];
  let row = [];
  let cell = "";
  let i = 0;
  while (i < s.length) {
    if (s[i] === '"' && cell === "") {
      let j = i + 1;
      for (;;) {
        const k = s.indexOf('"', j);
        if (k < 0) { cell += s.slice(j); i = s.length; break; }
        if (s[k + 1] === '"') { cell += `${s.slice(j, k)}"`; j = k + 2; continue; }
        cell += s.slice(j, k);
        i = k + 1;
        break;
      }
      continue;
    }
    if (s[i] === "\t") { row.push(cell); cell = ""; }
    else if (s[i] === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += s[i];
    i += 1;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// Cells of the first <table> of copied HTML. DOMParser builds an inert document: no script runs, nothing loads.
function htmlTableRows(html) {
  if (typeof DOMParser === "undefined") return null;
  const table = new DOMParser().parseFromString(html, "text/html").querySelector("table");
  return table ? Array.from(table.rows, (r) => Array.from(r.cells, (c) => c.textContent.trim())) : null;
}

// Rows of copied spreadsheet cells, or null for ordinary text. Tabular = at least 2 rows and either every row
// with the same 2+ columns (TSV) or an HTML <table> beside it (a single copied column). Indented code is not.
export function clipboardTable(text, html, parseHtml = htmlTableRows) {
  const hasTable = /<table[\s>]/i.test(html ?? "");
  let rows = parseTsv(text).filter((r) => r.some((c) => c.trim()));
  if (!rows.length && hasTable) rows = (parseHtml(html) ?? []).filter((r) => r.some((c) => c.trim()));
  if (rows.length < 2) return null;
  const sameWidth = rows[0].length > 1 && rows.every((r) => r.length === rows[0].length);
  return sameWidth || hasTable ? rows : null;
}

const csvCell = (v) => (/[",;\t\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
export const toCsv = (rows) => rows.map((r) => r.map(csvCell).join(",")).join("\r\n");

// clipboardData -> File[] to attach, or null to let the browser paste the text. Looks at files and items
// (WebKit may list a pasted image only in items) without duplicating what appears in both. Copied cells win
// over the bitmap Office also puts on the clipboard; text with only images beside it (a copy from Word) stays text.
export function pastedFiles(dt, { now = new Date(), parseHtml } = {}) {
  if (!dt) return null;
  const text = dt.getData?.("text/plain") ?? "";
  const html = dt.getData?.("text/html") ?? "";
  const stamp = stampOf(now);
  const rows = clipboardTable(text, html, parseHtml);
  if (rows) return [new File([toCsv(rows)], `Datos pegados ${stamp}.csv`, { type: "text/csv" })];
  const seen = new Set();
  const files = [];
  const add = (f) => {
    if (!f) return;
    const key = `${f.name}|${f.size}|${f.type}`;
    if (seen.has(key)) return;
    seen.add(key);
    files.push(named(f, stamp));
  };
  for (const f of Array.from(dt.files ?? [])) add(f);
  for (const it of Array.from(dt.items ?? [])) if (it.kind === "file") add(it.getAsFile());
  if (!files.length) return null;
  // A lone URL beside an image is what "Copiar imagen" writes in some browsers: that one is the image.
  if (text.trim() && !/^https?:\/\/\S+$/i.test(text.trim()) && files.every((f) => f.type.startsWith("image/"))) return null;
  return files;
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
