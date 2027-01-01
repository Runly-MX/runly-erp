// Alerts of a list (also shown on the record header). Each one has exactly one condition.
import { useState } from "react";
import { Button, CheckboxField, SelectField, TextField, cn } from "@runly/ui";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { LIST_ALERT_CONDITIONS, LIST_ALERT_TONES, LIST_MAX_ALERTS, LIST_MAX_DUE_DAYS, listAlertConditions } from "@runly/module-compiler/browser";
import { isUnlessField, optionsOf } from "../../../lib/listHelpers";

const NONE = "__none__";
const CONDITION_LABELS = { equals: "Es igual a", in: "Es alguno de", blank: "Está vacío", overdue: "La fecha ya pasó", dueWithin: "Vence en los próximos días" };
const TONE_LABELS = { bad: "Urgente", warn: "Atención", info: "Informativo" };
const TONE_DOT = { bad: "bg-red-500", warn: "bg-amber-500", info: "bg-sky-500" };

const fieldOptions = (fields) => fields.map((field) => ({ value: field.key, label: field.label || field.key }));

function conditionDefault(condition, field) {
  const first = optionsOf(field)[0]?.value;
  if (condition === "equals") return first;
  if (condition === "in") return first === undefined ? [] : [first];
  if (condition === "dueWithin") return 7;
  return true;
}

// Replaces whatever condition the alert had.
function withCondition(alert, condition, field) {
  const next = { ...alert };
  for (const key of LIST_ALERT_CONDITIONS) delete next[key];
  next[condition] = conditionDefault(condition, field);
  return next;
}

function newAlert(fields) {
  const dated = fields.find((field) => listAlertConditions(field).includes("overdue"));
  if (dated) return { field: dated.key, overdue: true, tone: "bad", label: `${dated.label || dated.key}: fecha vencida` };
  const field = fields[0];
  return { field: field.key, blank: true, tone: "warn", label: `Falta ${(field.label || field.key).toLowerCase()}` };
}

function ValuesPicker({ legend, field, values, readOnly, onChange }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      {optionsOf(field).map((option) => {
        const checked = values.includes(option.value);
        return (
          <CheckboxField key={String(option.value)} label={option.label} checked={checked} disabled={readOnly || (checked && values.length === 1)}
            onChange={() => onChange(checked ? values.filter((value) => value !== option.value) : [...values, option.value])} />
        );
      })}
    </fieldset>
  );
}

function AlertForm({ alert, fields, readOnly, onChange }) {
  const field = fields.find((item) => item.key === alert.field);
  const condition = LIST_ALERT_CONDITIONS.find((key) => alert[key] !== undefined);
  const unlessFields = fields.filter(isUnlessField);
  const unlessField = unlessFields.find((item) => item.key === alert.unless?.field);
  const options = optionsOf(field);

  function patch(values) {
    const next = { ...alert, ...values };
    for (const [key, value] of Object.entries(next)) if (value === undefined) delete next[key];
    onChange(next);
  }

  return (
    <div className="space-y-3 pb-3 pl-4">
      <SelectField label="Campo" options={fieldOptions(fields)} value={alert.field} disabled={readOnly} onValueChange={(key) => {
        const target = fields.find((item) => item.key === key);
        const allowed = listAlertConditions(target);
        onChange(withCondition({ ...alert, field: key }, allowed.includes(condition) ? condition : allowed[0], target));
      }} />
      <SelectField label="Condición" options={listAlertConditions(field).map((value) => ({ value, label: CONDITION_LABELS[value] }))} value={condition} disabled={readOnly} onValueChange={(value) => onChange(withCondition(alert, value, field))} />
      {condition === "equals" && (
        <SelectField label="Valor" options={options.map((option) => ({ value: String(option.value), label: option.label }))} value={String(alert.equals)} disabled={readOnly}
          onValueChange={(value) => patch({ equals: options.find((option) => String(option.value) === value)?.value })} />
      )}
      {condition === "in" && <ValuesPicker legend="Valores" field={field} values={alert.in} readOnly={readOnly} onChange={(values) => patch({ in: values })} />}
      {condition === "dueWithin" && (
        <TextField label="Días" type="number" min={0} max={LIST_MAX_DUE_DAYS} value={alert.dueWithin} disabled={readOnly}
          onChange={(event) => patch({ dueWithin: Math.min(LIST_MAX_DUE_DAYS, Math.max(0, Math.trunc(Number(event.target.value) || 0))) })} />
      )}
      <TextField label="Texto del aviso" value={alert.label ?? ""} disabled={readOnly} onChange={(event) => patch({ label: event.target.value })} />
      <SelectField label="Importancia" options={LIST_ALERT_TONES.map((value) => ({ value, label: TONE_LABELS[value] }))} value={alert.tone ?? "warn"} disabled={readOnly} onValueChange={(tone) => patch({ tone })} />
      <TextField label="Detalle (opcional)" value={alert.detail ?? ""} disabled={readOnly} onChange={(event) => patch({ detail: event.target.value || undefined })} />
      {unlessFields.length > 0 && (
        <SelectField label="No avisar cuando" options={[{ value: NONE, label: "Avisar siempre" }, ...fieldOptions(unlessFields)]} value={alert.unless?.field ?? NONE} disabled={readOnly}
          onValueChange={(key) => patch({ unless: key === NONE ? undefined : { field: key, in: conditionDefault("in", unlessFields.find((item) => item.key === key)) } })} />
      )}
      {unlessField && <ValuesPicker legend="Sea alguno de" field={unlessField} values={alert.unless.in ?? []} readOnly={readOnly} onChange={(values) => patch({ unless: { field: unlessField.key, in: values } })} />}
    </div>
  );
}

export function ListAlertsEditor({ fields, alerts, readOnly, onChange }) {
  const [open, setOpen] = useState(null);
  return (
    <div className="space-y-2">
      {alerts.length > 0 && (
        <ul className="divide-y divide-[hsl(var(--border))]">
          {alerts.map((alert, index) => (
            <li key={index}>
              <div className="flex items-center gap-1">
                <button type="button" aria-expanded={open === index} onClick={() => setOpen(open === index ? null : index)} className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-2 text-left text-sm [@media(pointer:coarse)]:min-h-11">
                  <span className={cn("h-2 w-2 shrink-0 rounded-full", TONE_DOT[alert.tone ?? "warn"])} aria-hidden="true" />
                  <span className="sr-only">{TONE_LABELS[alert.tone ?? "warn"]}</span>
                  <span className="min-w-0 flex-1 truncate">{alert.label || "Aviso sin texto"}</span>
                  <ChevronDown className={cn("h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))] transition-transform", open === index && "rotate-180")} aria-hidden="true" />
                </button>
                {!readOnly && (
                  <Button type="button" size="icon" variant="ghost" className="h-7 w-7 shrink-0 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" aria-label={`Quitar aviso ${alert.label}`}
                    onClick={() => { setOpen(null); onChange(alerts.filter((_, i) => i !== index)); }}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
              {open === index && <AlertForm alert={alert} fields={fields} readOnly={readOnly} onChange={(next) => onChange(alerts.map((item, i) => (i === index ? next : item)))} />}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && fields.length > 0 && alerts.length < LIST_MAX_ALERTS && (
        <Button type="button" size="sm" variant="outline" onClick={() => { setOpen(alerts.length); onChange([...alerts, newAlert(fields)]); }}><Plus className="h-3.5 w-3.5" />Agregar aviso</Button>
      )}
    </div>
  );
}
