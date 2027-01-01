// Moves an event to another day (or another day and time) with the change shown at once
// and an undo. Project tasks reschedule the task itself; its bridge then rewrites the event.
import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "../../../auth/AuthProvider";
import { runly } from "../../../lib/runly";
import { addDays, daysBetween, shiftedEvent } from "../lib/week-grid";
import { localDay, movedTo } from "../lib/time-grid";

// Recurring series and events owned by other modules are not moved from here.
export const canMoveEvent = (ev) =>
  !ev._holiday && !ev._isRecurrenceInstance && !ev.recurrenceRule && (!ev.sourceModule || (ev.sourceModule === "runly.projects" && Boolean(ev.sourceEntityId)));

export function useEventMove() {
  const { session } = useAuth();
  const token = session?.access_token;
  const qc = useQueryClient();

  const patchEvent = useCallback((id, patch) => {
    qc.setQueriesData({ queryKey: ["calendar", "events"] }, (old) => (Array.isArray(old) ? old.map((ev) => (ev.id === id ? { ...ev, ...patch } : ev)) : old));
  }, [qc]);

  const persist = useCallback(async (event, next, days) => {
    if (event.sourceModule === "runly.projects") {
      const { projectId } = await runly.projects.getTaskProject(event.sourceEntityId, token);
      const task = await runly.projects.getTask(projectId, event.sourceEntityId, token);
      const move = (value) => (value ? addDays(String(value).slice(0, 10), days) : undefined);
      await runly.projects.rescheduleTask(projectId, event.sourceEntityId, { startDate: move(task.startDate), dueDate: move(task.dueDate) }, token);
      qc.invalidateQueries({ queryKey: ["projects", projectId] });
    } else {
      await runly.calendar.updateEvent(event._baseEventId ?? event.id, next, token);
    }
    qc.invalidateQueries({ queryKey: ["calendar", "events"] });
  }, [qc, token]);

  const apply = useCallback((event, next, days, label) => {
    const before = { startAt: event.startAt, endAt: event.endAt };
    patchEvent(event.id, next);
    persist(event, next, days)
      .then(() => toast(`«${event.title}» movido al ${label}`, {
        action: {
          label: "Deshacer",
          onClick: () => {
            patchEvent(event.id, before);
            persist(event, before, -days).catch((error) => {
              qc.invalidateQueries({ queryKey: ["calendar", "events"] });
              toast.error("No se pudo deshacer", { description: error?.message });
            });
          },
        },
        duration: 6000,
      }))
      .catch((error) => {
        qc.invalidateQueries({ queryKey: ["calendar", "events"] });
        toast.error("No se pudo mover el evento", { description: error?.message });
      });
  }, [patchEvent, persist, qc]);

  const moveToDay = useCallback((event, fromDate, toDate) => {
    const days = daysBetween(fromDate, toDate);
    if (!days) return;
    apply(event, shiftedEvent(event, days), days, new Date(`${toDate}T12:00:00`).toLocaleDateString("es-MX", { weekday: "short", day: "numeric" }));
  }, [apply]);

  const moveToSlot = useCallback((event, slot) => {
    const start = new Date(event.startAt);
    const next = movedTo(event, slot);
    if (next.startAt === start.toISOString()) return;
    apply(event, next, daysBetween(localDay(start), slot.slice(0, 10)), new Date(slot).toLocaleString("es-MX", { weekday: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }));
  }, [apply]);

  return { moveToDay, moveToSlot };
}
