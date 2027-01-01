// How RunlyDetail (hero facts and field rows) displays a stored value.
import { StatusPill } from "../components/StatusPill.jsx";
import { ColorValue } from "./ColorValue.jsx";
import { normalizeSelectOptions } from "./table-select-columns.js";
import { statusColor } from "./record-summary.js";
import { formatDetailDate, formatDetailCurrency } from "./detail-relation-sections.jsx";
import { matchesVisibilityRule } from "./visibility-rules.js";

export const STATUS_LABELS = {
  active: "Activo",
  inactive: "Inactivo",
  maintenance: "En mantenimiento",
  retired: "Retirado",
  pending: "Pendiente",
  disabled: "Desactivado",
  draft: "Borrador",
  finalized: "Finalizado",
  available: "Disponible",
  assigned: "Asignado",
  lost: "Perdido",
  stolen: "Robado",
  disposed: "Desechado",
};

export function renderValue(field, value, record = {}) {
  if (value === undefined || value === null || value === "") return "—";
  if (field?.type === "boolean") return value ? "Sí" : "No";

  if (field?.type === "date") return formatDetailDate(value, false);
  if (field?.type === "datetime") return formatDetailDate(value, true);

  if (field?.type === "currency" || field?.type === "decimal") {
    return formatDetailCurrency(value, record.currency);
  }

  if (field?.type === "number" || field?.type === "integer") {
    const n = Number(value);
    if (!Number.isFinite(n)) return String(value);
    return new Intl.NumberFormat("es-MX").format(n);
  }

  if (field?.type === "select" && Array.isArray(field?.options)) {
    const options = normalizeSelectOptions(field.options);
    const found = options.find((o) => String(o.value) === String(value));
    if (found?.label) return <StatusPill label={found.label} color={statusColor({ options }, value)} />;
  }

  if (field?.type === "color") return <ColorValue value={value} />;

  if (typeof value === "object") return JSON.stringify(value);
  const str = String(value);
  const label = STATUS_LABELS[str.toLowerCase()];
  if (label) return <StatusPill label={label} color={statusColor({}, str)} />;
  return str;
}

// Plain text of a displayed value, for the card "copy all" button.
export function plainValue(field, value, record) {
  if (field?.type === "document-link") return value?.reference || value?.number || "";
  if (field?.type === "file-asset") return "";
  if (field?.type === "select" && Array.isArray(field?.options)) {
    const found = normalizeSelectOptions(field.options).find((o) => String(o.value) === String(value));
    if (found?.label) return String(found.label);
  }
  const rendered = renderValue(field, value, record);
  if (typeof rendered === "string") return rendered === "—" ? "" : rendered;
  return value != null && typeof value !== "object" ? String(value) : "";
}

// Fields of a "fields" section that its visibility rules allow.
export function shownFields(section, fieldMap, data) {
  return (section.fields ?? [])
    .map((name) => fieldMap.get(name))
    .filter(
      (field) =>
        field &&
        !(field.visibleWhen && !matchesVisibilityRule(field.visibleWhen, data)) &&
        !(field.hiddenWhen && matchesVisibilityRule(field.hiddenWhen, data)),
    );
}

// "Label: value" lines for every visible, non-empty field of a fields section.
export function sectionCopyText(section, fieldMap, data) {
  if (section.type !== "fields") return null;
  const lines = [];
  for (const field of shownFields(section, fieldMap, data)) {
    const text = plainValue(field, data[field.name], data).trim();
    if (text) lines.push(`${field.label}: ${text}`);
  }
  return lines.length ? lines.join("\n") : null;
}
