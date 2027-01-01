import { toLocalIso } from '../../../lib/localDate.js';
import { useState, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useDayDrag } from "@runly/ui";
import { useCalendarStore } from "../stores/useCalendarStore";
import { useRangeEvents } from "../hooks/useRangeEvents";
import { canMoveEvent, useEventMove } from "../hooks/useEventMove";
import { laneSpans } from "../lib/time-grid";
import { useCalendarMenu } from "./CalendarContextMenu";
import DragGhost from "./DragGhost";
import EventChip from "./EventChip";
import { dayCellBg, gridBackdrop } from "../lib/appearance";

const WEEKDAYS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const WEEKDAYS_NARROW = ["D", "L", "M", "X", "J", "V", "S"];

const SLIDE_CSS = `
  @keyframes cal-slide-in-up {
    from { transform: translateY(100%); }
    to   { transform: translateY(0%); }
  }
  @keyframes cal-slide-out-up {
    from { transform: translateY(0%); }
    to   { transform: translateY(-100%); }
  }
  @keyframes cal-slide-in-down {
    from { transform: translateY(-100%); }
    to   { transform: translateY(0%); }
  }
  @keyframes cal-slide-out-down {
    from { transform: translateY(0%); }
    to   { transform: translateY(100%); }
  }
  @media (prefers-reduced-motion: reduce) {
    @keyframes cal-slide-in-up { from { opacity: 0; } }
    @keyframes cal-slide-in-down { from { opacity: 0; } }
    @keyframes cal-slide-out-up { to { opacity: 0; } }
    @keyframes cal-slide-out-down { to { opacity: 0; } }
  }
`;

const ANIM_DURATION = 320;
const SWIPE_THRESHOLD = 50; // px
const WHEEL_THRESHOLD = 60; // deltaY px accumulated
const WHEEL_COOLDOWN = 600; // ms between wheel navigations

function buildMonthGrid(year, month) {
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells = [];
  for (let i = firstDay - 1; i >= 0; i--)
    cells.push({
      date: new Date(year, month - 1, new Date(year, month, 0).getDate() - i),
      current: false,
    });
  for (let d = 1; d <= daysInMonth; d++)
    cells.push({ date: new Date(year, month, d), current: true });
  let extra = 1;
  while (cells.length < 42)
    cells.push({ date: new Date(year, month + 1, extra++), current: false });
  return cells;
}

function dateKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// All-day events are stored as UTC midnight — use UTC date parts to avoid local-tz shift
function dateKeyUTC(d) {
  const dt = new Date(d);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

// Per-date map of events that are NOT multi-day allDay spans, all-day ones first
function groupSingleDayEvents(events) {
  const map = {};
  for (const ev of events) {
    const sk = dateKeyUTC(ev.startAt);
    if (ev.allDay && ev.endAt && sk !== dateKeyUTC(ev.endAt)) continue; // rendered as bar, not chip
    const key = ev.allDay ? sk : dateKey(new Date(ev.startAt));
    (map[key] ??= []).push(ev);
  }
  for (const list of Object.values(map))
    list.sort((a, b) => Number(Boolean(b.allDay)) - Number(Boolean(a.allDay)) || new Date(a.startAt) - new Date(b.startAt));
  return map;
}

// Spanning bars and single-day chips share one slot grid so they line up:
// chip h-5 (20px) + space-y-0.5 (2px) = 22px per lane, starting 2px under the date row.
const SPAN_H = 22; // px — one lane (chip height + gap)
const CHIP_H = 20; // px
const DATE_ROW_H = 28; // px — height of the day-number row
const CHIP_PAD_X = 4; // px — matches the chip column's px-1

// One week row: renders spanning bars + per-cell single-day chips.
// capacity: lines that fit in a cell, so nothing is ever cut in half.
function WeekRow({ cells, events, singleByDate, todayKey, capacity, api }) {
  const { appearance, selectedDate, drag, onSelectDate, onNewEvent, onShowDay, onOpen, onGrab, openMenuFor } = api;
  const relief = appearance.surface === "relief";
  const inset = relief ? 3 : 0; // relief cells are cards with a 3px margin
  const keys = cells.map((c) => dateKey(c.date));
  const spans = laneSpans(events, keys, { multiDayOnly: true });

  const columns = keys.map((k, ci) => {
    const over = spans.filter((s) => s.colStart <= ci && ci <= s.colEnd);
    const lanes = over.reduce((n, s) => Math.max(n, s.lane + 1), 0);
    const singles = singleByDate[k] ?? [];
    // The last line is given up for "+N más" when not everything fits.
    const full = lanes + singles.length > capacity;
    const lines = full ? capacity - 1 : capacity;
    const shownLanes = Math.min(lanes, lines);
    const visible = singles.slice(0, Math.max(0, lines - shownLanes));
    return { lines, shownLanes, visible, hidden: singles.length - visible.length + over.filter((s) => s.lane >= lines).length };
  });

  return (
    <div className={`relative grid min-h-0 flex-1 grid-cols-7 ${relief ? "" : "border-b border-[hsl(var(--border))] last:border-b-0"}`}>
      {cells.map((cell, ci) => {
        const k = keys[ci];
        const { shownLanes, visible, hidden } = columns[ci];
        const isToday = k === todayKey;
        const selected = k === selectedDate;
        const dropping = drag?.over === k;
        return (
          <div
            key={k}
            data-drop-day={k}
            onClick={() => onSelectDate(k)}
            onDoubleClick={() => onNewEvent(k)}
            onContextMenu={() => openMenuFor({ date: k })}
            style={{
              backgroundColor: dropping ? undefined : dayCellBg(appearance, { weekend: ci === 0 || ci === 6, current: cell.current }),
              margin: inset ? `${inset}px` : undefined,
            }}
            className={[
              "flex min-h-0 cursor-pointer select-none flex-col overflow-hidden transition-[background-color,border-color,box-shadow] duration-150",
              relief ? "rounded-xl border shadow-[0_1px_2px_rgba(15,23,42,0.05)]" : "border-r last:border-r-0",
              dropping || selected
                ? "border-[var(--brand-primary)]"
                : relief ? "border-[var(--panel-edge)] hover:border-[color-mix(in_srgb,var(--brand-primary)_45%,transparent)]" : "border-[hsl(var(--border))]",
              dropping ? "bg-[color-mix(in_srgb,var(--brand-primary)_18%,transparent)]" : "",
            ].join(" ")}
          >
            <div className="flex shrink-0 justify-end px-1 pt-1" style={{ height: `${DATE_ROW_H}px` }}>
              <button
                type="button"
                onClick={() => onSelectDate(k)}
                aria-pressed={selected}
                aria-current={isToday ? "date" : undefined}
                aria-label={cell.date.toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" })}
                className={[
                  "flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]",
                  isToday
                    ? "bg-[var(--brand-primary)] font-semibold text-[var(--brand-primary-foreground)]"
                    : cell.current ? "font-medium text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))]",
                ].join(" ")}
              >
                {cell.date.getDate()}
              </button>
            </div>
            <div className={`space-y-0.5 px-1 pt-0.5 ${drag ? "pointer-events-none" : ""}`} style={{ marginTop: `${shownLanes * SPAN_H}px` }}>
              {visible.map((ev) => (
                <EventChip key={`${ev.id}-${ev.startAt}`} event={ev} onClick={onOpen} dimmed={drag?.item.id === ev.id} onPointerDown={canMoveEvent(ev) ? (e) => onGrab(e, ev, k) : undefined} />
              ))}
              {hidden > 0 && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onShowDay(k); }}
                  className="block h-5 w-full truncate rounded-md px-1.5 text-left text-[11px] font-medium leading-5 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--foreground))]/[0.07] hover:text-[hsl(var(--foreground))]"
                >
                  +{hidden} más
                </button>
              )}
            </div>
          </div>
        );
      })}

      {/* Spanning bars overlaid on the cells; one that does not fit on every day it covers is counted in "+N más" */}
      {spans.filter((s) => columns.slice(s.colStart, s.colEnd + 1).every((c) => s.lane < c.lines)).map(({ ev, colStart, colEnd, lane, startsHere, endsHere }) => {
        const span = colEnd - colStart + 1;
        const lInset = startsHere ? inset + CHIP_PAD_X : 0;
        const rInset = endsHere ? inset + CHIP_PAD_X : 0;
        return (
          <div
            key={ev.id}
            className={`absolute z-[1] ${drag ? "pointer-events-none" : ""}`}
            style={{
              left: `calc(${(colStart / 7) * 100}% + ${lInset}px)`,
              width: `calc(${(span / 7) * 100}% - ${lInset + rInset}px)`,
              top: `${inset + DATE_ROW_H + 3 + lane * SPAN_H}px`,
              height: `${CHIP_H}px`,
            }}
          >
            <EventChip
              event={ev}
              onClick={onOpen}
              dimmed={drag?.item.id === ev.id}
              onPointerDown={canMoveEvent(ev) ? (e) => {
                const box = e.currentTarget.getBoundingClientRect();
                onGrab(e, ev, keys[colStart + Math.min(span - 1, Math.floor(((e.clientX - box.left) / box.width) * span))]);
              } : undefined}
              className={`${startsHere ? "" : "rounded-l-none"} ${endsHere ? "" : "rounded-r-none"}`}
            />
          </div>
        );
      })}
    </div>
  );
}

// Pure grid — receives events as prop, no internal fetch
function MonthGrid({ year, month, events, singleByDate, capacity, api }) {
  const cells = buildMonthGrid(year, month);
  const todayKey = toLocalIso();
  return (
    <div className="flex h-full flex-col">
      {[0, 7, 14, 21, 28, 35].map((i) => (
        <WeekRow key={i} cells={cells.slice(i, i + 7)} events={events} singleByDate={singleByDate} todayKey={todayKey} capacity={capacity} api={api} />
      ))}
    </div>
  );
}

// First and last day a month's grid shows, neighbours included.
function gridRange({ year, month }) {
  const cells = buildMonthGrid(year, month);
  return [dateKey(cells[0].date), dateKey(cells[41].date)];
}

export default function MonthView({ onEventClick, onDayClick, onNewEvent, onShowDay }) {
  const { selectedDate, setSelectedDate, navigatePrev, navigateNext, appearance } = useCalendarStore();
  const ref = selectedDate || toLocalIso();
  const d = new Date(ref + "T12:00:00");
  const targetYear = d.getFullYear();
  const targetMonth = d.getMonth();

  const [current, setCurrent] = useState({
    year: targetYear,
    month: targetMonth,
  });
  const [prev, setPrev] = useState(null);
  const [direction, setDirection] = useState("next");
  const [animating, setAnimating] = useState(false);

  // ── Month transition ───────────────────────────────────────────────────────
  useEffect(() => {
    if (targetYear === current.year && targetMonth === current.month) return;

    const isNext =
      targetYear > current.year ||
      (targetYear === current.year && targetMonth > current.month);

    setPrev({ ...current });
    setDirection(isNext ? "next" : "prev");
    setCurrent({ year: targetYear, month: targetMonth });
    setAnimating(true);

    const t = setTimeout(() => {
      setPrev(null);
      setAnimating(false);
    }, ANIM_DURATION);
    return () => clearTimeout(t);
  }, [targetYear, targetMonth]);

  // Both months while one slides over the other; days of the neighbour year included.
  const range = [...gridRange(current), ...(prev ? gridRange(prev) : [])].sort();
  const { events } = useRangeEvents(range[0], range[range.length - 1]);
  const singleByDate = useMemo(() => groupSingleDayEvents(events), [events]);

  const { moveToDay } = useEventMove();
  const { drag, onPointerDown: onGrab, wasDrag } = useDayDrag({ onDrop: moveToDay });
  const openMenuFor = useCalendarMenu();

  // ── Handlers ───────────────────────────────────────────────────────────────
  function handleSelectDate(key) {
    if (wasDrag()) return;
    setSelectedDate(key);
    onDayClick?.(key);
  }

  // ── Swipe gestures (mobile) ────────────────────────────────────────────────
  const touchStartY = useRef(null);
  const touchStartX = useRef(null);

  function onTouchStart(e) {
    touchStartY.current = e.touches[0].clientY;
    touchStartX.current = e.touches[0].clientX;
  }

  function onTouchEnd(e) {
    if (touchStartY.current === null) return;
    const dy = e.changedTouches[0].clientY - touchStartY.current;
    const dx = e.changedTouches[0].clientX - touchStartX.current;
    touchStartY.current = null;
    touchStartX.current = null;
    // Only trigger if vertical dominates and exceeds threshold
    if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > SWIPE_THRESHOLD) {
      if (dy < 0) navigateNext();
      else navigatePrev();
    }
  }

  // ── Wheel / trackpad (desktop) ─────────────────────────────────────────────
  const wheelAccum = useRef(0);
  const wheelLast = useRef(0);
  const gridRef = useRef(null);
  const [capacity, setCapacity] = useState(3);

  useLayoutEffect(() => {
    const el = gridRef.current;
    const measure = () => setCapacity(Math.max(1, Math.floor((el.clientHeight / 6 - DATE_ROW_H - 12) / SPAN_H)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;

    function onWheel(e) {
      // Only capture vertical scrolls; ignore horizontal (trackpad horizontal pan)
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();

      const now = Date.now();
      if (now - wheelLast.current < WHEEL_COOLDOWN) return;

      wheelAccum.current += e.deltaY;
      if (Math.abs(wheelAccum.current) >= WHEEL_THRESHOLD) {
        if (wheelAccum.current > 0) navigateNext();
        else navigatePrev();
        wheelAccum.current = 0;
        wheelLast.current = now;
      }
    }

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [navigateNext, navigatePrev]);

  // ── Render ─────────────────────────────────────────────────────────────────
  const inAnim = direction === "next" ? "cal-slide-in-up" : "cal-slide-in-down";
  const outAnim =
    direction === "next" ? "cal-slide-out-up" : "cal-slide-out-down";

  const api = {
    appearance,
    selectedDate,
    drag,
    onSelectDate: handleSelectDate,
    onNewEvent,
    onShowDay,
    onOpen: (ev) => { if (!wasDrag()) onEventClick(ev); },
    onGrab,
    openMenuFor,
  };

  return (
    <div
      className="flex-1 flex flex-col overflow-hidden"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <style>{SLIDE_CSS}</style>

      {/* Weekday headers */}
      <div
        className={`grid shrink-0 grid-cols-7 ${appearance.surface === "relief" ? "px-2 pt-1 sm:px-3" : "border-b border-[hsl(var(--border))]"}`}
        style={{ backgroundColor: gridBackdrop(appearance) }}
      >
        {WEEKDAYS.map((wd, i) => (
          <div
            key={wd}
            className="py-1.5 text-center text-xs font-medium text-[hsl(var(--muted-foreground))]"
          >
            <span className="hidden sm:inline">{wd}</span>
            <span className="sm:hidden">{WEEKDAYS_NARROW[i]}</span>
          </div>
        ))}
      </div>

      {/* Grid area */}
      <div
        ref={gridRef}
        className={`relative flex-1 overflow-hidden ${appearance.surface === "relief" ? "mx-1.5 mb-1.5 sm:mx-2.5 sm:mb-2.5" : ""}`}
        style={{ backgroundColor: gridBackdrop(appearance) }}
      >
        {/* Outgoing grid */}
        {animating && prev && (
          <div
            className="absolute inset-0 flex flex-col"
            style={{
              animation: `${outAnim} ${ANIM_DURATION}ms cubic-bezier(0.32,0.72,0,1) forwards`,
            }}
          >
            <MonthGrid
              year={prev.year}
              month={prev.month}
              events={events}
              singleByDate={singleByDate}
              capacity={capacity}
              api={api}
            />
          </div>
        )}

        {/* Incoming / current grid */}
        <div
          className="absolute inset-0 flex flex-col"
          style={
            animating
              ? {
                  animation: `${inAnim} ${ANIM_DURATION}ms cubic-bezier(0.32,0.72,0,1) forwards`,
                }
              : undefined
          }
        >
          <MonthGrid
            year={current.year}
            month={current.month}
            events={events}
            singleByDate={singleByDate}
            capacity={capacity}
            api={api}
          />
        </div>
      </div>
      <DragGhost drag={drag} />
    </div>
  );
}
