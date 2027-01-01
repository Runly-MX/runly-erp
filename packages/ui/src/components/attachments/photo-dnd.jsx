// Drag-to-reorder setup shared by the photo grid and the record gallery.
import { createPortal } from "react-dom";
import { DragOverlay, MouseSensor, TouchSensor, useSensor, useSensors } from "@dnd-kit/core";

const EASE = "cubic-bezier(0.23,1,0.32,1)";
export const SORT_TRANSITION = { duration: 220, easing: EASE };

// The hosts announce moves themselves, in Spanish.
export const DND_ACCESSIBILITY = {
  announcements: { onDragStart() {}, onDragOver() {}, onDragEnd() {}, onDragCancel() {} },
  screenReaderInstructions: { draggable: "" },
};

export function usePhotoSensors() {
  return useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
  );
}

// The lifted photo. Portalled: a transformed ancestor (Sheet, Dialog) would offset it,
// and inside the page it would stretch it and auto-scroll without end.
export function PhotoDragOverlay({ src, className = "" }) {
  const still = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  return createPortal(
    <DragOverlay dropAnimation={still ? null : { duration: 220, easing: EASE }}>
      {src === undefined ? null : (
        <div className={`h-full w-full scale-[1.04] rotate-1 cursor-grabbing overflow-hidden bg-[hsl(var(--muted))] shadow-2xl motion-reduce:scale-100 motion-reduce:rotate-0 ${className}`}>
          {src ? <img src={src} alt="" draggable={false} className="h-full w-full object-cover" /> : null}
        </div>
      )}
    </DragOverlay>,
    document.body,
  );
}
