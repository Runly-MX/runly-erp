// What a record needs shown besides its columns: alerts, joined subtitle, status colour.
import { getByPath } from "./table-card-columns.js";
import { accentFor } from "./records-view-format.js";
import { resolveColorHex } from "./runly-form-utils.js";

const TONES = new Set(["bad", "warn", "info"]);
const isBlankValue = (value) => value === null || (typeof value === "string" && value.trim() === "");

function ruleMatches(rule, value) {
  // A field the API did not send says nothing about the record.
  if (value === undefined) return false;
  if (rule.blank === true) return isBlankValue(value);
  if (Array.isArray(rule.in)) return rule.in.includes(value);
  return Object.prototype.hasOwnProperty.call(rule, "equals") && value === rule.equals;
}

export function resolveAlerts(rules, row) {
  if (!Array.isArray(rules)) return [];
  return rules
    .filter((rule) => rule?.field && rule.label && ruleMatches(rule, getByPath(row, rule.field)))
    .map((rule) => ({ label: rule.label, tone: TONES.has(rule.tone) ? rule.tone : "warn" }));
}

export function joinFields(row, fields) {
  if (!Array.isArray(fields)) return "";
  return fields
    .map((field) => String(getByPath(row, field) ?? "").trim())
    .filter(Boolean)
    .join(" ");
}

const STATUS_COLORS = Object.fromEntries(
  [
    ["#059669", ["active", "vigente", "finalized"]],
    ["#b45309", ["maintenance", "pending", "expiring", "draft"]],
    ["#dc2626", ["expired", "retired", "suspended"]],
    ["#64748b", ["inactive", "disabled"]],
  ].flatMap(([color, values]) => values.map((value) => [value, color])),
);

export function statusColor(column, value) {
  const option = (column?.options ?? []).find((o) => String(o?.value ?? o) === String(value ?? ""));
  const declared = resolveColorHex(option?.color);
  if (declared) return declared;
  const known = STATUS_COLORS[String(value ?? "").toLowerCase()];
  if (known) return known;
  return column?.options?.length ? accentFor(column, value) : null;
}
