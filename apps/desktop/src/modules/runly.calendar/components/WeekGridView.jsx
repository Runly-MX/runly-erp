// Phone "Semana" view: the seven days of the selected week as cards plus a rotating
// widget (2x4). Swipe sideways to change week, tap a day for its agenda, tap an event to
// open it, hold an event and drop it on another day to move it (project tasks reschedule
// the task itself; recurring series and other modules' events are not draggable).
import { useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useDayDrag } from "@runly/ui";
import { toLocalIso } from "../../../lib/localDate.js";
import { useCalendarStore } from "../stores/useCalendarStore";
import { useRangeEvents } from "../hooks/useRangeEvents";
import { eventsOnDay } from "../lib/day-events";
import { addDays, weekDates, weekStartOf, weekSummary } from "../lib/week-grid";
import { canMoveEvent, useEventMove } from "../hooks/useEventMove";
import { eventColors, softStyle, solidStyle, timeOf } from "../lib/event-style";
import DragGhost from "./DragGhost";
import WeekGridWidget, { WIDGET_MODES } from "./WeekGridWidget";

const WIDGET_KEY = "runly.calendar.weekWidget";
const WEEKDAYS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const cx = (...parts) => parts.filter(Boolean).join(" ");
const utcDay = (value) => new Date(value).toISOString().slice(0, 10); // eslint-disable-line no-restricted-syntax -- all-day/task dates are UTC calendar days

function readWidgetMode() {
  try {
    const value = localStorage.getItem(WIDGET_KEY);
    return WIDGET_MODES.some((m) => m.key === value) ? value : "month";
  } catch { return "month"; }
}

function EventChip({ event, dateStr, dragging, onPointerDown, onOpen }) {
  const { color } = eventColors(event);
  const draggable = canMoveEvent(event);
  return (
    <div
      role="button"
      tabIndex={0}
      onPointerDown={draggable ? (e) => onPointerDown(e, event, dateStr) : undefined}
      onClick={(e) => { e.stopPropagation(); onOpen(event); }}
      onKeyDown={(e) => { if (e.key === "Enter") { e.stopPropagation(); onOpen(event); } }}
      onContextMenu={(e) => e.preventDefault()}
      title={event.title}
      className={cx(
        "flex min-w-0 cursor-pointer select-none items-center gap-1 rounded-md px-1.5 py-1 text-[11px] leading-tight transition-transform [-webkit-touch-callout:none] active:scale-[0.97]",
        event.allDay && !event._holiday ? "font-semibold" : "font-medium",
        dragging && "opacity-30",
      )}
      style={event.allDay && !event._holiday ? solidStyle(color) : softStyle(color)}
    >
      {!event.allDay && <span className="shrink-0 font-semibold tabular-nums">{timeOf(event.startAt)}</span>}
      <span className="truncate">{event.title}</span>
    </div>
  );
}

export default function WeekGridView({ onEventClick, onDayClick, onNewEvent }) {
  const { selectedDate, navigateNext, navigatePrev, setSelectedDate } = useCalendarStore();
  const today = toLocalIso();
  const start = weekStartOf(selectedDate || today);
  const days = weekDates(start);
  // In December the "próximos" widget also needs the first days of next year.
  const nextYear = `${Number(start.slice(0, 4)) + 1}-01-01`;
  const { events } = useRangeEvents(start, today.slice(5, 7) === "12" ? nextYear : days[6]);

  const [widgetMode, setWidgetModeState] = useState(readWidgetMode);
  const [direction, setDirection] = useState(0);
  const swipe = useRef(null);
  const swipedAt = useRef(0);

  const byDay = useMemo(() => new Map(days.map((d) => [d, eventsOnDay(events, d)])), [events, days.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const busyDays = useMemo(() => {
    const set = new Set();
    for (const ev of events) {
      if (ev.allDay) {
        const first = utcDay(ev.startAt);
        const last = ev.endAt ? utcDay(ev.endAt) : first;
        for (let d = first, n = 0; d <= last && n < 62; d = addDays(d, 1), n += 1) set.add(d);
      } else set.add(toLocalIso(new Date(ev.startAt)));
    }
    return set;
  }, [events]);
  const upcoming = useMemo(() => {
    const now = Date.now();
    const horizon = now + 14 * 86_400_000;
    return events
      .filter((ev) => !ev.allDay && new Date(ev.startAt).getTime() >= now - 15 * 60_000 && new Date(ev.startAt).getTime() <= horizon)
      .sort((a, b) => new Date(a.startAt) - new Date(b.startAt));
  }, [events]);

  function setWidgetMode(mode) {
    setWidgetModeState(mode);
    try { localStorage.setItem(WIDGET_KEY, mode); } catch { /* per-viewer convenience only */ }
  }

  function goTo(dateStr) {
    const next = weekStartOf(dateStr);
    if (next === start) return;
    setDirection(next > start ? 1 : -1);
    setSelectedDate(dateStr);
  }

  const { moveToDay } = useEventMove();
  const { drag, onPointerDown, wasDrag } = useDayDrag({ onDrop: moveToDay });

  function openEvent(event) {
    if (wasDrag()) return;
    onEventClick(event);
  }

  function onGridPointerDown(e) {
    swipe.current = { x: e.clientX, y: e.clientY, t: Date.now() };
  }
  function onGridPointerUp(e) {
    const from = swipe.current;
    swipe.current = null;
    if (!from || drag) return;
    const dx = e.clientX - from.x;
    const dy = e.clientY - from.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - from.t < 800) {
      swipedAt.current = Date.now();
      setDirection(dx < 0 ? 1 : -1);
      if (dx < 0) navigateNext(); else navigatePrev();
    }
  }

  return (
    // The grid fills the space left by the toolbar and runs to the real bottom edge
    // (the home indicator floats over it); it only scrolls on very short screens.
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
      <div
        key={start}
        onPointerDown={onGridPointerDown}
        onPointerUp={onGridPointerUp}
        onClickCapture={(e) => { if (Date.now() - swipedAt.current < 300) { e.preventDefault(); e.stopPropagation(); } }}
        className={cx(
          "grid min-h-full touch-pan-y grid-cols-2 grid-rows-[repeat(3,minmax(5rem,1fr))_minmax(10.5rem,1.15fr)] gap-1.5",
          direction > 0 && "animate-in fade-in slide-in-from-right-8 duration-200",
          direction < 0 && "animate-in fade-in slide-in-from-left-8 duration-200",
        )}
      >
        {days.map((dateStr, i) => {
          const { allDay, timed } = byDay.get(dateStr) ?? { allDay: [], timed: [] };
          const list = [...allDay, ...timed];
          const visible = list.slice(0, 3);
          const isToday = dateStr === today;
          const isPast = dateStr < today;
          const dropTarget = drag?.over === dateStr;
          return (
            <div
              key={dateStr}
              data-drop-day={dateStr}
              data-selected={dropTarget || isToday ? "" : undefined}
              role="button"
              tabIndex={0}
              aria-label={`${WEEKDAYS[i]} ${Number(dateStr.slice(8))}, ${list.length} ${list.length === 1 ? "evento" : "eventos"}`}
              onClick={() => onDayClick(dateStr)}
              onKeyDown={(e) => { if (e.key === "Enter") onDayClick(dateStr); }}
              className={cx(
                "surface-card relative flex min-h-0 min-w-0 cursor-pointer flex-col gap-1 overflow-hidden rounded-xl p-1.5 transition-transform duration-200 active:scale-[0.985]",
              )}
            >
              <div className="flex shrink-0 items-center gap-1.5">
                <span className={cx("text-xs font-medium", isToday ? "text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))]")}>{WEEKDAYS[i]}</span>
                <span className={cx("flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-sm font-bold tabular-nums", isToday ? "bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)]" : isPast ? "text-[hsl(var(--muted-foreground))]" : "text-[hsl(var(--foreground))]")}>{Number(dateStr.slice(8))}</span>
                {list.length > 0 && <span className="rounded-full bg-[hsl(var(--muted))] px-1.5 text-[10px] font-semibold tabular-nums text-[hsl(var(--muted-foreground))]">{list.length}</span>}
                <button
                  type="button"
                  aria-label={`Nuevo evento el ${WEEKDAYS[i]} ${Number(dateStr.slice(8))}`}
                  onClick={(e) => { e.stopPropagation(); onNewEvent(dateStr); }}
                  className="ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]"
                >
                  <Plus size={14} aria-hidden />
                </button>
              </div>
              <div className="flex min-h-0 flex-col gap-0.5">
                {visible.map((ev) => (
                  <EventChip key={`${ev.id}-${ev.startAt}`} event={ev} dateStr={dateStr} dragging={drag?.item.id === ev.id} onPointerDown={onPointerDown} onOpen={openEvent} />
                ))}
                {list.length > visible.length && <span className="px-1 text-[11px] font-medium text-[hsl(var(--muted-foreground))]">+{list.length - visible.length} más</span>}
              </div>
              {list.length === 0 && !isPast && (
                <span aria-hidden className="mt-auto self-center pb-1 text-[11px] text-[hsl(var(--muted-foreground))]">Libre</span>
              )}
            </div>
          );
        })}
        <WeekGridWidget
          mode={widgetMode}
          onModeChange={setWidgetMode}
          weekStart={start}
          today={today}
          busyDays={busyDays}
          upcoming={upcoming}
          summary={weekSummary(byDay)}
          onPickDate={goTo}
          onEventClick={onEventClick}
        />
      </div>

      <DragGhost drag={drag} />
    </div>
  );
}
