import { toLocalIso } from '../../../lib/localDate.js';
import { useState, useEffect, useRef } from "react";
import { Calendar, CalendarCog, CalendarPlus, MapPin, Video, Repeat } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Button,
  TextField,
  MarkdownField,
  DateTimeField,
  DatePickerField,
  SelectField,
  SwitchField,
} from "@runly/ui";
import {
  useAddEventReminder,
  useCalendarEvent,
  useCalendars,
  useCreateEvent,
  useDeleteEventReminder,
  useUpdateEvent,
} from "../hooks/useCalendarData";
import { toast } from "sonner";
import { COLORS } from "./CalendarFormModal";

const FREQ_OPTIONS = [
  { value: "NONE", label: "Sin repeticion" },
  { value: "DAILY", label: "Diario" },
  { value: "WEEKLY", label: "Semanal" },
  { value: "MONTHLY", label: "Mensual" },
  { value: "YEARLY", label: "Anual" },
];

const REMINDER_OPTIONS = [
  { value: "NONE", label: "Sin recordatorio" },
  { value: "0", label: "A la hora del evento" },
  { value: "5", label: "5 minutos antes" },
  { value: "10", label: "10 minutos antes" },
  { value: "30", label: "30 minutos antes" },
  { value: "60", label: "1 hora antes" },
];

function toLocalDatetime(isoStr) {
  if (!isoStr) return "";
  const d = new Date(isoStr);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// Default duration when the start time changes: one hour later, same day.
// Clamped at 23:59 instead of rolling into the next day so "mismo dia" holds
// even when the new start is late at night.
function addOneHourSameDay(startLocal) {
  const [datePart, timePart] = startLocal?.split("T") ?? [];
  if (!datePart || !timePart) return startLocal;
  const [hStr, mStr] = timePart.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return startLocal;
  if (h >= 23) return `${datePart}T23:59`;
  return `${datePart}T${String(h + 1).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function buildDefaultForm(defaultDate, defaultCalendarId, allCalendars, defaultVideoUrl = "", defaultTime = "09:00") {
  const now = new Date();
  const base = defaultDate || toLocalIso(now);
  const calId =
    defaultCalendarId ||
    allCalendars.find((c) => c.isDefault)?.id ||
    allCalendars[0]?.id ||
    "";
  return {
    title: "",
    description: "",
    calendarId: calId,
    startAt: `${base}T${defaultTime}`,
    endAt: addOneHourSameDay(`${base}T${defaultTime}`),
    allDay: false,
    location: "",
    videoUrl: defaultVideoUrl || "",
    color: "",
    reminderMinutes: "10",
    recurrenceFreq: "NONE",
    recurrenceInterval: 1,
  };
}

// All-day events are stored as UTC midnight with an inclusive endAt, so read the
// calendar day in UTC (local would show the day before for Mexico).
function utcDay(isoStr) {
  return new Date(isoStr).toISOString().slice(0, 10); // eslint-disable-line no-restricted-syntax -- deliberate UTC
}

function buildEditForm(event) {
  const firstReminder = Array.isArray(event?.reminders)
    ? event.reminders[0]
    : null;
  const allDay = event.allDay ?? false;
  return {
    title: event.title ?? "",
    description: event.description ?? "",
    // prefer direct FK field; fall back to the included relation
    calendarId: event.calendarId ?? event.calendar?.id ?? "",
    startAt: allDay ? `${utcDay(event.startAt)}T09:00` : toLocalDatetime(event.startAt),
    endAt: allDay
      ? `${utcDay(event.endAt ?? event.startAt)}T23:59`
      : toLocalDatetime(event.endAt),
    allDay,
    location: event.location ?? "",
    videoUrl: event.videoUrl ?? "",
    color: event.color ?? "",
    reminderMinutes: firstReminder
      ? String(firstReminder.minutesBefore)
      : "NONE",
    recurrenceFreq: event.recurrenceRule?.freq ?? "NONE",
    recurrenceInterval: event.recurrenceRule?.interval ?? 1,
  };
}

// "" = inherit the calendar color; any other swatch keeps the calendar color as a left accent.
function EventColorPicker({ value, calendarColor, onChange }) {
  const swatch = (color, selected, label, onPick) => (
    <button
      key={label}
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={selected}
      onClick={onPick}
      className="w-6 h-6 rounded-full transition-transform"
      style={{
        backgroundColor: color,
        border: selected ? "2px solid white" : "2px solid transparent",
        transform: selected ? "scale(1.18)" : "scale(1)",
        boxShadow: selected ? `0 0 0 2px ${color}` : "none",
      }}
    />
  );
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium text-[hsl(var(--foreground))]">Color del evento</p>
      <div className="flex flex-wrap items-center gap-2">
        {swatch(calendarColor, !value, "Color del calendario", () => onChange(""))}
        <span className="h-5 w-px bg-[hsl(var(--border))]" />
        {COLORS.filter((c) => c.toLowerCase() !== calendarColor.toLowerCase()).map((c) =>
          swatch(c, value?.toLowerCase() === c.toLowerCase(), c, () => onChange(c)),
        )}
      </div>
      <p className="text-xs text-[hsl(var(--muted-foreground))]">
        El color del calendario se conserva como un punto junto al título.
      </p>
    </div>
  );
}

export default function EventFormModal({
  event,
  defaultDate,
  defaultTime,
  defaultCalendarId,
  // Opened-from-chat context ("Agendar reunión" in runly.chat): fixed,
  // non-editable for this iteration (YAGNI — no attendee-editing UI is
  // added here, only pass-through of what the caller already knows).
  // sourceModule/sourceEntityId only apply to NEW events; they're not
  // sent on update.
  initialAttendeeIds,
  sourceModule,
  sourceEntityId,
  // Pre-fill the video/meeting URL on a NEW event (e.g. a guest call link
  // generated by runly.chat's "Nueva reunión" flow).
  defaultVideoUrl,
  onClose,
  onSaved,
}) {
  const isEdit = Boolean(event?.id);
  const editId = event?._baseEventId ?? event?.id ?? null;
  const createEvent = useCreateEvent();
  const updateEvent = useUpdateEvent();
  const addReminder = useAddEventReminder();
  const deleteReminder = useDeleteEventReminder();
  const eventDetailQuery = useCalendarEvent(editId, isEdit);
  const { data: calData } = useCalendars();
  const allCalendars = [...(calData?.owned ?? []), ...(calData?.shared ?? [])];

  // Initialize form: edit mode uses event data; new mode uses defaults.
  // We use a ref to avoid re-initializing on every calData update.
  const initializedRef = useRef(false);
  const [form, setForm] = useState(() =>
    isEdit
      ? buildEditForm(event)
      : buildDefaultForm(defaultDate, defaultCalendarId, allCalendars, defaultVideoUrl, defaultTime),
  );

  // For new events: set calendarId once when calData first becomes available
  // (in case calendars were not loaded when the modal opened).
  // Check is inside the functional updater so it always reads current state,
  // not the stale closure value — prevents overwriting the user's selection.
  useEffect(() => {
    if (isEdit || initializedRef.current) return;
    if (!allCalendars.length) return;
    initializedRef.current = true;
    const calId =
      defaultCalendarId ||
      calData?.owned?.find((c) => c.isDefault)?.id ||
      allCalendars[0]?.id ||
      "";
    setForm((f) => (f.calendarId ? f : { ...f, calendarId: calId }));
  }, [calData]);

  // For edit events: repopulate form when the event changes
  useEffect(() => {
    if (!isEdit || !event?.id) return;
    setForm(buildEditForm(event));
  }, [event?.id]);

  useEffect(() => {
    if (!isEdit || !eventDetailQuery.data) return;
    const reminderMinutes =
      Array.isArray(eventDetailQuery.data.reminders) &&
      eventDetailQuery.data.reminders[0]
        ? String(eventDetailQuery.data.reminders[0].minutesBefore)
        : "NONE";
    setForm((prev) =>
      prev.reminderMinutes === reminderMinutes
        ? prev
        : { ...prev, reminderMinutes },
    );
  }, [isEdit, eventDetailQuery.dataUpdatedAt]);

  const set = (key, val) => setForm((f) => ({ ...f, [key]: val }));

  const calendarOptions = allCalendars.map((c) => ({
    value: c.id,
    label: c.name,
  }));

  async function handleSubmit(e) {
    e.preventDefault();
    if (!form.title.trim()) {
      toast.error("El título es requerido");
      return;
    }
    if (!form.calendarId) {
      toast.error("Selecciona un calendario");
      return;
    }
    if (!form.startAt) {
      toast.error("La fecha de inicio es requerida");
      return;
    }

    const recurrenceRule =
      form.recurrenceFreq && form.recurrenceFreq !== "NONE"
        ? {
            freq: form.recurrenceFreq,
            interval: Number(form.recurrenceInterval) || 1,
          }
        : null;

    const toISO = (v) => (v ? new Date(v).toISOString() : null);

    // All-day: UTC-midnight instants, inclusive end day (same as the other modules' bridges).
    const startDay = form.startAt.slice(0, 10);
    const endDay = form.endAt?.slice(0, 10) || startDay;
    if (form.allDay ? endDay < startDay : form.endAt && form.endAt < form.startAt) {
      toast.error("La fecha de fin no puede ser anterior al inicio");
      return;
    }

    const payload = {
      calendarId: form.calendarId,
      title: form.title.trim(),
      description: form.description?.trim() || null,
      startAt: form.allDay ? `${startDay}T00:00:00.000Z` : toISO(form.startAt),
      endAt: form.allDay ? `${endDay}T00:00:00.000Z` : toISO(form.endAt),
      allDay: form.allDay,
      location: form.location.trim() || null,
      videoUrl: form.videoUrl.trim() || null,
      color: form.color || null,
      recurrenceRule,
    };

    if (!isEdit && form.reminderMinutes && form.reminderMinutes !== "NONE") {
      payload.reminderMinutes = [Number(form.reminderMinutes)];
    }
    if (!isEdit && initialAttendeeIds?.length) {
      payload.attendeeIds = initialAttendeeIds;
    }
    if (!isEdit && sourceModule && sourceEntityId) {
      payload.sourceModule = sourceModule;
      payload.sourceEntityId = sourceEntityId;
    }

    try {
      if (isEdit) {
        await updateEvent.mutateAsync({ id: editId, ...payload });

        const existingReminders = Array.isArray(
          eventDetailQuery.data?.reminders,
        )
          ? eventDetailQuery.data.reminders
          : [];
        const nextReminder = form.reminderMinutes;
        if (nextReminder === "NONE") {
          for (const reminder of existingReminders) {
            await deleteReminder.mutateAsync({
              eventId: editId,
              reminderId: reminder.id,
            });
          }
        } else {
          const desiredMinutes = Number(nextReminder);
          const hasSameReminder = existingReminders.some(
            (reminder) => Number(reminder.minutesBefore) === desiredMinutes,
          );
          if (!hasSameReminder) {
            for (const reminder of existingReminders) {
              await deleteReminder.mutateAsync({
                eventId: editId,
                reminderId: reminder.id,
              });
            }
            await addReminder.mutateAsync({
              eventId: editId,
              minutesBefore: desiredMinutes,
            });
          }
        }

        toast.success("Evento actualizado");
      } else {
        await createEvent.mutateAsync(payload);
        toast.success("Evento creado");
      }
      // Wait for onSaved before closing: some callers (e.g. NewMeetingDialog)
      // clear caller-owned cleanup state inside onSaved, and onClose can run
      // destructive cleanup (deleting an orphan meeting room) based on that
      // state — closing first would race onClose ahead of that clear.
      await onSaved?.(payload);
      onClose();
    } catch (err) {
      toast.error(err.message || "Error al guardar el evento");
    }
  }

  const isPending =
    createEvent.isPending ||
    updateEvent.isPending ||
    addReminder.isPending ||
    deleteReminder.isPending;

  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent scrollable size="2xl" className="gap-0 p-0 md:p-0 md:pt-0!">
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col" noValidate>
        <DialogHeader icon={isEdit ? CalendarCog : CalendarPlus} className="mb-0 shrink-0 px-5 pt-4 pb-3">
          <DialogTitle>{isEdit ? "Editar evento" : "Nuevo evento"}</DialogTitle>
          <DialogDescription>
            {isEdit ? "Actualiza los datos del evento." : "Agenda un evento en uno de tus calendarios."}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {!isEdit && initialAttendeeIds?.length > 0 && (
            <p className="text-xs text-[hsl(var(--muted-foreground))] px-1">
              Se invitará a los {initialAttendeeIds.length} miembros de esta conversación.
            </p>
          )}

          <TextField
            label="Título"
            required
            placeholder="Nombre del evento"
            value={form.title}
            onChange={(e) => set("title", e.target.value)}
            autoFocus
          />

          <SwitchField
            label="Todo el día"
            description="El evento dura todo el día sin hora específica"
            checked={form.allDay}
            onChange={(v) => {
              setForm((f) => {
                const dateOnly =
                  f.startAt?.slice(0, 10) ??
                  toLocalIso();
                // Keep the chosen day range both ways; leaving all-day gives a 1h slot.
                const endDay = f.endAt?.slice(0, 10) || dateOnly;
                return {
                  ...f,
                  allDay: v,
                  startAt: `${dateOnly}T09:00`,
                  endAt: v ? `${endDay}T23:59` : `${dateOnly}T10:00`,
                };
              });
            }}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {form.allDay ? (
              <>
                <DatePickerField
                  label="Inicio"
                  required
                  value={form.startAt?.slice(0, 10) ?? ""}
                  onChange={(val) =>
                    setForm((f) => ({
                      ...f,
                      startAt: val ? `${val}T09:00` : "",
                      // Keep the end from falling before the new start.
                      endAt: val && (f.endAt?.slice(0, 10) ?? "") < val ? `${val}T23:59` : f.endAt,
                    }))
                  }
                />
                <DatePickerField
                  label="Fin"
                  value={form.endAt?.slice(0, 10) ?? ""}
                  onChange={(val) => set("endAt", val ? `${val}T23:59` : "")}
                />
              </>
            ) : (
              <>
                <DateTimeField
                  label="Inicio"
                  required
                  value={form.startAt}
                  onChange={(e) => {
                    const nextStart = e.target.value;
                    setForm((f) => ({
                      ...f,
                      startAt: nextStart,
                      endAt: addOneHourSameDay(nextStart),
                    }));
                  }}
                />
                <DateTimeField
                  label="Fin"
                  value={form.endAt}
                  onChange={(e) => set("endAt", e.target.value)}
                />
              </>
            )}
          </div>

          <SelectField
            label="Calendario"
            required
            icon={Calendar}
            placeholder="Seleccionar calendario..."
            options={calendarOptions}
            value={form.calendarId}
            onValueChange={(v) => set("calendarId", v)}
          />

          <EventColorPicker
            value={form.color}
            calendarColor={allCalendars.find((c) => c.id === form.calendarId)?.color || "#6B46C1"}
            onChange={(v) => set("color", v)}
          />

          <MarkdownField
            label="Descripción"
            rows={4}
            value={form.description}
            onChange={(e) => set("description", e.target.value)}
          />

          <TextField
            label="Ubicación"
            icon={MapPin}
            placeholder="Lugar del evento"
            value={form.location}
            onChange={(e) => set("location", e.target.value)}
          />

          <TextField
            label="URL de videollamada"
            icon={Video}
            placeholder="https://meet.google.com/..."
            value={form.videoUrl}
            onChange={(e) => set("videoUrl", e.target.value)}
            type="url"
          />

          <SelectField
            label="Recordatorio"
            icon={Calendar}
            options={REMINDER_OPTIONS}
            value={form.reminderMinutes}
            onValueChange={(v) => set("reminderMinutes", v)}
          />

          <SelectField
            label="Repeticion"
            icon={Repeat}
            options={FREQ_OPTIONS}
            value={form.recurrenceFreq}
            onValueChange={(v) => set("recurrenceFreq", v)}
          />

          {form.recurrenceFreq && form.recurrenceFreq !== "NONE" && (
            <TextField
              label="Intervalo"
              type="number"
              min={1}
              max={99}
              value={String(form.recurrenceInterval)}
              onChange={(e) => set("recurrenceInterval", e.target.value)}
            />
          )}
        </div>

          <DialogFooter className="mt-0 shrink-0 border-t border-[hsl(var(--border))] px-5 py-3">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending
                ? "Guardando..."
                : isEdit
                  ? "Actualizar"
                  : "Crear evento"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
