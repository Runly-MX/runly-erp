// Module Builder — pure helpers of the "Listas" section (entity.list). The rules
// live in @runly/module-compiler (list-config.js); this only keeps a draft free of
// dead references and feeds the preview with sample rows.
import { toLocalIso } from "@runly/core";
import {
  LIST_ALERT_CONDITIONS,
  LIST_SORT_SYSTEM_FIELDS,
  isListImageField,
  isListSortableField,
  isSameModuleRelation,
  listAlertConditions,
  listFormatOptions,
  resolveEntityList,
  resolveLabelField,
  suggestEntityList,
} from "@runly/module-compiler/browser";

export const isReadable = (field) => field.type !== "json" && field.type !== "file";
export const isColumnField = (field) => field.type !== "json";
export const isSelect = (field) => field.type === "select";
export const isUnlessField = (field) => field.type === "select" || field.type === "boolean";

export function optionsOf(field) {
  if (field?.type === "boolean") return [{ value: true, label: "Sí" }, { value: false, label: "No" }];
  return (field?.options ?? []).map((option) => (typeof option === "object" ? { value: option.value, label: option.label ?? String(option.value) } : { value: option, label: String(option) }));
}

export const listDraft = (entity) => entity.list ?? suggestEntityList(entity);

export function pruneList(list, fields) {
  const byKey = new Map((fields ?? []).map((field) => [field.key, field]));
  const ok = (key, accept = () => true) => byKey.has(key) && accept(byKey.get(key));
  const next = { ...list };
  const keep = (prop, value) => { if (value === undefined) delete next[prop]; else next[prop] = value; };
  const single = (prop, accept) => keep(prop, ok(next[prop], accept) ? next[prop] : undefined);
  const many = (items) => (items?.length ? items : undefined);

  single("primaryField", isReadable);
  single("subtitleField", isReadable);
  single("statusField", isSelect);
  single("counters", isSelect);
  single("imageField", isListImageField);
  keep("folders", ok(next.folders?.field, isSameModuleRelation) ? next.folders : undefined);
  keep("columns", many(next.columns?.filter((column, index, all) => ok(column.field, isColumnField) && all.findIndex((other) => other.field === column.field) === index)));
  keep("filters", many(next.filters?.filter((key) => ok(key, isSelect))));

  if (next.card) {
    const card = { ...next.card };
    const facts = card.facts?.filter((key) => ok(key, isReadable));
    const footer = Object.fromEntries(Object.entries(card.footer ?? {}).filter(([, key]) => ok(key, isReadable)));
    if (facts?.length) card.facts = facts; else delete card.facts;
    if (Object.keys(footer).length) card.footer = footer; else delete card.footer;
    if (!card.icon) delete card.icon;
    keep("card", Object.keys(card).length ? card : undefined);
  }

  keep("alerts", many(next.alerts?.flatMap((alert) => {
    const field = byKey.get(alert.field);
    if (!field) return [];
    const allowed = listAlertConditions(field);
    if (LIST_ALERT_CONDITIONS.some((condition) => alert[condition] !== undefined && !allowed.includes(condition))) return [];
    if (!alert.unless || ok(alert.unless.field, isUnlessField)) return [alert];
    const rest = { ...alert };
    delete rest.unless;
    return [rest];
  })));

  const sortField = next.defaultSort?.field;
  keep("defaultSort", sortField && (LIST_SORT_SYSTEM_FIELDS.includes(sortField) || ok(sortField, isListSortableField)) ? next.defaultSort : undefined);
  return next;
}

// ── Preview data ────────────────────────────────────────────────────────────

const DAY_OFFSETS = [-5, 3, 12, 40, 0, 22];

function dayAt(offset) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return toLocalIso(date);
}

const relatedId = (field, n) => `rel-${field.key}-${n}`;
const relatedName = (field, entities, n) => `${entities.find((item) => item.key === field.targetEntity)?.label || field.label || field.key} ${n}`;

function sampleValue(field, index) {
  const format = listFormatOptions(field)[0];
  if (format === "date") return dayAt(DAY_OFFSETS[index % DAY_OFFSETS.length]);
  if (format === "datetime") return `${dayAt(DAY_OFFSETS[index % DAY_OFFSETS.length])}T12:00:00`;
  if (format === "currency") return (index + 1) * 325.5;
  if (format === "number") return (index + 1) * 7;
  const options = optionsOf(field);
  switch (field.type) {
    case "select": return options.length ? options[index % options.length].value : null;
    case "multiselect": return options.length ? [options[index % options.length].value] : [];
    case "boolean": return index % 2 === 0;
    case "email": return `correo${index + 1}@ejemplo.com`;
    case "phone": return `55 1234 56${String(index + 10)}`;
    case "color": return ["#2563EB", "#16A34A", "#F59E0B"][index % 3];
    case "file":
    case "json": return null;
    default: return `${field.label || field.key} ${index + 1}`;
  }
}

export function sampleRows(entity, entities, count = 6) {
  const blanks = new Set((resolveEntityList(entity).alerts ?? []).filter((alert) => alert.blank).map((alert) => alert.field));
  return Array.from({ length: count }, (_, index) => {
    const row = { id: `muestra-${index + 1}`, enabled: true, created_at: `${dayAt(-index)}T09:00:00`, updated_at: `${dayAt(-index)}T10:00:00` };
    for (const field of entity.fields ?? []) {
      // One row lacks what a "blank" alert watches, so the alert shows.
      if (index === 3 && blanks.has(field.key)) { row[field.key] = null; continue; }
      if (field.type === "relation") {
        const n = (index % 3) + 1;
        row[field.key] = relatedId(field, n);
        row[`${field.key}__label`] = relatedName(field, entities, n);
      } else row[field.key] = sampleValue(field, index);
    }
    return row;
  });
}

// What the generated list route (or the folder request) would answer for `url`.
export function sampleResponse(url, entity, entities, rows) {
  const params = new URL(url, "http://preview.invalid").searchParams;
  const list = listDraft(entity);
  // Only the table pages; the folder tree asks for its options without `page`.
  if (!params.has("page")) {
    const field = (entity.fields ?? []).find((item) => item.key === list.folders?.field);
    if (!field) return { data: [] };
    const target = entities.find((item) => item.key === field.targetEntity);
    const labelField = resolveLabelField(target, field.labelField) ?? "name";
    return { data: [1, 2, 3].map((n) => ({ id: relatedId(field, n), [labelField]: relatedName(field, entities, n) })) };
  }

  const term = (params.get("search") ?? "").toLowerCase();
  const filterRows = (skip) => rows.filter((row) => (entity.fields ?? []).every(({ key }) => key === skip || !params.get(key) || String(row[key]) === params.get(key))
    && (!term || Object.values(row).some((value) => typeof value === "string" && value.toLowerCase().includes(term))));

  const data = filterRows();
  const sortBy = params.get("sortBy") || list.defaultSort?.field;
  if (sortBy) {
    const sign = (params.get("sortDir") || list.defaultSort?.direction) === "desc" ? -1 : 1;
    data.sort((a, b) => sign * String(a[sortBy] ?? "").localeCompare(String(b[sortBy] ?? ""), "es", { numeric: true }));
  }
  const page = Number(params.get("page")) || 1;
  const pageSize = Number(params.get("pageSize")) || 20;
  const response = { data: data.slice((page - 1) * pageSize, page * pageSize), pagination: { page, pageSize, total: data.length } };
  if (list.counters) {
    const counts = {};
    for (const row of filterRows(list.counters)) counts[row[list.counters]] = (counts[row[list.counters]] ?? 0) + 1;
    response.meta = { counts };
  }
  return response;
}
