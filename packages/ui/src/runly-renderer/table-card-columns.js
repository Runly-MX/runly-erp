// Shared column roles + text formatting for RunlyTable's list ("cards") and
// grid views, so both pick the same title/photo/status columns.
import { stripMarkdown } from "./renderer-adapters.js";
import { formatTableDate } from "../lib/utils.js";
import { colorName } from "../lib/color-name.js";

const STATUS_LABELS = {
  active: "Activo",
  inactive: "Inactivo",
  maintenance: "En mantenimiento",
  retired: "Retirado",
  pending: "Pendiente",
  disabled: "Desactivado",
  draft: "Borrador",
  finalized: "Finalizado",
};

export const isImageColumn = (col) => col?.type === "image" || col?.type === "image-asset";

export function getByPath(input, path) {
  if (!path) return undefined;
  return String(path)
    .split(".")
    .filter(Boolean)
    .reduce((acc, key) => (acc == null ? undefined : acc[key]), input);
}

// The title is the link column (the record's name), never the photo column —
// an image-asset column holds a file id, not something to read.
// `statusField` (schema.statusField) picks the badge column explicitly;
// otherwise a column named status/estado/published is used.
// `card` (schema.card) picks facts and footer among `allColumns`, hidden or not.
export function pickCardColumns(columns, subtitleField = null, statusField = null, { card = null, allColumns = columns } = {}) {
  const image = columns.find(isImageColumn) ?? null;
  const color = columns.find((c) => c.type === "color") ?? null;
  const status = statusField
    ? (columns.find((c) => c.field === statusField) ?? null)
    : (columns.find((c) => /^(status|estado|published)$/i.test(c.field)) ?? null);
  // Alerts have their own place, never title or facts.
  const reserved = new Set([image, color, status, ...columns.filter((c) => c.type === "alerts")].filter(Boolean));
  const primary =
    columns.find((c) => c.isLink && !reserved.has(c)) ??
    columns.find((c) => !reserved.has(c)) ??
    null;
  if (primary) reserved.add(primary);
  const subtitleFields = card?.subtitleFields?.length ? card.subtitleFields : null;
  const subtitle = !subtitleFields && subtitleField
    ? (columns.find((c) => c.field === subtitleField && !reserved.has(c)) ?? null)
    : null;
  if (subtitle) reserved.add(subtitle);
  const byField = (field) => (field ? (allColumns.find((c) => c.field === field) ?? null) : null);
  const footerStart = byField(card?.footer?.start);
  const footerEnd = byField(card?.footer?.end);
  const used = new Set(
    [...reserved, footerStart, footerEnd].filter(Boolean).map((c) => c.field).concat(subtitleFields ?? []),
  );
  const details = card?.facts
    ? card.facts.map(byField).filter((c) => c && c.type !== "alerts" && !used.has(c.field)).slice(0, 4)
    : columns.filter((c) => !used.has(c.field));
  return { primary, subtitle, status, color, image, details, footerStart, footerEnd };
}

function renderValue(value) {
  if (value === undefined || value === null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Sí" : "No";
  if (Array.isArray(value)) return value.length ? value.map(String).join(", ") : "—";
  if (typeof value === "object") return JSON.stringify(value);
  const str = String(value);
  return STATUS_LABELS[str.toLowerCase()] ?? str;
}

function formatCurrency(value, currencyCode = "MXN") {
  if (value === undefined || value === null || value === "") return "—";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "—";
  const code = currencyCode && /^[A-Z]{3}$/.test(String(currencyCode).toUpperCase())
    ? String(currencyCode).toUpperCase()
    : "MXN";
  return new Intl.NumberFormat("es-MX", { style: "currency", currency: code }).format(amount);
}

export function formatCellText(col, row) {
  const value = getByPath(row, col?.field);
  if (!col) return "—";
  if (typeof col.text === "function") return col.text(row) || "—";
  if (col.type === "date") return formatTableDate(value, false);
  if (col.type === "datetime") return formatTableDate(value, true);
  if (col.type === "currency" || col.type === "decimal") return formatCurrency(value, row?.currency);
  if (col.type === "select" && col.options) {
    const opt = col.options.find((o) => String(o.value) === String(value ?? ""));
    return opt?.label ?? renderValue(value);
  }
  if (col.type === "markdown") return stripMarkdown(value);
  if (col.type === "color" && String(value ?? "").startsWith("#")) return colorName(value) ?? String(value);
  return renderValue(value);
}
