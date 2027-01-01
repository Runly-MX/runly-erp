import { eventColors, softStyle } from '../lib/event-style'

// The event following the pointer while it is moved.
export default function DragGhost({ drag }) {
  if (!drag) return null
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed z-50 max-w-56 -translate-x-1/2 -translate-y-[140%] truncate rounded-lg px-3 py-1.5 text-xs font-semibold shadow-xl"
      style={{ left: Math.min(Math.max(drag.x, 96), window.innerWidth - 96), top: drag.y, ...softStyle(eventColors(drag.item).color, 30) }}
    >
      {drag.item.title}
    </div>
  )
}
