import { useMemo } from "react";
import { useCalendarStore } from "../stores/useCalendarStore";
import { useYearEvents } from "./useCalendarData";

// Events for a run of days ("YYYY-MM-DD"), read from the per-year cache. A range that
// crosses New Year reads both years; an event returned by both appears once.
export function useRangeEvents(from, to) {
  const ids = useCalendarStore((s) => s.activeCalendarIds);
  const first = Number(from.slice(0, 4));
  const last = Number(to.slice(0, 4));
  const a = useYearEvents(first, ids);
  const b = useYearEvents(last, ids, last > first);
  const events = useMemo(() => {
    if (last === first) return a.data ?? [];
    const byKey = new Map([...(a.data ?? []), ...(b.data ?? [])].map((ev) => [`${ev.id}|${ev.startAt}`, ev]));
    return [...byKey.values()];
  }, [a.data, b.data, first, last]);
  return { events, isLoading: a.isLoading || (last > first && b.isLoading) };
}
