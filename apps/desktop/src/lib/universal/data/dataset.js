// Home 2.2 U5: the dataset of an attached sheet and the deterministic operations over it (explore, search, filter, sort,
// count, unique, empty, duplicates, sum, average, min/max, group). Pure, no model, no network: unit-tested with node --test.
// Cells stay the TEXT the file displays (leading zeros, long identifiers, original dates); a number or a date is only ever
// parsed to compute, and only when the column's format is not ambiguous (or the person confirmed it).
import { normalizeText } from "../../commandPalette.js";

export const DATA_LIMITS = Object.freeze({ rows: 5000, show: 50, groups: 200 });

const fold = (s) => normalizeText(String(s ?? ""));
const clean = (v) => String(v ?? "").trim();
const ID_HEADER = /\b(serie|serial|sn|folio|clave|codigo|cod|id|sku|rfc|curp|cp|postal|telefono|celular|tel|cuenta|clabe|nss|factura|orden|placa|matricula|activo|imei|ean|upc|lote|guia|pedido|ticket)\b/;

// --- numbers -------------------------------------------------------------------------------------------------------
// -> { value, ambiguous } | null. es-MX: "1,234.50" = 1234.5. A lone separator followed by exactly three digits ("1,234"
// or "1.234") or a lone decimal comma ("12,5") reads differently in other regions: ambiguous until the person confirms.
export function parseNumber(raw, format = null) {
  let t = clean(raw).replace(/\s+/g, "").replace(/^(mxn|usd|eur)/i, "").replace(/(mxn|usd|eur)$/i, "");
  const neg = /^\(.*\)$/.test(t) || t.startsWith("-");
  t = t.replace(/^[(-]|\)$/g, "").replace(/^[$€£]/, "").replace(/%$/, "");
  if (!/^\d[\d.,]*$/.test(t)) return null;
  const commas = (t.match(/,/g) ?? []).length;
  const dots = (t.match(/\./g) ?? []).length;
  let ambiguous = false;
  let normal;
  if (!commas && !dots) normal = t;
  else if (commas && dots) {
    const eu = t.lastIndexOf(",") > t.lastIndexOf(".");
    if (/^\d{1,3}(\.\d{3})+,\d+$/.test(t) || /^\d{1,3}(,\d{3})+\.\d+$/.test(t)) normal = eu ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
    else return null;
  } else if (commas) {
    if (/^\d{1,3}(,\d{3})+$/.test(t)) { ambiguous = commas === 1; normal = format === "eu" ? t.replace(",", ".") : t.replace(/,/g, ""); }
    else if (commas === 1 && /^\d+,\d{1,2}$/.test(t)) { ambiguous = true; normal = format === "mx" ? null : t.replace(",", "."); }
    else return null;
  } else if (/^\d{1,3}(\.\d{3})+$/.test(t)) { ambiguous = dots === 1; normal = format === "eu" ? t.replace(/\./g, "") : t; }
  else if (dots === 1) normal = t;
  else return null;
  if (normal == null) return null;
  const value = Number(normal);
  if (!Number.isFinite(value)) return null;
  return { value: neg ? -value : value, ambiguous: ambiguous && !format };
}

// --- dates ---------------------------------------------------------------------------------------------------------
// -> { y, m, d, ambiguous } | null. ISO is exact; "05/03/2024" is dd/mm or mm/dd and only a part above 12 tells which.
export function parseDate(raw, order = null) {
  const t = clean(raw);
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(t);
  if (m) return valid(+m[1], +m[2], +m[3], false);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t);
  if (!m) return null;
  const [a, b] = [+m[1], +m[2]];
  const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
  if (order === "dmy" || a > 12) return valid(y, b, a, false);
  if (order === "mdy" || b > 12) return valid(y, a, b, false);
  return a === b ? valid(y, a, b, false) : { ...(valid(y, b, a, true) ?? {}), ambiguous: true };
}
function valid(y, m, d, ambiguous) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? { y, m, d, ambiguous } : null;
}
const isoOf = (p) => `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;

// --- column types --------------------------------------------------------------------------------------------------
// type: id | number | date | text. `confirmed` is set when the person chose the type or the regional format.
function inferType(name, values) {
  if (!values.length) return { type: "text", ambiguous: false };
  const share = (fn) => values.filter(fn).length / values.length;
  const idName = ID_HEADER.test(fold(name));
  const zeros = values.some((v) => /^0\d+$/.test(v));
  const longDigits = share((v) => /^\d{10,}$/.test(v)) >= 0.5;
  const mixed = share((v) => /^(?=.*[a-z])(?=.*\d)[a-z0-9][a-z0-9\-_/.]{3,}$/i.test(v)) >= 0.8;
  if (zeros || longDigits || (idName && share((v) => /\d/.test(v)) >= 0.5) || (mixed && new Set(values).size / values.length > 0.5)) return { type: "id", ambiguous: false };
  const nums = values.map((v) => parseNumber(v));
  if (nums.filter(Boolean).length / values.length >= 0.9) return { type: "number", ambiguous: nums.some((n) => n?.ambiguous) };
  const dates = values.map((v) => parseDate(v));
  if (dates.filter(Boolean).length / values.length >= 0.9) return { type: "date", ambiguous: dates.some((d) => d?.ambiguous) && !dates.some((d) => d && !d.ambiguous && /[/.-]/.test(values[dates.indexOf(d)])) };
  return { type: "text", ambiguous: false };
}

// sheet: { headers: string[], rows: [{ n, c: string[] }] } as withHeader() returns it.
export function buildDataset({ name = "Hoja", headers, rows, truncated = false, lossy = {} }) {
  const data = rows.map((r) => r.c.map(clean));
  const columns = headers.map((h, index) => {
    const values = data.map((r) => r[index] ?? "").filter(Boolean);
    const t = inferType(h, values.slice(0, 500));
    return { index, name: h, type: t.type, auto: t.type, ambiguous: t.ambiguous, format: null, confirmed: false, lossy: lossy[index] ?? 0 };
  });
  return { name, headers, rows: data, rowNumbers: rows.map((r) => r.n), columns, truncated, complete: !truncated };
}

// The person corrects a column: a type and/or the regional format (numbers: mx|eu, dates: dmy|mdy).
export function setColumn(ds, index, patch) {
  const columns = ds.columns.map((c) => {
    if (c.index !== index) return c;
    const next = { ...c, ...patch, confirmed: true };
    if (patch.type === "number" || patch.format) {
      const vals = ds.rows.map((r) => r[index]).filter(Boolean);
      next.ambiguous = next.type === "number" ? vals.some((v) => parseNumber(v, next.format)?.ambiguous) : next.type === "date" ? vals.some((v) => parseDate(v, next.format)?.ambiguous) : false;
    } else if (patch.type) next.ambiguous = false;
    return next;
  });
  return { ...ds, columns };
}

export const columnLabel = (ds, i) => ds.columns[i]?.name ?? `Columna ${i + 1}`;
const numberOf = (ds, i, v) => { const c = ds.columns[i]; const n = parseNumber(v, c.format); return n && !n.ambiguous ? n.value : n && c.confirmed ? n.value : null; };
const dateKey = (ds, i, v) => { const d = parseDate(v, ds.columns[i].format); return d && !d.ambiguous ? isoOf(d) : null; };
const norm = (v) => fold(v).replace(/\s+/g, " ").trim();

// --- operations ----------------------------------------------------------------------------------------------------
// plan: { op, col, by, measure, filters: [{ col, mode, value }], search, sort: { col, dir }, limit }
// -> { kind, ... , rowsUsed, total, complete }. A figure computed over a truncated sheet says so (complete: false).
export function selectRows(ds, plan = {}) {
  const needle = plan.search ? norm(plan.search) : null;
  let idx = ds.rows.map((_, i) => i);
  for (const f of plan.filters ?? []) {
    const want = norm(f.value);
    idx = idx.filter((i) => {
      const cell = ds.rows[i][f.col] ?? "";
      if (f.mode === "empty") return !cell;
      if (f.mode === "nonempty") return Boolean(cell);
      return f.mode === "contains" ? norm(cell).includes(want) : norm(cell) === want;
    });
  }
  if (needle) idx = idx.filter((i) => ds.rows[i].some((c) => norm(c).includes(needle)));
  return idx;
}

function sortIdx(ds, idx, sort) {
  if (!sort) return idx;
  const type = ds.columns[sort.col]?.type;
  const key = (i) => { const v = ds.rows[i][sort.col] ?? ""; return type === "number" ? numberOf(ds, sort.col, v) : type === "date" ? dateKey(ds, sort.col, v) : norm(v); };
  const dir = sort.dir === "desc" ? -1 : 1;
  return [...idx].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    if (x == null || x === "") return y == null || y === "" ? 0 : 1; // empty values always last
    if (y == null || y === "") return -1;
    return (x < y ? -1 : x > y ? 1 : 0) * dir;
  });
}

const blocked = (reason) => ({ kind: "blocked", reason });
const MEASURES = { sum: "Suma", avg: "Promedio", min: "Mínimo", max: "Máximo" };
export const MEASURE_LABEL = MEASURES;

function measureOf(ds, idx, col, measure) {
  const c = ds.columns[col];
  if (c.type === "id") return blocked(`«${c.name}» se trata como identificador: no se suma ni se promedia. Si es una cantidad, cambia su tipo a número.`);
  if (c.type === "number") {
    if (c.ambiguous && !c.confirmed) return blocked(`El formato de «${c.name}» es ambiguo (por ejemplo 1,234 puede ser mil doscientos treinta y cuatro o uno con 234 milésimas). Confirma el formato numérico.`);
    const vals = idx.map((i) => numberOf(ds, col, ds.rows[i][col])).filter((v) => v != null);
    if (!vals.length) return { kind: "number", measure, value: null, used: 0, col };
    const sum = vals.reduce((a, b) => a + b, 0);
    return { kind: "number", measure, col, used: vals.length, value: measure === "sum" ? sum : measure === "avg" ? sum / vals.length : measure === "min" ? Math.min(...vals) : Math.max(...vals) };
  }
  if (c.type === "date" && (measure === "min" || measure === "max")) {
    if (c.ambiguous && !c.confirmed) return blocked(`El orden día/mes de «${c.name}» es ambiguo. Confirma el formato de fecha.`);
    const keys = idx.map((i) => dateKey(ds, col, ds.rows[i][col])).filter(Boolean).sort();
    if (!keys.length) return { kind: "number", measure, value: null, used: 0, col, text: true };
    const key = measure === "min" ? keys[0] : keys[keys.length - 1];
    return { kind: "number", measure, col, used: keys.length, value: key, text: true, shown: ds.rows[idx.find((i) => dateKey(ds, col, ds.rows[i][col]) === key)][col] };
  }
  return blocked(`«${c.name}» no es una columna numérica. Cambia su tipo a número si lo es.`);
}

export function run(ds, plan) {
  const idx = selectRows(ds, plan);
  const base = { total: ds.rows.length, matched: idx.length, complete: ds.complete };
  const col = plan.col;
  switch (plan.op) {
    case "count": return { ...base, kind: "count", value: idx.length };
    case "unique": {
      const seen = new Map();
      for (const i of idx) { const v = clean(ds.rows[i][col]); if (v) { const k = norm(v); seen.set(k, { value: seen.get(k)?.value ?? v, count: (seen.get(k)?.count ?? 0) + 1 }); } }
      return { ...base, kind: "unique", col, value: seen.size, values: [...seen.values()].sort((a, b) => b.count - a.count).slice(0, DATA_LIMITS.groups) };
    }
    case "empty": {
      const rows = idx.filter((i) => !ds.rows[i][col]);
      return { ...base, kind: "empty", col, value: rows.length, rows: rows.slice(0, DATA_LIMITS.show * 4) };
    }
    case "duplicates": {
      const seen = new Map();
      for (const i of idx) { const v = clean(ds.rows[i][col]); if (v) { const k = norm(v); (seen.get(k) ?? seen.set(k, { value: v, rows: [] }).get(k)).rows.push(i); } }
      const dups = [...seen.values()].filter((g) => g.rows.length > 1).sort((a, b) => b.rows.length - a.rows.length);
      return { ...base, kind: "duplicates", col, value: dups.length, extra: dups.reduce((n, g) => n + g.rows.length - 1, 0), groups: dups.slice(0, DATA_LIMITS.groups) };
    }
    case "sum": case "avg": case "min": case "max": {
      const out = measureOf(ds, idx, col, plan.op);
      return out.kind === "blocked" ? { ...base, ...out } : { ...base, ...out };
    }
    case "group": {
      const by = plan.by;
      const m = plan.measure && plan.measure !== "count" && plan.col != null ? plan.measure : null;
      if (m) { const check = measureOf(ds, [], plan.col, m); if (check.kind === "blocked") return { ...base, ...check }; }
      const map = new Map();
      for (const i of idx) {
        const raw = clean(ds.rows[i][by]);
        const k = raw ? norm(raw) : "";
        const g = map.get(k) ?? map.set(k, { key: k || "(vacío)", label: raw || "(vacío)", count: 0, rows: [] }).get(k);
        g.count += 1;
        g.rows.push(i);
      }
      let groups = [...map.values()].map((g) => {
        if (!m) return { key: g.key, label: g.label, count: g.count, value: g.count };
        const r = measureOf(ds, g.rows, plan.col, m);
        return { key: g.key, label: g.label, count: g.count, value: r.value ?? 0 };
      });
      groups.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, "es"));
      const more = groups.length > DATA_LIMITS.groups;
      groups = groups.slice(0, DATA_LIMITS.groups);
      return { ...base, kind: "group", by, col: m ? plan.col : null, measure: m ?? "count", groups, more };
    }
    default: {
      const sorted = sortIdx(ds, idx, plan.sort);
      return { ...base, kind: "rows", rows: sorted.slice(0, plan.limit ?? DATA_LIMITS.show), shown: Math.min(sorted.length, plan.limit ?? DATA_LIMITS.show) };
    }
  }
}

// A plan -> the sentence a result is headed with (fixed template, no generated prose).
export function describe(ds, plan) {
  const c = (i) => `«${columnLabel(ds, i)}»`;
  const head = {
    count: "Filas", unique: `Valores distintos de ${c(plan.col)}`, empty: `Celdas vacías en ${c(plan.col)}`, duplicates: `Valores repetidos en ${c(plan.col)}`,
    sum: `Suma de ${c(plan.col)}`, avg: `Promedio de ${c(plan.col)}`, min: `Mínimo de ${c(plan.col)}`, max: `Máximo de ${c(plan.col)}`,
    group: `${plan.measure && plan.measure !== "count" ? `${MEASURES[plan.measure]} de ${c(plan.col)}` : "Filas"} por ${c(plan.by)}`,
  }[plan.op] ?? "Filas";
  const bits = [
    ...(plan.filters ?? []).map((f) => (f.mode === "empty" ? `${c(f.col)} vacío` : f.mode === "nonempty" ? `${c(f.col)} con valor` : `${c(f.col)} ${f.mode === "contains" ? "contiene" : "="} «${f.value}»`)),
    plan.search ? `con «${plan.search}»` : null,
    plan.sort ? `ordenado por ${c(plan.sort.col)} ${plan.sort.dir === "desc" ? "(mayor a menor)" : "(menor a mayor)"}` : null,
  ].filter(Boolean);
  return bits.length ? `${head} · ${bits.join(" · ")}` : head;
}

// Why a figure must not be read as the whole file.
export function scopeNote(ds, result) {
  if (result?.complete === false) return `Calculado sobre las primeras ${ds.rows.length.toLocaleString("es-MX")} filas: el archivo tiene más y no se leyeron.`;
  return null;
}

// --- questions in Spanish ------------------------------------------------------------------------------------------
const WORDS = {
  unique: /\b(unico|unica|unicos|unicas|distinto|distintos|distinta|distintas|diferente|diferentes)\b/,
  empty: /\b(vacio|vacia|vacios|vacias|en blanco|sin dato|sin datos|faltan|falta|faltante|faltantes)\b/,
  dup: /\b(duplicado|duplicada|duplicados|duplicadas|repetido|repetida|repetidos|repetidas)\b/,
  sum: /\b(suma|sumar|total de|sumatoria)\b/,
  avg: /\b(promedio|media|promediar)\b/,
  min: /\b(minimo|menor|mas bajo|mas barato)\b/,
  max: /\b(maximo|mayor|mas alto|mas caro)\b/,
  count: /\b(cuantos|cuantas|cuenta|contar|conteo|numero de|cantidad de)\b/,
  group: /\b(agrupa|agrupar|agrupado|agrupados|por cada|desglosa|desglose|separa por|distribucion|por)\b/,
  sort: /\b(ordena|ordenar|ordenado|ordenados|clasifica)\b/,
  desc: /\b(descendente|mayor a menor|de mayor|mas grandes|mas altos|los mayores)\b/,
  asc: /\b(ascendente|menor a mayor|de menor|mas chicos|mas pequenos|los menores)\b/,
  rows: /\b(ver|muestra|muestrame|mostrar|lista|listar|ensename|filas|registros|todo|todos)\b/,
  reset: /\b(quita|quitar|limpia|limpiar|reinicia|borra|sin filtros|todo de nuevo)\b/,
  search: /\b(busca|buscar|encuentra|encontrar|donde diga|que diga|que contenga|contiene)\b/,
  chart: /\b(grafica|grafico|graficar|barras|pastel|circular|dona)\b/,
  exportw: /\b(exporta|exportar|descarga|descargar)\b/,
  only: /\b(solo|solamente|unicamente|filtra|filtrar|donde|con|de|en)\b/,
};

// Finds the column a phrase names: the header contained in the text (longest first), then token-level fuzzy matches.
function findColumn(ds, text, taken = new Set()) {
  const t = ` ${norm(text)} `;
  const heads = ds.columns.map((c) => ({ c, h: norm(c.name) })).filter((x) => x.h && !taken.has(x.c.index)).sort((a, b) => b.h.length - a.h.length);
  const whole = heads.find((x) => t.includes(` ${x.h} `) || t.includes(` ${x.h}s `) || (x.h.endsWith("s") && t.includes(` ${x.h.slice(0, -1)} `)));
  if (whole) return whole.c.index;
  const toks = t.split(" ").filter((w) => w.length >= 4);
  let best = null;
  for (const x of heads) {
    const hw = x.h.split(" ").filter((w) => w.length >= 3);
    const score = hw.filter((w) => toks.some((k) => k === w || k === `${w}s` || `${k}s` === w || (k.length >= 5 && w.startsWith(k)))).length / (hw.length || 1);
    if (score > (best?.score ?? 0.5)) best = { index: x.c.index, score };
  }
  return best?.index ?? null;
}

// "solo Activo", "estado = pendiente": a value that exists in a low-variety column.
function findValue(ds, text) {
  const want = norm(text);
  if (!want) return null;
  for (const c of ds.columns) {
    if (c.type === "id" || c.type === "number") continue;
    const seen = new Set();
    for (const r of ds.rows) { const v = norm(r[c.index]); if (v) seen.add(v); if (seen.size > 60) break; }
    if (seen.size <= 60 && seen.has(want)) return { col: c.index, value: ds.rows.find((r) => norm(r[c.index]) === want)[c.index], mode: "eq" };
  }
  return null;
}

// text, current dataset, previous plan (for follow-ups) -> { plan, chart, action, note } | null. `follow` is true when the
// phrase only changed the plan on screen.
export function parseQuestion(text, ds, prev = null) {
  const t = norm(text);
  if (!t) return null;
  const has = (k) => WORDS[k].test(t);
  const colA = findColumn(ds, t);
  const colB = colA != null ? findColumn(ds, t.replace(norm(ds.columns[colA].name), " "), new Set([colA])) : null;
  const plan = prev ? { ...prev, filters: [...(prev.filters ?? [])] } : { op: "rows", filters: [] };
  const note = [];
  const out = { chart: has("chart") ? (/pastel|circular|dona/.test(t) ? "pie" : "bar") : null, action: has("exportw") ? "export" : null };
  if (has("reset")) { plan.filters = []; delete plan.search; delete plan.sort; plan.op = "rows"; note.push("sin filtros"); }
  let touched = Boolean(out.chart || out.action || has("reset"));

  const measure = ["sum", "avg", "min", "max"].find((k) => has(k) && !(k === "min" && has("max")));
  if (has("dup") && colA != null) { Object.assign(plan, { op: "duplicates", col: colA }); touched = true; }
  else if (has("empty") && colA != null) { Object.assign(plan, { op: "empty", col: colA }); touched = true; }
  else if (has("unique") && colA != null) { Object.assign(plan, { op: "unique", col: colA }); touched = true; }
  else if (has("group") && (colA != null || colB != null) && !has("sort")) {
    // The column after "por" / "por cada" is the grouping; the one before it (with a measure word) is what is measured.
    const at = Math.max(t.lastIndexOf(" por "), t.lastIndexOf("agrupa"), t.lastIndexOf("desglosa"));
    const byAfter = at >= 0 ? findColumn(ds, t.slice(at)) : null;
    const by = byAfter ?? (measure && colB != null ? colB : colA);
    const m = measure ? (byAfter != null ? findColumn(ds, t.slice(0, at), new Set([byAfter])) : colA !== by ? colA : colB) : null;
    Object.assign(plan, { op: "group", by, col: m ?? null, measure: m != null ? measure : "count" });
    touched = true;
  } else if (measure && colA != null) { Object.assign(plan, { op: measure, col: colA }); touched = true; }
  else if (has("count") && !has("group")) { Object.assign(plan, { op: "count" }); delete plan.col; touched = true; }
  if (!touched && has("rows") && !has("count") && colA == null) { plan.op = "rows"; delete plan.col; delete plan.by; touched = true; }
  if (has("sort") && colA != null) { plan.sort = { col: colA, dir: has("desc") ? "desc" : "asc" }; if (!["rows"].includes(plan.op)) plan.op = "rows"; touched = true; }
  if (has("search")) {
    const term = text.replace(/^.*?\b(busca(?:r)?|encuentra(?:r)?|contiene|que diga|donde diga)\b/i, "").replace(/^[\s:«"']+|[\s»"'.?]+$/g, "");
    if (term) { plan.search = term; plan.op = plan.op === "count" ? "count" : "rows"; touched = true; }
  }
  if (!touched || (has("only") && !has("search"))) {
    // "solo Activo" / "estado = pendiente" / "solo este estado"
    const tail = t.replace(/^(.*\b)?(solo|solamente|unicamente|filtra|filtrar|donde|con|de|en)\b\s*/, "").replace(/^(el|la|los|las)\s+/, "");
    const eq = /^(.+?)\s*(?:=|es|igual a)\s*(.+)$/.exec(tail);
    let f = null;
    if (eq) { const c = findColumn(ds, eq[1]); if (c != null) f = { col: c, mode: "eq", value: text.slice(text.toLowerCase().lastIndexOf(eq[2].slice(0, 3))).trim() || eq[2] }; if (f) { const real = ds.rows.find((r) => norm(r[c]) === norm(eq[2])); if (real) f.value = real[c]; } }
    f = f ?? findValue(ds, tail);
    if (f) { plan.filters = [...plan.filters.filter((x) => x.col !== f.col), f]; touched = true; note.push(`${columnLabel(ds, f.col)} = ${f.value}`); }
  }
  if (!touched) return null;
  if (out.chart && plan.op !== "group") return { plan, ...out, needsGroup: true, note };
  return { plan, ...out, note };
}

// --- comparison of two datasets ------------------------------------------------------------------------------------
// keysA/keysB: column indexes that identify a row; fields: [{ a, b }] pairs of columns whose values must agree.
const keyOf = (ds, row, cols) => cols.map((c) => norm(row[c] ?? "")).join("");
export function compareDatasets(A, B, { keysA, keysB, fields = [] }) {
  const index = (ds, keys) => {
    const map = new Map();
    const blank = [];
    const dups = new Map();
    ds.rows.forEach((row, i) => {
      if (keys.every((c) => !row[c])) { blank.push(i); return; }
      const k = keyOf(ds, row, keys);
      if (map.has(k)) (dups.get(k) ?? dups.set(k, [map.get(k)]).get(k)).push(i);
      else map.set(k, i);
    });
    return { map, blank, dups };
  };
  const a = index(A, keysA);
  const b = index(B, keysB);
  const same = (va, vb, fa, fb) => {
    if (norm(va) === norm(vb)) return true;
    if (A.columns[fa].type === "number" && B.columns[fb].type === "number") { const x = numberOf(A, fa, va); const y = numberOf(B, fb, vb); return x != null && x === y; }
    if (A.columns[fa].type === "date" && B.columns[fb].type === "date") { const x = dateKey(A, fa, va); return x != null && x === dateKey(B, fb, vb); }
    return false;
  };
  const matches = [];
  const onlyA = [];
  for (const [k, ia] of a.map) {
    const ib = b.map.get(k);
    if (ib == null) { onlyA.push(ia); continue; }
    const diffs = fields.filter((f) => !same(A.rows[ia][f.a] ?? "", B.rows[ib][f.b] ?? "", f.a, f.b)).map((f) => ({ a: f.a, b: f.b, valueA: A.rows[ia][f.a] ?? "", valueB: B.rows[ib][f.b] ?? "" }));
    matches.push({ rowA: ia, rowB: ib, diffs });
  }
  const onlyB = [...b.map].filter(([k]) => !a.map.has(k)).map(([, ib]) => ib);
  return {
    matches, onlyA, onlyB,
    different: matches.filter((m) => m.diffs.length),
    duplicatesA: [...a.dups.values()], duplicatesB: [...b.dups.values()],
    emptyA: a.blank, emptyB: b.blank,
    complete: A.complete && B.complete,
    totals: { a: A.rows.length, b: B.rows.length },
  };
}

// --- export ---------------------------------------------------------------------------------------------------------
const csvCell = (v) => { const s = String(v ?? ""); return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCsv = (header, rows) => `﻿${[header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n")}`;

// A result -> { header, rows } of text cells for a file or the clipboard.
export function resultTable(ds, result) {
  if (result.kind === "rows") return { header: ds.headers, rows: result.rows.map((i) => ds.rows[i]) };
  if (result.kind === "group") return { header: [columnLabel(ds, result.by), "Filas", ...(result.measure !== "count" ? [`${MEASURES[result.measure]} de ${columnLabel(ds, result.col)}`] : [])], rows: result.groups.map((g) => [g.label, g.count, ...(result.measure !== "count" ? [g.value] : [])]) };
  if (result.kind === "duplicates") return { header: [columnLabel(ds, result.col), "Veces", "Filas"], rows: result.groups.map((g) => [g.value, g.rows.length, g.rows.map((i) => ds.rowNumbers[i]).join(" ")]) };
  if (result.kind === "unique") return { header: [columnLabel(ds, result.col), "Veces"], rows: result.values.map((v) => [v.value, v.count]) };
  if (result.kind === "empty") return { header: ["Fila", ...ds.headers], rows: result.rows.map((i) => [ds.rowNumbers[i], ...ds.rows[i]]) };
  return { header: ["Resultado"], rows: [[result.value]] };
}
