// Day and Week views: hours down, days across. A block is as tall as the event lasts,
// overlapping ones share the width, and the current time crosses today's column.
// Click a free half hour to create there; drag an event to another day or time.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useDayDrag } from '@runly/ui'
import { toLocalIso } from '../../../lib/localDate.js'
import { useCalendarStore } from '../stores/useCalendarStore'
import { useRangeEvents } from '../hooks/useRangeEvents'
import { canMoveEvent, useEventMove } from '../hooks/useEventMove'
import { DAY_MINUTES, laneSpans, layoutDay, localDay, slotBefore } from '../lib/time-grid'
import { eventColors, softStyle, timeOf } from '../lib/event-style'
import { useCalendarMenu } from './CalendarContextMenu'
import DragGhost from './DragGhost'
import EventChip from './EventChip'

const HOUR_PX = 56
const PX = HOUR_PX / 60
const LANE_PX = 23
const MAX_LANES = 3
const WEEKDAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
const SLOTS = Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)
const minuteOfDay = (d) => d.getHours() * 60 + d.getMinutes()

function useNow() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(id)
  }, [])
  return now
}

function EventBlock({ item, dateStr, dimmed, onOpen, onGrab }) {
  const { event, start, end, col, cols } = item
  const { color, calendarColor } = eventColors(event)
  const openMenuFor = useCalendarMenu()
  const height = (end - start) * PX
  const tall = height >= 40
  const movable = canMoveEvent(event) && localDay(new Date(event.startAt)) === dateStr
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onOpen(event) }}
      onPointerDown={movable ? (e) => onGrab(e, event) : undefined}
      onContextMenu={() => openMenuFor({ event })}
      title={`${timeOf(event.startAt)}${event.endAt ? ` – ${timeOf(event.endAt)}` : ''} ${event.title}`}
      className={[
        'absolute z-[1] flex min-w-0 cursor-pointer select-none overflow-hidden rounded-lg px-2 text-left text-xs leading-4 [-webkit-touch-callout:none]',
        'shadow-[0_0_0_1px_hsl(var(--card))] transition-[filter,opacity] duration-150 hover:brightness-95 dark:hover:brightness-110',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]',
        tall ? 'flex-col py-1.5' : 'items-center gap-1.5',
        dimmed ? 'pointer-events-none opacity-30' : '',
      ].join(' ')}
      style={{ ...softStyle(color, 24), top: start * PX, height: height - 2, left: `calc(${(col / cols) * 100}% + 2px)`, width: `calc(${100 / cols}% - 4px)` }}
    >
      <span className="flex min-w-0 max-w-full items-center gap-1.5">
        <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: calendarColor ?? color }} />
        <span className={`font-semibold ${height >= 72 ? 'line-clamp-2' : 'truncate'}`}>{event.title}</span>
      </span>
      <span className={`shrink-0 tabular-nums opacity-80 ${tall ? 'mt-0.5' : ''}`}>
        {timeOf(event.startAt)}{tall && event.endAt ? ` – ${timeOf(event.endAt)}` : ''}
      </span>
      {height >= 92 && event.location ? <span className="mt-0.5 truncate opacity-80">{event.location}</span> : null}
    </button>
  )
}

export default function TimeGrid({ days, onEventClick, onNewEvent }) {
  const { selectedDate, setSelectedDate, appearance } = useCalendarStore()
  const { events } = useRangeEvents(days[0], days[days.length - 1])
  const { moveToDay, moveToSlot } = useEventMove()
  const now = useNow()
  const today = toLocalIso(now)
  const scroller = useRef(null)
  const openMenuFor = useCalendarMenu()
  const [allLanes, setAllLanes] = useState(false)

  const dropOnSlot = useCallback((event, heldMinutes, slot) => moveToSlot(event, slotBefore(slot, heldMinutes)), [moveToSlot])
  const slotDrag = useDayDrag({ onDrop: dropOnSlot, targetAttr: 'data-drop-slot' })
  const dayDrag = useDayDrag({ onDrop: moveToDay })
  const dragging = slotDrag.drag ?? dayDrag.drag

  // Opens around the current time, or at the start of the working day.
  const anchor = useRef(days.includes(today) ? Math.max(0, minuteOfDay(now) - 120) : 7 * 60)
  useLayoutEffect(() => { scroller.current.scrollTop = anchor.current * PX }, [])

  const open = (event) => { if (!slotDrag.wasDrag() && !dayDrag.wasDrag()) onEventClick(event) }
  const grabBlock = (e, event) => {
    const held = Math.floor((e.clientY - e.currentTarget.getBoundingClientRect().top) / (HOUR_PX / 2)) * 30
    slotDrag.onPointerDown(e, event, held)
  }

  const spans = laneSpans(events, days)
  const laneCount = spans.reduce((n, s) => Math.max(n, s.lane + 1), 0)
  const shownLanes = allLanes ? laneCount : Math.min(laneCount, MAX_LANES)
  const columns = { gridTemplateColumns: `3.25rem repeat(${days.length}, minmax(0, 1fr))` }

  const preview = (() => {
    const { item, from, over } = slotDrag.drag ?? {}
    if (!item || !over) return null
    const slot = slotBefore(over, from)
    const start = Number(slot.slice(11, 13)) * 60 + Number(slot.slice(14, 16))
    const length = item.endAt ? (new Date(item.endAt) - new Date(item.startAt)) / 60_000 : 60
    return { day: slot.slice(0, 10), start, end: Math.min(DAY_MINUTES, start + Math.max(length, 20)), label: slot.slice(11), color: eventColors(item).color }
  })()

  return (
    <div className="flex min-h-0 min-w-0 flex-1 p-2 sm:p-3">
      <div ref={scroller} className="surface-card min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain rounded-xl">
        {/* Days and all-day events stay in sight while the hours scroll. */}
        <div className="sticky top-0 z-10 border-b border-[hsl(var(--border))] bg-[hsl(var(--background))]/85 backdrop-blur">
          <div className="grid" style={columns}>
            <span />
            {days.map((day) => {
              const date = new Date(`${day}T12:00:00`)
              const isToday = day === today
              return (
                <button
                  key={day}
                  type="button"
                  data-drop-day={day}
                  aria-pressed={day === selectedDate}
                  aria-label={date.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })}
                  onClick={() => setSelectedDate(day)}
                  onContextMenu={() => openMenuFor({ date: day })}
                  className="flex items-center justify-center gap-1.5 py-2 text-xs text-[hsl(var(--muted-foreground))] transition-colors hover:text-[hsl(var(--foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--ring))] max-sm:flex-col max-sm:gap-0"
                >
                  <span className={isToday ? 'font-semibold text-[hsl(var(--foreground))]' : ''}>{WEEKDAYS[date.getDay()]}</span>
                  <span
                    className={`flex h-7 min-w-7 items-center justify-center rounded-full px-1 text-base font-semibold tabular-nums ${isToday ? 'bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)]' : 'text-[hsl(var(--foreground))]'} ${!isToday && day === selectedDate && days.length > 1 ? 'bg-[color-mix(in_srgb,var(--brand-primary)_16%,transparent)]' : ''}`}
                  >
                    {date.getDate()}
                  </span>
                </button>
              )
            })}
          </div>
          {laneCount > 0 ? (
            <div className="grid pb-1.5" style={columns}>
              <div className="flex items-start justify-end pr-1.5 pt-0.5">
                {laneCount > MAX_LANES ? (
                  <button
                    type="button"
                    onClick={() => setAllLanes((v) => !v)}
                    aria-expanded={allLanes}
                    aria-label={allLanes ? 'Mostrar menos eventos de todo el día' : `Mostrar ${laneCount - MAX_LANES} filas más de todo el día`}
                    className="flex h-6 items-center gap-0.5 rounded-md px-1 text-[11px] font-medium tabular-nums text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]"
                  >
                    {allLanes ? <ChevronUp size={14} aria-hidden /> : <>+{laneCount - MAX_LANES}<ChevronDown size={12} aria-hidden /></>}
                  </button>
                ) : <span className="text-right text-[10px] leading-tight text-[hsl(var(--muted-foreground))]">Todo<br />el día</span>}
              </div>
              <div className="relative" style={{ gridColumn: `span ${days.length}`, height: shownLanes * LANE_PX }}>
                <div className="absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
                  {days.map((day) => <span key={day} data-drop-day={day} className={dayDrag.drag?.over === day ? 'rounded-md bg-[color-mix(in_srgb,var(--brand-primary)_16%,transparent)]' : ''} />)}
                </div>
                {spans.filter((s) => s.lane < shownLanes).map((s) => {
                  const span = s.colEnd - s.colStart + 1
                  return (
                    <div
                      key={s.ev.id}
                      className={`absolute px-0.5 ${dayDrag.drag ? 'pointer-events-none' : ''}`}
                      style={{ top: s.lane * LANE_PX, left: `${(s.colStart / days.length) * 100}%`, width: `${(span / days.length) * 100}%` }}
                    >
                      <EventChip
                        event={s.ev}
                        onClick={open}
                        dimmed={dayDrag.drag?.item.id === s.ev.id}
                        onPointerDown={days.length > 1 && canMoveEvent(s.ev) ? (e) => {
                          const box = e.currentTarget.getBoundingClientRect()
                          dayDrag.onPointerDown(e, s.ev, days[s.colStart + Math.min(span - 1, Math.floor(((e.clientX - box.left) / box.width) * span))])
                        } : undefined}
                        className={`${s.startsHere ? '' : 'rounded-l-none'} ${s.endsHere ? '' : 'rounded-r-none'}`}
                      />
                    </div>
                  )
                })}
              </div>
            </div>
          ) : null}
        </div>

        <div className="relative grid" style={columns}>
          <div className="relative" aria-hidden="true">
            {SLOTS.filter((_, i) => i && i % 2 === 0).map((label, i) => days.includes(today) && Math.abs(minuteOfDay(now) - (i + 1) * 60) < 14 ? null : (
              <span key={label} className="absolute right-2 -translate-y-1/2 text-[11px] tabular-nums text-[hsl(var(--muted-foreground))]" style={{ top: (i + 1) * HOUR_PX }}>{label}</span>
            ))}
            {days.includes(today) ? (
              <span className="absolute right-1 -translate-y-1/2 rounded-md bg-rose-600 px-1 text-[11px] font-semibold leading-4 tabular-nums text-white" style={{ top: minuteOfDay(now) * PX }}>{timeOf(now)}</span>
            ) : null}
          </div>
          {days.map((day) => {
            const weekday = new Date(`${day}T12:00:00`).getDay()
            const shaded = appearance.shadeWeekends && days.length > 1 && (weekday === 0 || weekday === 6)
            return (
              <div key={day} className={`relative border-l border-[hsl(var(--border))] ${shaded ? 'bg-[hsl(var(--foreground))]/[0.025]' : ''}`}>
                {SLOTS.map((time, i) => (
                  <div
                    key={time}
                    data-drop-slot={`${day}T${time}`}
                    onClick={() => { if (!slotDrag.wasDrag()) onNewEvent(day, time) }}
                    onContextMenu={() => openMenuFor({ date: day, time })}
                    className={`cursor-pointer transition-colors hover:bg-[color-mix(in_srgb,var(--brand-primary)_8%,transparent)] ${i % 2 === 0 && i ? 'border-t border-[hsl(var(--border))]/70' : ''}`}
                    style={{ height: HOUR_PX / 2 }}
                  />
                ))}
                <div className={dragging ? '[&>button]:pointer-events-none' : ''}>
                  {layoutDay(events, day).map((item) => (
                    <EventBlock key={`${item.event.id}-${item.event.startAt}`} item={item} dateStr={day} dimmed={slotDrag.drag?.item.id === item.event.id} onOpen={open} onGrab={grabBlock} />
                  ))}
                </div>
                {preview?.day === day ? (
                  <div className="pointer-events-none absolute inset-x-0.5 z-[2] rounded-lg border-2 px-2 py-0.5 text-xs font-semibold tabular-nums" style={{ top: preview.start * PX, height: (preview.end - preview.start) * PX - 2, borderColor: preview.color, ...softStyle(preview.color, 14) }}>{preview.label}</div>
                ) : null}
                {day === today ? (
                  <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 z-[3] flex items-center" style={{ top: minuteOfDay(now) * PX }}>
                    <span className="-ml-1 h-2 w-2 -translate-y-1/2 rounded-full bg-rose-600" />
                    <span className="h-px flex-1 -translate-y-1/2 bg-rose-600" />
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      </div>
      <DragGhost drag={dayDrag.drag} />
    </div>
  )
}
