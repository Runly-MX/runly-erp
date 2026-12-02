// Module Builder — trigger of an automation: what starts it (a record saved, a
// system event or a schedule) and its parameters. Shared by the form view and
// the visual editor.
import { SelectField, TextField } from "@runly/ui";
import { automationDateSources, stepsOf } from "@runly/module-compiler/browser";
import { WebhookTriggerPanel } from "./WebhookTriggerPanel";
import { keyOf } from "../../lib/flowModel";

export { fieldOptionsFor, keyOf } from "../../lib/flowModel";

const TRIGGER_TYPES = [
  { value: "record", label: "Cuando se guarda un registro de este módulo" },
  { value: "action", label: "Cuando alguien usa un botón (acción) del módulo" },
  { value: "event", label: "Cuando pasa algo en Runly" },
  { value: "schedule", label: "En un horario" },
  { value: "webhook", label: "Cuando otro sistema me envía datos" },
  { value: "date", label: "En una fecha de un registro (vencimientos, aniversarios...)" },
];
const DATE_SOURCES = automationDateSources();
const WHEN_OPTIONS = [{ value: "before", label: "Días antes" }, { value: "same", label: "El mismo día" }, { value: "after", label: "Días después" }];
const ON_OPTIONS = [
  { value: "create", label: "Al crear" },
  { value: "update", label: "Al actualizar" },
  { value: "save", label: "Al crear o actualizar" },
];
const EVERY_OPTIONS = [
  { value: "hour", label: "Cada hora" },
  { value: "day", label: "Cada día" },
  { value: "week", label: "Cada semana" },
  { value: "month", label: "Cada mes" },
];
const WEEKDAY_OPTIONS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"].map((label, value) => ({ value: String(value), label }));
const DAY_OPTIONS = Array.from({ length: 28 }, (_, index) => ({ value: String(index + 1), label: `Día ${index + 1}` }));
const HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => ({ value: String(hour).padStart(2, "0"), label: String(hour).padStart(2, "0") }));
const MINUTE_OPTIONS = ["00", "15", "30", "45"].map((value) => ({ value, label: value }));
const NO_ENTITY = "none";

export const emptySteps = [{ service: "", args: {} }];

// "Cambió" only applies to updates: drop those conditions when switching to create.
function dropChanged(when) {
  if (!when) return undefined;
  const list = (Array.isArray(when) ? when : [when]).filter((condition) => condition.op !== "changed");
  if (!list.length) return undefined;
  return list.length === 1 ? list[0] : list;
}

function ScheduleFields({ trigger, entities, readOnly, onTrigger }) {
  const [hour = "08", minute = "00"] = String(trigger.at ?? "08:00").split(":");
  const setTime = (nextHour, nextMinute) => onTrigger({ ...trigger, at: `${nextHour}:${nextMinute}` });
  return (
    <>
      <SelectField label="Frecuencia" options={EVERY_OPTIONS} value={trigger.every ?? "day"} disabled={readOnly}
        onValueChange={(every) => onTrigger({
          type: "schedule", every, entity: trigger.entity, when: trigger.when,
          ...(every === "hour" ? {} : { at: trigger.at ?? "08:00" }),
          ...(every === "week" ? { weekday: trigger.weekday ?? 1 } : {}),
          ...(every === "month" ? { day: trigger.day ?? 1 } : {}),
        })} />
      {trigger.every === "week" && (
        <SelectField label="Día de la semana" options={WEEKDAY_OPTIONS} value={String(trigger.weekday ?? 1)} disabled={readOnly}
          onValueChange={(weekday) => onTrigger({ ...trigger, weekday: Number(weekday) })} />
      )}
      {trigger.every === "month" && (
        <SelectField label="Día del mes" options={DAY_OPTIONS} value={String(trigger.day ?? 1)} disabled={readOnly}
          onValueChange={(day) => onTrigger({ ...trigger, day: Number(day) })} />
      )}
      {trigger.every !== "hour" && (
        <div className="grid grid-cols-2 gap-3">
          <SelectField label="Hora" options={HOUR_OPTIONS} value={hour} disabled={readOnly} onValueChange={(value) => setTime(value, minute)} />
          <SelectField label="Minuto" options={MINUTE_OPTIONS} value={MINUTE_OPTIONS.some((item) => item.value === minute) ? minute : "00"} disabled={readOnly} onValueChange={(value) => setTime(hour, value)} />
        </div>
      )}
      <SelectField label="Para cada registro de" options={[{ value: NO_ENTITY, label: "Una sola vez (sin registros)" }, ...entities.map((item) => ({ value: keyOf(item), label: item.label ?? keyOf(item) }))]}
        value={trigger.entity ?? NO_ENTITY} disabled={readOnly}
        onValueChange={(entity) => onTrigger({ ...trigger, entity: entity === NO_ENTITY ? undefined : entity, when: undefined })} />
    </>
  );
}

// "3 días antes de que venza una factura": which date, how many days before or after, and at what time.
function DateFields({ trigger, readOnly, onTrigger }) {
  const [hour = "08", minute = "00"] = String(trigger.at ?? "08:00").split(":");
  const offset = Number(trigger.offsetDays) || 0;
  const relation = offset < 0 ? "before" : offset > 0 ? "after" : "same";
  const days = Math.abs(offset);
  const set = (patch) => onTrigger({ ...trigger, ...patch });
  const setOffset = (nextRelation, nextDays) => set({ offsetDays: nextRelation === "same" ? 0 : (nextRelation === "before" ? -1 : 1) * Math.min(60, Math.max(1, nextDays || 1)) });
  return (
    <>
      <SelectField label="Qué fecha" options={DATE_SOURCES.map((source) => ({ value: source.key, label: source.label, group: source.module, description: source.description }))}
        value={trigger.source ?? ""} disabled={readOnly} placeholder="Elige la fecha"
        onValueChange={(source) => onTrigger({ type: "date", source, offsetDays: trigger.offsetDays ?? 0, at: trigger.at ?? "08:00" })} />
      <div className="grid grid-cols-2 gap-3">
        <SelectField label="Cuándo" options={WHEN_OPTIONS} value={relation} disabled={readOnly} onValueChange={(value) => setOffset(value, days)} />
        {relation !== "same" && (
          <TextField label="Días" type="number" min={1} max={60} value={String(days || 1)} disabled={readOnly} onChange={(e) => setOffset(relation, Math.floor(Number(e.target.value)))} />
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <SelectField label="Hora" options={HOUR_OPTIONS} value={hour} disabled={readOnly} onValueChange={(value) => set({ at: `${value}:${minute}` })} />
        <SelectField label="Minuto" options={MINUTE_OPTIONS} value={MINUTE_OPTIONS.some((item) => item.value === minute) ? minute : "00"} disabled={readOnly} onValueChange={(value) => set({ at: `${hour}:${value}` })} />
      </div>
      <p className="text-xs text-[hsl(var(--muted-foreground))] sm:col-span-2">Cada día a esa hora busca los registros cuya fecha toca y corre una vez por cada uno (hasta 200 al día).</p>
    </>
  );
}

// What the chosen event brings: each value with where it comes from, so the
// "Solo si" and the blocks that follow are not a guess.
function EventDataPanel({ event }) {
  if (!event?.fields?.length) return null;
  return (
    <div className="space-y-2 rounded-md border border-[hsl(var(--border))] p-3 sm:col-span-2">
      <div>
        <p className="text-sm font-medium">Datos que trae este evento</p>
        <p className="text-xs text-[hsl(var(--muted-foreground))]">{event.description} Úsalos en «Solo si» y en los textos de los bloques.</p>
      </div>
      <ul className="space-y-1.5">
        {event.fields.map((item) => (
          <li key={item.key} className="text-xs">
            <span className="font-medium">{item.label}</span>
            <span className="text-[hsl(var(--muted-foreground))]"> · {item.description}{item.example ? ` Ej. ${item.example}` : ""}</span>
            <code className="ml-1.5 rounded bg-[hsl(var(--muted))] px-1 py-0.5 text-[11px]">{`{{${item.key}}}`}</code>
          </li>
        ))}
      </ul>
    </div>
  );
}

// `compact` = one column (the canvas inspector is narrow).
export function TriggerEditor({ automation, entities, events, allowedTriggers, readOnly, onPatch, compact = false }) {
  const trigger = automation.trigger;
  // Changing what triggers the automation invalidates the mapped arguments.
  const resetSteps = (steps) => steps.map((step) => (step.type === "delay" ? step : { ...step, args: {} }));
  const steps = stepsOf(automation);
  const setTrigger = (patch) => onPatch({ trigger: { ...trigger, ...patch } });
  const changeType = (type) => {
    if (type === "record") onPatch({ trigger: { type, entity: keyOf(entities[0] ?? {}), on: "create" }, steps: emptySteps });
    else if (type === "action") {
      const owner = entities.find((item) => (item.actions ?? []).some((action) => action.steps?.some((step) => !["openForm", "openRecord", "openView", "navigate", "message", "refresh"].includes(step.op)))) ?? entities[0] ?? {};
      onPatch({ trigger: { type, entity: keyOf(owner), action: (owner.actions ?? [])[0]?.key ?? "" }, steps: emptySteps });
    } else if (type === "event") onPatch({ trigger: { type, event: events[0]?.key }, steps: emptySteps });
    else if (type === "webhook") onPatch({ trigger: { type, fields: [] }, steps: emptySteps });
    else if (type === "date") onPatch({ trigger: { type, source: DATE_SOURCES[0]?.key, offsetDays: -3, at: "08:00" }, steps: emptySteps });
    else onPatch({ trigger: { type, every: "day", at: "08:00" }, steps: emptySteps });
  };
  return (
    <div className={compact ? "grid gap-3" : "grid gap-3 sm:grid-cols-2"}>
      <SelectField label="Cuándo" options={TRIGGER_TYPES.filter((item) => !allowedTriggers || allowedTriggers.includes(item.value))} value={trigger.type} disabled={readOnly} onValueChange={changeType} />
      {trigger.type === "record" && (
        <>
          <SelectField label="Entidad" options={entities.map((item) => ({ value: keyOf(item), label: item.label ?? keyOf(item) }))}
            value={trigger.entity ?? ""} disabled={readOnly}
            onValueChange={(value) => onPatch({ trigger: { type: "record", entity: value, on: trigger.on }, steps: resetSteps(steps) })} />
          <SelectField label="Momento" options={ON_OPTIONS} value={trigger.on} disabled={readOnly}
            onValueChange={(on) => setTrigger({ on, ...(on === "create" ? { when: dropChanged(trigger.when) } : {}) })} />
        </>
      )}
      {trigger.type === "action" && (
        <>
          <SelectField label="Entidad" options={entities.filter((item) => (item.actions ?? []).length).map((item) => ({ value: keyOf(item), label: item.label ?? keyOf(item) }))} value={trigger.entity ?? ""} disabled={readOnly} placeholder="Entidad con acciones"
            onValueChange={(value) => onPatch({ trigger: { type: "action", entity: value, action: (entities.find((item) => keyOf(item) === value)?.actions ?? [])[0]?.key ?? "" }, steps: resetSteps(steps) })} />
          <SelectField label="Botón" options={(entities.find((item) => keyOf(item) === trigger.entity)?.actions ?? []).map((action) => ({ value: action.key, label: action.label }))} value={trigger.action ?? ""} disabled={readOnly} placeholder="Elige el botón"
            onValueChange={(action) => onPatch({ trigger: { type: "action", entity: trigger.entity, action }, steps: resetSteps(steps) })} />
          <p className="text-xs text-[hsl(var(--muted-foreground))] sm:col-span-2">Agrega a ese botón el paso «Iniciar una automatización» con esta automatización. El flujo recibe el registro, los datos que pide el botón y la identidad de la ejecución; actúa con los permisos de quien lo usa.</p>
        </>
      )}
      {trigger.type === "event" && (
        <>
          <SelectField label="Qué pasa" options={events.map((event) => ({ value: event.key, label: event.label, group: event.module || undefined, description: event.description || undefined }))}
            value={trigger.event ?? ""} disabled={readOnly}
            // Conditions of the previous event may point to fields the new one does not carry.
            onValueChange={(event) => onPatch({ trigger: { type: "event", event }, steps: resetSteps(steps) })} />
          <EventDataPanel event={events.find((event) => event.key === trigger.event)} />
        </>
      )}
      {trigger.type === "date" && (
        <>
          <DateFields trigger={trigger} readOnly={readOnly} onTrigger={(next) => onPatch({ trigger: next, steps: next.source !== trigger.source ? resetSteps(steps) : steps })} />
          <EventDataPanel event={DATE_SOURCES.find((source) => source.key === trigger.source)} />
        </>
      )}
      {trigger.type === "webhook" && <WebhookTriggerPanel automation={automation} readOnly={readOnly} onPatch={onPatch} />}
      {trigger.type === "schedule" && (
        <ScheduleFields trigger={trigger} entities={entities} readOnly={readOnly}
          onTrigger={(next) => onPatch({ trigger: next, steps: next.entity !== trigger.entity ? resetSteps(steps) : steps })} />
      )}
    </div>
  );
}
