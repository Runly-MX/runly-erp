// Module Builder — editor of the ordered steps of one action (business or presentation).
// Values are expressions of the shared language, checked live against the action's context.
import { Button, SelectField, SwitchField, TextField, CheckboxField } from "@runly/ui";
import { Trash2 } from "lucide-react";
import { ExpressionEditor } from "./ExpressionEditor";
import { BUSINESS_STEP_OPS, OP_LABELS, PRESENTATION_STEP_OPS, checkActionExpression, contextFields, newStep } from "../../lib/actionHelpers";

const FIELD_WRITABLE = new Set(["text", "textarea", "number", "decimal", "boolean", "select", "date", "email", "phone", "color", "relation", "markdown"]);
const toneOptions = [{ value: "success", label: "Éxito" }, { value: "info", label: "Informativo" }, { value: "warning", label: "Aviso" }, { value: "error", label: "Error" }];

// field -> expression assignments of an "update" or "create" step.
function SetEditor({ target, set, onChange, action, entity, readOnly }) {
  const used = Object.keys(set ?? {});
  const options = (target?.fields ?? []).filter((f) => FIELD_WRITABLE.has(f.type) && !f.targetExternal).map((f) => ({ value: f.key, label: f.label }));
  const free = options.filter((option) => !used.includes(option.value));
  const fields = contextFields(entity, action, { withParams: true });
  return (
    <div className="space-y-3">
      {used.map((name) => {
        const check = checkActionExpression({ source: set[name], entity, action, withParams: true });
        return (
          <div key={name} className="space-y-1 rounded-lg border border-[hsl(var(--border))] p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">{options.find((o) => o.value === name)?.label ?? name}</span>
              {!readOnly && <Button type="button" size="icon" variant="ghost" className="text-red-600" aria-label={`Quitar ${name}`} onClick={() => { const next = { ...set }; delete next[name]; onChange(next); }}><Trash2 className="h-3.5 w-3.5" /></Button>}
            </div>
            <ExpressionEditor label="Nuevo valor" rows={1} value={set[name]} onChange={(value) => onChange({ ...set, [name]: value })} fields={fields} check={check} readOnly={readOnly} placeholder={'"aprobada"  ·  user_name  ·  param_motivo'} />
          </div>
        );
      })}
      {!readOnly && free.length > 0 && (
        <SelectField label="Agregar campo" placeholder="Elige el campo a cambiar" options={free} value="" onValueChange={(value) => onChange({ ...set, [value]: "" })} />
      )}
    </div>
  );
}

function StepFields({ step, patch, definition, entity, action, readOnly }) {
  const target = (definition.entities ?? []).find((e) => e.key === (step.op === "create" ? step.entity : entity.key));
  const stateFields = (entity.fields ?? []).filter((f) => f.type === "select");
  const stateField = stateFields.find((f) => f.key === step.field);
  const values = (stateField?.options ?? []).map((o) => (typeof o === "object" ? { value: o.value, label: o.label ?? o.value } : { value: o, label: o }));
  switch (step.op) {
    case "update": return <SetEditor target={entity} set={step.set} onChange={(set) => patch({ set })} action={action} entity={entity} readOnly={readOnly} />;
    case "create": return (
      <div className="space-y-3">
        <SelectField label="Entidad a crear" placeholder="Selecciona la entidad" options={(definition.entities ?? []).map((e) => ({ value: e.key, label: e.label }))} value={step.entity ?? ""} disabled={readOnly} onValueChange={(value) => patch({ entity: value, set: {} })} />
        {step.entity && <SetEditor target={target} set={step.set} onChange={(set) => patch({ set })} action={action} entity={entity} readOnly={readOnly} />}
      </div>
    );
    case "transition": return (
      <div className="space-y-3">
        <SelectField label="Campo de estado" options={stateFields.map((f) => ({ value: f.key, label: f.label }))} value={step.field ?? ""} disabled={readOnly} onValueChange={(field) => patch({ field, from: [], to: "" })} />
        {stateField && (
          <>
            <fieldset className="space-y-1.5"><legend className="text-sm font-medium">Solo si está en (opcional)</legend>
              {values.map((v) => <CheckboxField key={v.value} label={v.label} checked={(step.from ?? []).includes(v.value)} disabled={readOnly} onChange={(e) => patch({ from: e.target.checked ? [...(step.from ?? []), v.value] : (step.from ?? []).filter((x) => x !== v.value) })} />)}
            </fieldset>
            <SelectField label="Pasa a" options={values} value={step.to ?? ""} disabled={readOnly} onValueChange={(to) => patch({ to })} />
          </>
        )}
        {!stateFields.length && <p className="text-xs text-amber-700 dark:text-amber-400">La entidad necesita un campo de selección para usarlo como estado.</p>}
      </div>
    );
    case "setEnabled": return <SwitchField label={step.enabled ? "Activa el registro" : "Desactiva el registro"} checked={Boolean(step.enabled)} disabled={readOnly} onChange={(enabled) => patch({ enabled })} />;
    case "automation": return <SelectField label="Automatización de esta entidad" placeholder="Selecciona" options={(definition.automations ?? []).filter((a) => a.trigger?.type === "record" && a.trigger.entity === entity.key).map((a) => ({ value: a.key, label: a.label ?? a.key }))} value={step.key ?? ""} disabled={readOnly} onValueChange={(key) => patch({ key })} />;
    case "openForm": return <SelectField label="Formulario" options={[{ value: "edit", label: "Editar el registro" }, { value: "create", label: "Crear uno nuevo" }]} value={step.mode ?? "edit"} disabled={readOnly} onValueChange={(mode) => patch({ mode })} />;
    case "openRecord": return (
      <SelectField label="Qué registro" options={[{ value: "", label: "El registro actual" }, ...(entity.fields ?? []).filter((f) => f.type === "relation" && f.targetEntity && !f.targetExternal).map((f) => ({ value: f.key, label: `El relacionado en «${f.label}»` }))]} value={step.field ?? ""} disabled={readOnly} onValueChange={(field) => patch({ field: field || undefined })} />
    );
    case "openView": return <SelectField label="Vista" placeholder="Selecciona la vista" options={[...new Set([...(definition.views ?? []).map((v) => v.key)])].map((key) => ({ value: key, label: key }))} value={step.view ?? ""} disabled={readOnly} onValueChange={(view) => patch({ view })} />;
    case "navigate": return <TextField label="Ruta dentro del módulo" placeholder={`/app/m/${definition.key}/...`} value={step.path ?? ""} disabled={readOnly} onChange={(e) => patch({ path: e.target.value })} />;
    case "message": return (
      <div className="space-y-3">
        <TextField label="Mensaje" hint="Usa {{campo}} para incluir valores." value={step.text ?? ""} disabled={readOnly} onChange={(e) => patch({ text: e.target.value })} />
        <SelectField label="Tipo" options={toneOptions} value={step.tone ?? "success"} disabled={readOnly} onValueChange={(tone) => patch({ tone })} />
      </div>
    );
    default: return <p className="text-xs text-[hsl(var(--muted-foreground))]">Sin configuración.</p>;
  }
}

export function ActionStepsEditor({ steps, onChange, definition, entity, action, readOnly, presentation }) {
  const ops = presentation ? PRESENTATION_STEP_OPS : BUSINESS_STEP_OPS;
  const patchAt = (index, patch) => onChange(steps.map((step, i) => (i === index ? { ...step, ...patch } : step)));
  return (
    <div className="space-y-3">
      {steps.map((step, index) => (
        <div key={index} className="space-y-3 rounded-xl border border-[hsl(var(--border))] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold">{index + 1}. {OP_LABELS[step.op] ?? step.op}</span>
            {!readOnly && steps.length > 1 && <Button type="button" size="icon" variant="ghost" className="text-red-600" aria-label={`Quitar paso ${index + 1}`} onClick={() => onChange(steps.filter((_, i) => i !== index))}><Trash2 className="h-3.5 w-3.5" /></Button>}
          </div>
          <StepFields step={step} patch={(p) => patchAt(index, p)} definition={definition} entity={entity} action={action} readOnly={readOnly} />
        </div>
      ))}
      {!readOnly && (
        <SelectField label="Agregar paso" placeholder="Elige qué debe hacer" options={ops.map((op) => ({ value: op, label: OP_LABELS[op] }))} value="" onValueChange={(op) => onChange([...steps, newStep(op, entity)])} />
      )}
    </div>
  );
}
