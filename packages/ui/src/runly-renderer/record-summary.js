// What a record needs shown besides its columns: alerts, joined subtitle, status colour.
import { localIso } from "../components/date-range-shared.js";
import { getByPath } from "./table-card-columns.js";
import { accentFor } from "./records-view-format.js";
import { resolveColorHex } from "./runly-form-utils.js";
import { replacePathTokens } from "./detail-presentation.js";

const TONES = new Set(["bad", "warn", "info"]);
const isBlankValue = (value) => value === null || (typeof value === "string" && value.trim() === "");

const DAY_MS = 86_400_000;
const dayNumber = (iso) => Date.parse(`${iso}T00:00:00Z`) / DAY_MS;

// Whole days from today to a date value: negative when it has passed. A date column travels as
// UTC midnight and names that calendar day; a datetime counts as its local day.
export function daysUntil(value, today = localIso(new Date())) {
  if (isBlankValue(value) || value === undefined) return null;
  const text = value instanceof Date ? value.toISOString() : String(value);
  const calendarDay = /^(\d{4}-\d{2}-\d{2})(T00:00(:00(\.0+)?)?(Z|\+00:?00)?)?$/.exec(text)?.[1];
  const day = calendarDay ?? (Number.isNaN(Date.parse(text)) ? null : localIso(new Date(text)));
  return day ? dayNumber(day) - dayNumber(today) : null;
}

function ruleMatches(rule, value, row) {
  // A field the API did not send says nothing about the record.
  if (value === undefined) return false;
  if (rule.unless?.field && (rule.unless.in ?? []).includes(getByPath(row, rule.unless.field))) return false;
  if (rule.overdue === true || Number.isInteger(rule.dueWithin)) {
    const days = daysUntil(value);
    if (days === null) return false;
    return rule.overdue === true ? days < 0 : days >= 0 && days <= rule.dueWithin;
  }
  if (rule.blank === true) return isBlankValue(value);
  if (Array.isArray(rule.in)) return rule.in.includes(value);
  return Object.prototype.hasOwnProperty.call(rule, "equals") && value === rule.equals;
}

export function resolveAlerts(rules, row) {
  if (!Array.isArray(rules)) return [];
  return rules
    .filter((rule) => rule?.field && rule.label && ruleMatches(rule, getByPath(row, rule.field), row))
    .map((rule) => {
      const action = resolveAlertAction(rule.action, row);
      return {
        label: rule.label,
        tone: TONES.has(rule.tone) ? rule.tone : "warn",
        // Facts the alert already states; the hero does not repeat them.
        covers: Array.isArray(rule.covers) ? rule.covers : [rule.field],
        ...(rule.detail ? { detail: String(rule.detail) } : {}),
        ...(action ? { action } : {}),
      };
    });
}

function resolveAlertAction(action, row) {
  if (!action?.label) return null;
  if (action.edit === true) return { label: action.label, edit: true };
  if (!action.hrefTemplate) return null;
  const href = replacePathTokens(action.hrefTemplate, row);
  return /:[A-Za-z_]/.test(href) ? null : { label: action.label, href };
}

const plain = (text) => String(text ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

// Lucide icon name for a record without photo: a name, or
// { field, map: [[substring, name]], fallback } matched without accents or case.
export function resolveRecordIcon(config, row) {
  if (typeof config === "string") return config.trim() || null;
  if (!config || typeof config !== "object") return null;
  const value = plain(config.field ? getByPath(row, config.field) : "");
  const match = (Array.isArray(config.map) ? config.map : []).find(([part]) => part && value.includes(plain(part)));
  return match?.[1] ?? config.fallback ?? null;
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
    ["#059669", ["active", "activo", "activa", "vigente", "finalized", "available"]],
    ["#2563eb", ["assigned"]],
    ["#b45309", ["maintenance", "pending", "expiring", "draft"]],
    ["#dc2626", ["expired", "retired", "suspended", "lost", "stolen"]],
    ["#64748b", ["inactive", "inactivo", "inactiva", "disabled", "disposed"]],
  ].flatMap(([color, values]) => values.map((value) => [value, color])),
);

export function statusColor(column, value) {
  const option = (column?.options ?? []).find((o) => String(o?.value ?? o) === String(value ?? ""));
  const declared = resolveColorHex(option?.color);
  if (declared) return declared;
  const known = STATUS_COLORS[String(value ?? "").toLowerCase()] ?? STATUS_COLORS[String(option?.label ?? "").toLowerCase()];
  if (known) return known;
  return column?.options?.length ? accentFor(column, value) : null;
}
