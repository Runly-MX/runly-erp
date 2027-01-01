import { ChevronLeft, ChevronRight, ChevronUp, ChevronDown, DoorOpen, PanelLeftOpen, Plus } from 'lucide-react'
import { Button, SegmentedControl } from '@runly/ui'
import { useCalendarStore } from '../stores/useCalendarStore'
import CalendarAppearanceMenu from './CalendarAppearanceMenu'

const VIEWS = [
  { value: 'day', label: 'Día' },
  { value: 'week', label: 'Semana' },
  { value: 'month', label: 'Mes' },
  { value: 'agenda', label: 'Agenda' },
]

const MONTHS = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre']
const SHORT = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic']

// Phone title: two lines (range + month/year) so it never truncates.
function phoneTitle(view, dateStr) {
  const d = new Date(dateStr + 'T12:00:00')
  if (view === 'day') {
    return { main: d.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric' }), sub: `${MONTHS[d.getMonth()]} ${d.getFullYear()}` }
  }
  if (view === 'week' || view === 'agenda') {
    const start = new Date(d); start.setDate(d.getDate() - d.getDay())
    const end = new Date(start); end.setDate(start.getDate() + 6)
    const main = start.getMonth() === end.getMonth()
      ? `${start.getDate()} – ${end.getDate()}`
      : `${start.getDate()} ${SHORT[start.getMonth()]} – ${end.getDate()} ${SHORT[end.getMonth()]}`
    return { main, sub: `${MONTHS[end.getMonth()]} ${end.getFullYear()}` }
  }
  return { main: MONTHS[d.getMonth()], sub: String(d.getFullYear()) }
}

// Desktop title: what you are looking at in bold, the year beside it.
function desktopTitle(view, dateStr) {
  const { main } = phoneTitle(view, dateStr)
  const d = new Date(dateStr + 'T12:00:00')
  if (view === 'day') return { main: d.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' }), year: d.getFullYear() }
  if (view !== 'week') return { main: MONTHS[d.getMonth()], year: d.getFullYear() }
  const end = new Date(d); end.setDate(d.getDate() + 6 - d.getDay())
  const sameMonth = !/[a-z]/i.test(main)
  return { main: sameMonth ? `${main} ${MONTHS[end.getMonth()].toLowerCase()}` : main, year: end.getFullYear() }
}

const phoneIconButton = 'flex h-10 shrink-0 items-center justify-center rounded-md text-[hsl(var(--muted-foreground))] transition-colors active:bg-[hsl(var(--muted))]'

// onReserveRoom: present when the person can reserve rooms (Reservaciones, through the engine).
export default function CalendarToolbar({ onNewEvent, onToggleSidebar, onReserveRoom = null }) {
  const { activeView, selectedDate, setActiveView, navigatePrev, navigateNext, navigateToday } = useCalendarStore()
  const vertical = activeView === 'month'
  const title = phoneTitle(activeView, selectedDate)

  const heading = desktopTitle(activeView, selectedDate)
  const Prev = vertical ? ChevronUp : ChevronLeft
  const Next = vertical ? ChevronDown : ChevronRight

  return (
    <div>
      {/* Phone: navigation + actions, then a full-width view switcher. */}
      <div className="space-y-1.5 px-2 py-1.5 sm:hidden">
        <div className="flex items-center gap-0.5">
          <button type="button" onClick={onToggleSidebar} aria-label="Mis calendarios" className={`${phoneIconButton} w-10`}>
            <PanelLeftOpen size={18} aria-hidden />
          </button>
          <button type="button" onClick={navigatePrev} aria-label="Anterior" className={`${phoneIconButton} w-9`}>
            <Prev size={18} aria-hidden />
          </button>
          <div className="min-w-0 flex-1 px-1 text-center leading-tight">
            <h2 className="truncate text-base font-semibold text-[hsl(var(--foreground))] first-letter:uppercase">{title.main}</h2>
            <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">{title.sub}</p>
          </div>
          <button type="button" onClick={navigateNext} aria-label="Siguiente" className={`${phoneIconButton} w-9`}>
            <Next size={18} aria-hidden />
          </button>
          <Button variant="outline" onClick={navigateToday} className="ml-1 px-3">Hoy</Button>
          {onReserveRoom ? (
            <button type="button" onClick={onReserveRoom} aria-label="Reservar sala" className={`${phoneIconButton} ml-1 w-10`}>
              <DoorOpen size={18} aria-hidden />
            </button>
          ) : null}
          <Button size="icon" onClick={onNewEvent} aria-label="Nuevo evento" className="ml-1.5 h-10 w-10 shrink-0"><Plus aria-hidden /></Button>
        </div>
        <SegmentedControl layout="row" ariaLabel="Vista" options={VIEWS} value={activeView} onChange={setActiveView} />
      </div>

      {/* Tablet / desktop: single row. */}
      <div className="hidden items-center gap-2 px-2 py-2 sm:flex">
        <Button variant="outline" onClick={navigateToday} className="shrink-0 px-3">Hoy</Button>
        <div className="flex shrink-0 items-center">
          <Button variant="ghost" size="icon" onClick={navigatePrev} aria-label="Anterior"><Prev aria-hidden /></Button>
          <Button variant="ghost" size="icon" onClick={navigateNext} aria-label="Siguiente"><Next aria-hidden /></Button>
        </div>
        <h2 className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight text-[hsl(var(--foreground))] first-letter:uppercase">
          {heading.main} <span className="font-normal tabular-nums text-[hsl(var(--muted-foreground))]">{heading.year}</span>
        </h2>

        <CalendarAppearanceMenu />
        <SegmentedControl layout="row" ariaLabel="Vista" options={VIEWS} value={activeView} onChange={setActiveView} className="w-[21rem] shrink-0" />
        {onReserveRoom ? (
          <Button variant="outline" onClick={onReserveRoom} className="shrink-0" title="Reservar sala">
            <DoorOpen aria-hidden />
            <span className="max-lg:sr-only">Reservar sala</span>
          </Button>
        ) : null}
        <Button onClick={onNewEvent} className="shrink-0"><Plus aria-hidden />Nuevo</Button>
      </div>
    </div>
  )
}
