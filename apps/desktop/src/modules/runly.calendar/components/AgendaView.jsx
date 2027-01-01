import { useEffect, useRef, useState } from "react";
import { CalendarX } from "lucide-react";
import { EmptyState, Skeleton } from "@runly/ui";
import { toLocalIso } from "../../../lib/localDate.js";
import { useCalendarStore } from "../stores/useCalendarStore";
import { useRangeEvents } from "../hooks/useRangeEvents";
import { eventsOnDay } from "../lib/day-events";
import { addDays } from "../lib/week-grid";
import { useCalendarMenu } from "./CalendarContextMenu";
import { EventRow, relativeDay } from "./CalendarRightSidebar";

const FIRST_WEEKS = 6;
const MAX_WEEKS = 104; // the range reads two years at most

// Days with something on them, one glass card per day. More weeks load while scrolling.
export default function AgendaView({ onEventClick, onNewEvent }) {
  const { selectedDate } = useCalendarStore();
  const base = selectedDate || toLocalIso();
  const [weeks, setWeeks] = useState(FIRST_WEEKS);
  const bottom = useRef(null);
  const openMenuFor = useCalendarMenu();
  const limit = `${Number(base.slice(0, 4)) + 1}-12-31`;
  const wanted = addDays(base, weeks * 7);
  const end = wanted > limit ? limit : wanted;
  const { events, isLoading } = useRangeEvents(base, end);
  const done = end === limit || weeks >= MAX_WEEKS;

  const days = [];
  for (let day = base; day <= end; day = addDays(day, 1)) {
    const { allDay, timed } = eventsOnDay(events, day);
    // A long all-day event is listed on its first visible day only, not repeated on each.
    const list = [...allDay.filter((ev) => day === base || new Date(ev.startAt).toISOString().startsWith(day)), ...timed]; // eslint-disable-line no-restricted-syntax -- all-day dates are UTC calendar days
    if (list.length) days.push({ day, list });
  }

  useEffect(() => {
    if (done || isLoading) return undefined;
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) setWeeks((w) => w + 6); });
    observer.observe(bottom.current);
    return () => observer.disconnect();
  }, [done, isLoading, weeks]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-5">
      <div className="mx-auto max-w-3xl space-y-3">
        {isLoading ? Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="flex gap-4">
            <div className="w-14 shrink-0 space-y-1.5 pt-2"><Skeleton className="ml-auto h-7 w-9 rounded-md" /><Skeleton className="ml-auto h-3 w-12 rounded" /></div>
            <div className="surface-card flex-1 space-y-2 rounded-xl p-3"><Skeleton className="h-4 w-2/3 rounded" /><Skeleton className="h-3 w-1/3 rounded" /></div>
          </div>
        )) : null}
        {days.map(({ day, list }, i) => {
          const date = new Date(`${day}T12:00:00`);
          const relative = relativeDay(day);
          const newMonth = i === 0 || days[i - 1].day.slice(0, 7) !== day.slice(0, 7);
          return (
            <section key={day} aria-label={date.toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" })}>
              {newMonth ? <h3 className="pb-2 pt-2 text-base font-semibold tracking-tight first-letter:uppercase">{date.toLocaleDateString("es-MX", { month: "long", year: "numeric" })}</h3> : null}
              <div className="flex gap-3 sm:gap-4" onContextMenu={() => openMenuFor({ date: day })}>
                <div className="w-14 shrink-0 pt-2 text-right leading-tight">
                  <span className={`block text-2xl font-semibold tabular-nums ${relative === "Hoy" ? "text-[var(--brand-primary)]" : ""}`}>{date.getDate()}</span>
                  <span className="block text-xs text-[hsl(var(--muted-foreground))] first-letter:uppercase">{relative ?? date.toLocaleDateString("es-MX", { weekday: "short" }).replace(".", "")}</span>
                </div>
                <div className="surface-card min-w-0 flex-1 rounded-xl p-1">
                  {list.map((ev) => <EventRow key={`${ev.id}-${ev.startAt}`} event={ev} onClick={onEventClick} />)}
                </div>
              </div>
            </section>
          );
        })}
        {!isLoading && days.length === 0 && done ? (
          <EmptyState icon={CalendarX} title="Sin eventos próximos" description="No hay nada agendado a partir de este día." action={{ label: "Crear evento", onClick: onNewEvent }} />
        ) : null}
        <div ref={bottom} className="h-6" />
      </div>
    </div>
  );
}
