import { BellRing } from 'lucide-react'
import { hasReminder } from '../lib/reminder-utils'
import { eventColors, softStyle, solidStyle, timeOf } from '../lib/event-style'
import { useCalendarMenu } from './CalendarContextMenu'

// One-line event: an all-day one is a filled bar, a holiday a soft label and a timed one a
// dot with its hour, so what takes the whole day reads before what takes an hour.
export default function EventChip({ event, onClick, onPointerDown, dimmed = false, className = '', style }) {
  const { color, calendarColor } = eventColors(event)
  const openMenuFor = useCalendarMenu()
  const timed = !event.allDay
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onClick?.(event) }}
      onDoubleClick={(e) => e.stopPropagation()}
      onPointerDown={onPointerDown}
      onContextMenu={() => openMenuFor({ event })}
      title={timed ? `${timeOf(event.startAt)} ${event.title}` : event.title}
      className={[
        'flex h-5 w-full min-w-0 cursor-pointer select-none items-center gap-1 overflow-hidden rounded-md px-1.5 text-left text-[11px] leading-5 [-webkit-touch-callout:none]',
        'transition-[background-color,filter,opacity] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]',
        timed ? 'font-medium hover:bg-[hsl(var(--foreground))]/[0.07]' : 'font-semibold hover:brightness-95',
        dimmed ? 'opacity-30' : '',
        className,
      ].join(' ')}
      style={{ ...(timed ? null : event._holiday ? softStyle(color) : solidStyle(color)), ...style }}
    >
      {timed ? <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} /> : null}
      {calendarColor ? <span aria-hidden className="h-2 w-2 shrink-0 rounded-full ring-1 ring-white/80" style={{ backgroundColor: calendarColor }} /> : null}
      {timed ? <span className="shrink-0 tabular-nums text-[hsl(var(--muted-foreground))] max-sm:hidden">{timeOf(event.startAt)}</span> : null}
      <span className="min-w-0 flex-1 truncate">{event.title}</span>
      {hasReminder(event) ? <BellRing size={10} className="shrink-0 opacity-70 max-sm:hidden" aria-label="Con recordatorio" /> : null}
    </button>
  )
}
