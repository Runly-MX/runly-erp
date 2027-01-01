import { Eye, Pencil, Power, PowerOff, Trash2 } from "lucide-react";
import { normalizeSpanishLabel } from "./renderer-adapters.js";
import { inferRowActionKind } from "./runly-table-helpers.jsx";

// The "..." menu of a row: the handlers the screen passed, labelled by schema.rowActions when declared.
export function buildRowMenuItems(row, { rowActions = [], openRow, onRowOpen, onEdit, onToggleEnabled, onDelete, deleteLabel, canDeleteRow }) {
  if (rowActions.length === 0) {
    return [
      openRow && {
        label: onRowOpen ? "Ver detalle" : "Ver",
        icon: Eye,
        onClick: () => openRow(row),
      },
      onEdit && {
        label: "Editar",
        icon: Pencil,
        onClick: () => onEdit(row),
      },
      onToggleEnabled && {
        label: row.enabled ? "Desactivar" : "Activar",
        icon: row.enabled ? PowerOff : Power,
        onClick: () => onToggleEnabled(row),
      },
      onDelete && {
        label: deleteLabel,
        icon: Trash2,
        variant: "destructive",
        onClick: () => onDelete(row),
      },
    ].filter(Boolean);
  }

  const deleteAllowed =
    onDelete &&
    (typeof canDeleteRow === "function" ? canDeleteRow(row) : true);
  const fallbackQueue = [
    openRow ? { kind: "view", icon: Eye, run: () => openRow(row) } : null,
    onEdit ? { kind: "edit", icon: Pencil, run: () => onEdit(row) } : null,
    onToggleEnabled
      ? {
          kind: "toggle",
          icon: row.enabled ? PowerOff : Power,
          run: () => onToggleEnabled(row),
        }
      : null,
    deleteAllowed
      ? {
          kind: "delete",
          icon: Trash2,
          variant: "destructive",
          run: () => onDelete(row),
        }
      : null,
  ].filter(Boolean);
  const usedKinds = new Set();

  return rowActions
    .map((action) => {
      const label = normalizeSpanishLabel(action?.label ?? "");
      const kind = inferRowActionKind(label);
      let chosen = null;

      if (kind === "view" && openRow)
        chosen = fallbackQueue.find((item) => item.kind === "view");
      else if (kind === "edit" && onEdit)
        chosen = fallbackQueue.find((item) => item.kind === "edit");
      else if (kind === "toggle" && onToggleEnabled)
        chosen = fallbackQueue.find((item) => item.kind === "toggle");
      else if (kind === "delete" && onDelete)
        chosen = fallbackQueue.find((item) => item.kind === "delete");

      if (!chosen) {
        chosen =
          fallbackQueue.find((item) => !usedKinds.has(item.kind)) ?? null;
      }
      if (!chosen) return null;

      usedKinds.add(chosen.kind);
      return {
        label:
          chosen.kind === "toggle"
            ? (row.enabled ? "Desactivar" : "Activar")
            : chosen.kind === "delete" && deleteLabel !== "Eliminar"
              ? deleteLabel
              : (label || "Acción"),
        icon: chosen.icon,
        variant: chosen.variant,
        onClick: chosen.run,
      };
    })
    .filter(Boolean);
}
