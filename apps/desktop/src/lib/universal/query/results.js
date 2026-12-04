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
  if (asked === "bar" || asked === "line") return { mode: "bar", note: n > CHART_MAX_BARS ? `La gráfica muestra los ${CHART_MAX_BARS} grupos con más activos; la tabla tiene todos.` : null };
  if (n === 0) return { mode: "table", note: null };
  return n <= 12 ? { mode: "bar", note: null } : { mode: "table", note: null };
}

const DRILL = {
  brand: (k) => (k ? { brandId: k } : null),
  category: (k) => (k ? { categoryId: k } : null),
  location: (k) => (k ? { locationId: k } : null),
  area: (k) => ({ areaId: k ?? "__none__" }),
  status: (k) => (k ? { status: k } : null),
  adminStatus: (k) => (k ? { adminStatus: k } : null),
  createdMonth: (k) => {
    const [y, m] = String(k).split("-").map(Number);
    if (!y || !m) return null;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { createdFrom: `${k}-01`, createdTo: `${k}-${String(last).padStart(2, "0")}` };
  },
};

// Group row -> the plan listing its items, or null when that group cannot be filtered (e.g. "Sin marca").
export function drillPlan(plan, result, group) {
  if (result.duplicates) {
    const filters = { [result.dimension]: group.key, ...(plan.filters?.adminStatus ? { adminStatus: plan.filters.adminStatus } : {}) };
    return { v: 1, module: plan.module, entity: plan.entity, op: "list", filters };
  }
  const add = DRILL[result.dimension]?.(group.key);
  if (!add) return null;
  const next = { ...plan, op: "list", filters: { ...plan.filters, ...add }, page: 1 };
  delete next.groupBy;
  delete next.present;
  if (result.dimension === "createdMonth") delete next.period;
  return next;
}

// Removing a chip removes exactly that filter (a period chip removes the period).
export function withoutChip(plan, chip) {
  const next = { ...plan, filters: { ...plan.filters }, page: 1 };
  if (chip.period) delete next.period;
  else delete next.filters[chip.key];
  return next;
}

const cell = (v) => String(v ?? "").replace(/[\t\r\n]+/g, " ");

// Tab-separated text for the clipboard (pastes as a table in spreadsheets).
export function resultToTsv(result) {
  if (result.kind === "number") return `Total de activos\t${result.total}`;
  if (result.kind === "list") {
    const head = ["Nombre", "Número de activo", "Número de serie", "Marca", "Tipo", "Modelo", "Ubicación", "Área", "Estado"];
    return [head, ...result.rows.map((r) => [r.name, r.assetTag, r.serialNumber, r.brand, r.category, r.model, r.location, r.area, r.status])]
      .map((row) => row.map(cell).join("\t")).join("\n");
  }
  return [[result.dimensionLabel, "Activos"], ...result.groups.map((g) => [g.label, g.count])].map((row) => row.map(cell).join("\t")).join("\n");
}
