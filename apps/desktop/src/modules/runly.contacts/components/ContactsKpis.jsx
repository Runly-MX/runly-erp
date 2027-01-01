import { StatusCounters } from "@runly/ui";
import { TYPE_OPTIONS, TYPE_COLOR } from "../constants.js";

// Counters of the contact list: active total, one per contact type and the
// inactive count. `onSelect(value)` filters the list ("all", a type, or
// "inactive"); `active` is the current filter.
export function ContactsKpis({ summary, isLoading, active = null, onSelect = null }) {
  const total = summary?.total ?? 0;
  const items = [
    { value: "all", label: "Activos", count: total },
    ...TYPE_OPTIONS.map((t) => {
      const count = summary?.byType?.[t.value] ?? 0;
      return { value: t.value, label: t.label, count, color: TYPE_COLOR[t.value], percent: total ? Math.round((count / total) * 100) : null };
    }),
    { value: "inactive", label: "Inactivos", count: summary?.inactive ?? 0, color: "#94a3b8" },
  ];
  return <StatusCounters items={items} active={active} onSelect={onSelect ?? undefined} isLoading={isLoading} skeletonCount={TYPE_OPTIONS.length + 2} />;
}
