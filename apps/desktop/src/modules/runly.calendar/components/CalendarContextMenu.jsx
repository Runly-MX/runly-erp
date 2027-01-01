// Right-click anywhere in the calendar: the chip or day under the pointer says what it is
// and the menu shows its actions. One menu for the whole grid instead of one per day.
import { createContext, useContext, useMemo, useState } from 'react'
import { CalendarDays, CalendarPlus, CalendarRange, Eye, Pencil, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { ConfirmDialog, RecordContextMenu } from '@runly/ui'
import { useDeleteEvent } from '../hooks/useCalendarData'

const MenuContext = createContext(() => {})
// openMenuFor({ event }) or openMenuFor({ date, time }) from an onContextMenu handler.
export const useCalendarMenu = () => useContext(MenuContext)

// On touch, holding an event lifts it to be moved, so there is no long-press menu.
const isTouch = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches

export function CalendarContextMenu({ onOpenEvent, onEditEvent, onNewEvent, onOpenDay, onOpenWeek, children }) {
  const [target, setTarget] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const deleteEvent = useDeleteEvent()
  const touch = useMemo(isTouch, [])

  // The innermost element answers first (a chip inside a day); the day must not replace it.
  const [claim] = useState(() => ({ stamp: 0 }))
  const openMenuFor = useMemo(() => (next) => {
    const now = Date.now()
    if (now - claim.stamp < 30) return
    claim.stamp = now
    setTarget(next)
  }, [claim])

  const event = target?.event
  const series = Boolean(event?._isRecurrenceInstance)
  const items = touch || !target ? [] : event ? [
    { label: 'Abrir', icon: Eye, onClick: () => onOpenEvent(event) },
    !event._holiday && event.sourceModule !== 'runly.bookings' && { label: series ? 'Editar serie' : 'Editar', icon: Pencil, onClick: () => onEditEvent(event) },
    !event.sourceModule && { label: series ? 'Eliminar serie' : 'Eliminar', icon: Trash2, variant: 'destructive', onClick: () => setDeleting(event) },
  ].filter(Boolean) : [
    { label: target.time ? `Nuevo evento a las ${target.time}` : 'Nuevo evento', icon: CalendarPlus, onClick: () => onNewEvent(target.date, target.time) },
    { label: 'Ver el día', icon: CalendarDays, onClick: () => onOpenDay(target.date) },
    { label: 'Ver la semana', icon: CalendarRange, onClick: () => onOpenWeek(target.date) },
  ]
  const title = event?.title ?? (target ? new Date(`${target.date}T12:00:00`).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' }) : null)

  async function confirmDelete() {
    try {
      await deleteEvent.mutateAsync(deleting._baseEventId ?? deleting.id)
      toast.success('Evento eliminado', { description: 'Si fue un error, recupéralo en Calendario > Desactivados.' })
      setDeleting(null)
    } catch (err) {
      toast.error(err?.message || 'No se pudo eliminar el evento')
    }
  }

  return (
    <MenuContext.Provider value={openMenuFor}>
      {/* A placeholder item keeps the trigger mounted, so the first right-click already opens it. */}
      <RecordContextMenu title={title} items={items.length ? items : touch ? [] : [{ label: 'Nuevo evento', icon: CalendarPlus, onClick: () => onNewEvent() }]}>
        {children}
      </RecordContextMenu>
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={deleting?._isRecurrenceInstance ? 'Eliminar serie' : 'Eliminar evento'}
        description={deleting?._isRecurrenceInstance ? 'Se eliminarán todos los eventos de esta serie.' : 'El evento dejará de mostrarse en el calendario.'}
        detail={deleting?.title}
        confirmLabel="Eliminar"
        loading={deleteEvent.isPending}
        onConfirm={confirmDelete}
      />
    </MenuContext.Provider>
  )
}
