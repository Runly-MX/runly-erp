import { Button, ComboboxField, SectionCard, TextField } from '@runly/ui';
import { CalendarClock, Clock3, Plus, Trash2 } from 'lucide-react';
import { TIME_ZONE_OPTIONS } from '../../../../lib/localeCatalogs';
import { DAYS, DAY_NAMES } from './ocrConstants';

const NEW_WINDOW = { days: [1, 2, 3, 4, 5], start: '22:00', end: '06:00' };

export function OcrScheduleEditor({ schedule, onChange }) {
  const setWindow = (index, patch) => onChange({ ...schedule, windows: schedule.windows.map((w, i) => (i === index ? { ...w, ...patch } : w)) });
  const toggleDay = (index, day) => {
    const { days } = schedule.windows[index];
    // The API requires at least one day per window.
    if (days.includes(day) && days.length === 1) return;
    setWindow(index, { days: days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort() });
  };
  return (
    <SectionCard icon={CalendarClock} title="Horario de procesamiento"
      description="Sin ventanas, el OCR trabaja a cualquier hora. Úsalas para dejar el trabajo pesado fuera del horario laboral.">
      <div className="flex flex-col gap-4">
        <ComboboxField label="Zona horaria" icon={Clock3} options={TIME_ZONE_OPTIONS} value={schedule.timeZone}
          onChange={(value) => onChange({ ...schedule, timeZone: value ?? schedule.timeZone })}
          searchPlaceholder="Buscar zona horaria..." emptyText="No se encontraron zonas horarias" />
        {schedule.windows.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-[hsl(var(--muted-foreground))]">
            Sin restricciones de horario: se procesa en cuanto hay archivos en la cola.
          </p>
        ) : schedule.windows.map((window, index) => (
          <div key={index} className="flex flex-col gap-4 rounded-lg border p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium">Ventana {index + 1}</p>
              <Button type="button" size="sm" variant="ghost" aria-label={`Quitar ventana ${index + 1}`}
                onClick={() => onChange({ ...schedule, windows: schedule.windows.filter((_, i) => i !== index) })}>
                <Trash2 className="h-4 w-4" />Quitar
              </Button>
            </div>
            <div role="group" aria-label={`Días de la ventana ${index + 1}`} className="flex flex-wrap gap-2">
              {DAYS.map((label, day) => {
                const on = window.days.includes(day);
                return (
                  <button key={label} type="button" aria-pressed={on} aria-label={DAY_NAMES[day]} onClick={() => toggleDay(index, day)}
                    className={`h-9 min-w-11 rounded-md border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] ${on
                      ? 'border-transparent bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)]'
                      : 'border-[hsl(var(--border))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]'}`}>
                    {label}
                  </button>
                );
              })}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField type="time" icon={Clock3} label="Desde" value={window.start} onChange={(e) => setWindow(index, { start: e.target.value })} />
              <TextField type="time" icon={Clock3} label="Hasta" value={window.end} onChange={(e) => setWindow(index, { end: e.target.value })}
                hint={window.end === window.start ? 'Mismo inicio y fin: todo el día.' : window.end < window.start ? 'Termina al día siguiente.' : undefined} />
            </div>
          </div>
        ))}
        <Button type="button" size="sm" variant="outline" className="self-start" disabled={schedule.windows.length >= 14}
          onClick={() => onChange({ ...schedule, windows: [...schedule.windows, NEW_WINDOW] })}><Plus className="h-4 w-4" aria-hidden="true" />Añadir ventana</Button>
      </div>
    </SectionCard>
  );
}
