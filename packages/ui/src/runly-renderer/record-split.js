// Pure logic of the list + record split view.
import { formatCellText, getByPath, pickCardColumns } from "./table-card-columns.js";
import { joinFields, resolveAlerts, resolveRecordIcon, statusColor } from "./record-summary.js";

// Width of the content area (not the viewport) from which list and record fit side by side.
export const SPLIT_MIN_WIDTH = 1180;
export const fitsSplit = (width) => Number(width) >= SPLIT_MIN_WIDTH;

// Row index after Up / Down; -1 means focus is not on a row yet. null: not our key.
export function neighbourIndex(current, key, count) {
  if ((key !== "ArrowUp" && key !== "ArrowDown") || count < 1) return null;
  if (current < 0) return key === "ArrowDown" ? 0 : null;
  return Math.max(0, Math.min(count - 1, current + (key === "ArrowDown" ? 1 : -1)));
}

// What one list row shows, from the same TABLE schema keys as the table and cards.
export function buildListRow(row, columns, schema = {}) {
  const card = schema.card ?? null;
  const { primary, subtitle, status, image } = pickCardColumns(
    columns.filter((c) => c.defaultVisible !== false),
    schema.subtitleField ?? null,
    schema.statusField ?? null,
    { card, allColumns: columns },
  );
  const text = (column) => {
    const value = column ? formatCellText(column, row) : "—";
    return value === "—" ? "" : value;
  };
  const alerts = resolveAlerts(schema.alerts, row);
  return {
    id: row?.id ?? null,
    title: text(primary) || "Sin nombre",
    subtitle: card?.subtitleFields?.length ? joinFields(row, card.subtitleFields) : text(subtitle),
    statusLabel: text(status),
    statusColor: status ? statusColor(status, getByPath(row, status.field)) : null,
    alert: alerts[0] ?? null,
    moreAlerts: Math.max(0, alerts.length - 1),
    image,
    icon: resolveRecordIcon(card?.icon, row),
  };
}
