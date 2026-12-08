// Pure helpers of the Home results surface (Home 2.1 Q2): which presentation a
// result gets, what clicking a group drills into, how a chip is removed and how
// the result is copied. No React, unit-tested with node --test.

export const CHART_MAX_BARS = 20;
export const PIE_MAX_SLICES = 6;

// Deterministic presentation: the person's choice when it fits the data, otherwise the rule.
// -> { mode: 'number'|'table'|'bar'|'pie'|'line', note }
export function presentationFor(plan, result) {
  if (!result) return { mode: plan?.present ?? "table", note: null };
  if (result.kind === "number") return { mode: "number", note: null };
  if (result.kind === "list" || result.duplicates) return { mode: "table", note: null };
  const asked = plan?.present;
  const n = result.groups.length;
  if (asked === "table") return { mode: "table", note: null };
  if (result.kind === "series") return { mode: asked === "bar" ? "bar" : "line", note: null };
  if (asked === "pie") {
    if (n <= PIE_MAX_SLICES && !result.more) return { mode: "pie", note: null };
    return { mode: "bar", note: `Una gráfica circular solo es legible con hasta ${PIE_MAX_SLICES} partes; se muestra en barras.` };
  }
  if (asked === "bar" || asked === "line") return { mode: "bar", note: n > CHART_MAX_BARS ? `La gráfica muestra los ${CHART_MAX_BARS} grupos más grandes; la tabla tiene todos.` : null };
  if (n === 0) return { mode: "table", note: null };
  return n <= 12 ? { mode: "bar", note: null } : { mode: "table", note: null };
}

// Group row -> the plan listing its records, or null when that group cannot be filtered (e.g. "Sin marca").
// The server attaches the filter each group stands for (group.drill); the browser never derives one.
export function drillPlan(plan, result, group) {
  const drill = group?.drill;
  if (!drill?.filters) return null;
  const next = { ...plan, op: "list", filters: drill.replace ? { ...drill.filters } : { ...plan.filters, ...drill.filters }, page: 1 };
  delete next.groupBy;
  delete next.present;
  delete next.measure;
  delete next.field;
  if (drill.clearPeriod) delete next.period;
  return next;
}

// Removing a chip removes exactly that filter (a period chip removes the period).
export function withoutChip(plan, chip) {
  const next = { ...plan, filters: { ...plan.filters }, page: 1 };
  if (chip.period || chip.key === "period") delete next.period;
  else delete next.filters[chip.key];
  return next;
}

// A value pasted into Excel that starts with = + @ (or - and is not a number) would run as a formula: quoted, as the
// server's CSV export does (csvCell).
const cell = (v) => {
  const s = String(v ?? "").replace(/[\t\r\n]+/g, " ");
  return /^[=+@]/.test(s) || (/^-/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) ? `'${s}` : s;
};

// Tab-separated text for the clipboard (pastes as a table in spreadsheets). Labels come from the source.
const TAB = String.fromCharCode(9);
const NL = String.fromCharCode(10);
const tsv = (rows) => rows.map((row) => row.map(cell).join(TAB)).join(NL);
export function resultToTsv(result, source) {
  const many = source?.noun?.[1] ?? "registros";
  const m = result.measure;
  if (result.kind === "number") return tsv([[source?.countLabel ?? "Total", result.total], ...(m ? [[m.label, result.value]] : [])]);
  if (result.kind === "list") {
    const cols = source?.columns ?? [];
    return tsv([cols.map((c) => c.label), ...result.rows.map((r) => cols.map((c) => r[c.key]))]);
  }
  return tsv([[result.dimensionLabel, many.charAt(0).toUpperCase() + many.slice(1), ...(m ? [m.label] : [])], ...result.groups.map((g) => [g.label, g.count, ...(m ? [g.value] : [])])]);
}

const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
const NOTE_ROWS = 50;

// The result as a note body (fixed template, no generated prose): title, filters, figures and the table.
export function resultToHtml({ title, chips = [], result, source, stamp }) {
  const many = source?.noun?.[1] ?? "registros";
  const m = result.measure;
  const fmt = (n) => new Intl.NumberFormat("es-MX", { maximumFractionDigits: 2 }).format(n ?? 0);
  const head = (cells) => `<tr>${cells.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>`;
  const row = (cells) => `<tr>${cells.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`;
  const parts = [
    `<p>Consulta de ${esc(source?.label ?? "Runly")} · ${esc(stamp)}</p>`,
    `<p><strong>Filtros:</strong> ${chips.length ? chips.map((c) => esc(c.label)).join(" · ") : "ninguno"}</p>`,
    `<p><strong>${esc(source?.countLabel ?? "Total")}:</strong> ${fmt(result.total)}${m ? ` · <strong>${esc(m.label)}:</strong> ${fmt(result.value)}` : ""}</p>`,
  ];
  if (result.kind === "list") {
    const cols = source?.columns ?? [];
    parts.push(`<table>${head(cols.map((c) => c.label))}${result.rows.slice(0, NOTE_ROWS).map((r) => row(cols.map((c) => r[c.key] ?? ""))).join("")}</table>`);
    if (result.total > Math.min(result.rows.length, NOTE_ROWS)) parts.push(`<p>Se incluyen ${Math.min(result.rows.length, NOTE_ROWS)} de ${fmt(result.total)} ${esc(many)}.</p>`);
  } else if (result.groups) {
    parts.push(`<table>${head([result.dimensionLabel, many, ...(m ? [m.label] : [])])}${result.groups.slice(0, NOTE_ROWS).map((g) => row([g.label, fmt(g.count), ...(m ? [fmt(g.value)] : [])])).join("")}</table>`);
  }
  parts.push(`<p>Datos tomados de Runly al ${esc(stamp)} con tus permisos; pueden cambiar después.</p>`);
  return `<h2>${esc(title)}</h2>${parts.join("")}`;
}
