import { statusColor } from "./record-summary.js";

// schema.counters: { field, param?, options?, apiPath?, total? }
export function resolveCounters(schema, columns) {
  const raw = schema?.counters;
  if (!raw?.field) return null;
  const options = raw.options ?? columns.find((c) => c.field === raw.field)?.options ?? [];
  if (!options.length) return null;
  return {
    param: raw.param ?? raw.field,
    options,
    apiPath: raw.apiPath ?? null,
    total: raw.total ?? "Todos",
  };
}

export function readCounts(payload) {
  return payload?.meta?.counts ?? payload?.counts ?? null;
}

// The total (empty value clears the filter) and one counter per option.
export function buildCounterItems(counts, counters) {
  const total = Object.values(counts).reduce((sum, n) => sum + Number(n), 0);
  return [
    { value: "", label: counters.total, count: total, percent: null },
    ...counters.options.map((option) => {
      const count = Number(counts[option.value] ?? 0);
      return {
        value: String(option.value),
        label: option.label,
        // Same colour as the status badge of the rows.
        color: statusColor(counters, option.value) ?? undefined,
        count,
        percent: total ? Math.round((count / total) * 100) : 0,
      };
    }),
  ];
}
