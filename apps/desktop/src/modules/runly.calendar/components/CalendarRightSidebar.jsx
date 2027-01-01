import { BellRing, CalendarPlus, MapPin } from "lucide-react";
import { Button, Skeleton } from "@runly/ui";
import { useCalendarStore } from "../stores/useCalendarStore";
import { useRangeEvents } from "../hooks/useRangeEvents";
import { toLocalIso } from "../../../lib/localDate.js";
import { eventsOnDay } from "../lib/day-events";
import { eventColors, timeOf } from "../lib/event-style";
import { hasReminder } from "../lib/reminder-utils";
import { addDays } from "../lib/week-grid";
import { useCalendarMenu } from "./CalendarContextMenu";

// One event of a day with its time, colour and place. Shared by the day panel and the agenda.
export function EventRow({ event, onClick, showCalendar = true }) {
  const { color } = eventColors(event);
  const openMenuFor = useCalendarMenu();
  const detail = [event.location, showCalendar && event.calendar?.name].filter(Boolean).join(", ");
  return (
    <button
      type="button"
      onClick={() => onClick?.(event)}
      onContextMenu={() => openMenuFor({ event })}
      className="flex w-full items-start gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[color-mix(in_srgb,var(--brand-primary)_7%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--ring))]"
    >
      <span className="w-11 shrink-0 text-xs leading-5 tabular-nums text-[hsl(var(--muted-foreground))]">
        {event.allDay ? "Todo el día" : (
          <>
            <span className="block font-semibold text-[hsl(var(--foreground))]">{timeOf(event.startAt)}</span>
            {event.endAt ? <span className="block">{timeOf(event.endAt)}</span> : null}
          </>
        )}
      </span>
      <span aria-hidden className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: color, boxShadow: `0 0 0 3px color-mix(in srgb, ${color} 20%, transparent)` }} />
      <span className="min-w-0 flex-1">
        <span className="flex items-start gap-1.5">
          <span className="line-clamp-2 text-sm font-medium leading-5">{event.title}</span>
          {hasReminder(event) ? <BellRing size={12} className="mt-1 shrink-0 text-[hsl(var(--muted-foreground))]" aria-label="Con recordatorio" /> : null}
        </span>
        {detail ? (
          <span className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-[hsl(var(--muted-foreground))]">
            {event.location ? <MapPin size={11} className="shrink-0" aria-hidden /> : null}
            <span className="truncate">{detail}</span>
          </span>
        ) : null}
      </span>
    </button>
  );
}

// "Hoy", "Mañana", "Ayer" or nothing.
export function relativeDay(dateStr) {
  const today = toLocalIso();
  return { [today]: "Hoy", [addDays(today, 1)]: "Mañana", [addDays(today, -1)]: "Ayer" }[dateStr] ?? null;
}

export default function CalendarRightSidebar({ onNewEvent, onEventClick }) {
  const { selectedDate } = useCalendarStore();
  const dateStr = selectedDate || toLocalIso();
  const d = new Date(`${dateStr}T12:00:00`);
  // Same day rule as the Day view and the phone agenda: multi-day all-day spans (project
  // tasks) show on every day they cover, not only when they start inside the day.
  const { events, isLoading } = useRangeEvents(dateStr, dateStr);
  const { allDay, timed } = eventsOnDay(events, dateStr);
  const list = [...allDay, ...timed];
  const relative = relativeDay(dateStr);

  return (
    <aside aria-label="Eventos del día" className="flex h-full w-72 shrink-0 flex-col border-l border-[hsl(var(--border))] max-sm:bg-[hsl(var(--background))]">
      <div className="flex items-center gap-3 px-4 pb-3 pt-4">
        <span className={`text-4xl font-semibold leading-none tracking-tight tabular-nums ${relative === "Hoy" ? "text-[var(--brand-primary)]" : ""}`}>{d.getDate()}</span>
        <div className="min-w-0 leading-tight">
          <p className="truncate text-sm font-semibold first-letter:uppercase">{d.toLocaleDateString("es-MX", { weekday: "long" })}{relative ? `, ${relative.toLowerCase()}` : ""}</p>
          <p className="truncate text-xs text-[hsl(var(--muted-foreground))] first-letter:uppercase">{d.toLocaleDateString("es-MX", { month: "long", year: "numeric" })}</p>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
        {isLoading ? (
          Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="flex gap-3 px-2.5 py-2"><Skeleton className="h-4 w-11 rounded" /><Skeleton className="h-3 w-3 rounded-full" /><div className="flex-1 space-y-1.5"><Skeleton className="h-4 w-4/5 rounded" /><Skeleton className="h-3 w-1/2 rounded" /></div></div>
          ))
        ) : list.length === 0 ? (
          <p className="px-2.5 py-2 text-sm leading-relaxed text-[hsl(var(--muted-foreground))]">No hay nada agendado este día.</p>
        ) : (
          list.map((ev) => <EventRow key={`${ev.id}-${ev.startAt}`} event={ev} onClick={onEventClick} />)
        )}
      </div>

      <div className="border-t border-[hsl(var(--border))] p-3">
        <Button variant="outline" onClick={onNewEvent} className="w-full"><CalendarPlus aria-hidden />Crear evento</Button>
      </div>
    </aside>
  );
}
