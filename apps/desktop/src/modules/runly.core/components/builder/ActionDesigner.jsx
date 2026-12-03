// Module Builder — designer of one declarative action: how it looks, where it appears, when it is
// offered, what it asks, what it does (steps) and what happens after. Everything is checked live by
// the compiler's own validation, and the preview shows the button and a plain-language summary.
import { useEffect, useMemo, useState } from "react";
import * as Lucide from "lucide-react";
import {
  Button, CheckboxField, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, SegmentedControl, SelectField, SwitchField, TextField,
} from "@runly/ui";
import { Plus, Trash2, Zap } from "lucide-react";
import { ACTION_ICON_NAMES, ACTION_PLACEMENTS, PARAM_TYPES, actionKind } from "@runly/module-compiler/browser";
import { slugify } from "../../lib/builderHelpers";
import { PLACEMENT_LABELS, VARIANT_LABELS, checkActionExpression, contextFields, describeAction, newAction, validateDraftAction } from "../../lib/actionHelpers";
import { ExpressionEditor } from "./ExpressionEditor";
import { ActionStepsEditor } from "./ActionStepsEditor";

const PARAM_LABELS = { text: "Texto", textarea: "Texto largo", number: "Entero", decimal: "Decimal", boolean: "Sí/No", select: "Selección", date: "Fecha" };
const clone = (value) => JSON.parse(JSON.stringify(value));
const BUTTON_VARIANT = { primary: "default", secondary: "secondary", outline: "outline", destructive: "destructive", ghost: "ghost" };

function Section({ title, hint, children }) {
  return (
    <section className="space-y-3 rounded-xl border border-[hsl(var(--border))] p-3 sm:p-4">
      <div><h4 className="text-sm font-semibold">{title}</h4>{hint && <p className="text-xs text-[hsl(var(--muted-foreground))]">{hint}</p>}</div>
      {children}
    </section>
  );
}

function ParamsEditor({ params, onChange, readOnly }) {
  const patch = (index, next) => onChange(params.map((param, i) => (i === index ? { ...param, ...next } : param)));
  return (
    <div className="space-y-3">
      {params.map((param, index) => (
        <div key={index} className="space-y-3 rounded-lg border border-[hsl(var(--border))] p-2.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label="Pregunta" value={param.label ?? ""} disabled={readOnly} onChange={(e) => patch(index, { label: e.target.value, key: param.key || slugify(e.target.value) })} />
            <SelectField label="Tipo de dato" options={PARAM_TYPES.map((type) => ({ value: type, label: PARAM_LABELS[type] }))} value={param.type ?? "text"} disabled={readOnly} onValueChange={(type) => patch(index, { type, options: type === "select" ? param.options ?? [{ value: "opcion_1", label: "Opción 1" }] : undefined })} />
          </div>
          {param.type === "select" && (
            <TextField label="Opciones (separadas por coma)" value={(param.options ?? []).map((o) => o.label ?? o.value).join(", ")} disabled={readOnly}
              onChange={(e) => patch(index, { options: e.target.value.split(",").map((t) => t.trim()).filter(Boolean).map((label) => ({ value: slugify(label), label })) })} />
          )}
          <div className="flex items-center justify-between gap-3">
            <SwitchField label="Obligatorio" checked={Boolean(param.required)} disabled={readOnly} onChange={(required) => patch(index, { required })} />
            {!readOnly && <Button type="button" size="icon" variant="ghost" className="text-red-600" aria-label={`Quitar ${param.label || "pregunta"}`} onClick={() => onChange(params.filter((_, i) => i !== index))}><Trash2 className="h-3.5 w-3.5" /></Button>}
          </div>
        </div>
      ))}
      {!readOnly && params.length < 6 && <Button type="button" size="sm" variant="outline" onClick={() => onChange([...params, { key: "", label: "", type: "text", required: true }])}><Plus className="h-3.5 w-3.5" />Pedir un dato</Button>}
    </div>
  );
}

// `inline` renders the same editor as a docked pane (Workspace > Acciones) instead of a dialog; `aside` adds
// context (linked automations) next to the summary. Saving is explicit in both: an invalid action is never autosaved.
export function ActionDesigner({ open, onOpenChange, definition, entity, action, index, readOnly, onSave, inline = false, aside = null }) {
  const [draft, setDraft] = useState(null);
  useEffect(() => { if (open) setDraft(action ? clone(action) : newAction(entity, entity.actions ?? [])); }, [open, action, entity]);
  const errors = useMemo(() => (draft ? validateDraftAction(definition, entity.key, draft, index) : []), [draft, definition, entity.key, index]);
  if (!draft) return null;
  const patch = (next) => setDraft((current) => ({ ...current, ...next }));
  const presentation = actionKind(draft) === "presentation";
  const placements = draft.placements ?? [];
  const Icon = draft.icon ? Lucide[draft.icon] : null;
  const summary = describeAction(draft, definition, entity.key);
  const baseFields = contextFields(entity, draft);
  const condition = (key, label, hint) => (
    <ExpressionEditor label={label} rows={1} value={draft[key] ?? ""} onChange={(value) => patch({ [key]: value || undefined })} fields={baseFields}
      check={checkActionExpression({ source: draft[key], entity, action: draft, expected: "boolean", optional: true })} readOnly={readOnly} placeholder='estado == "pendiente"' hint={hint} expectLabel="verdadero o falso" />
  );
  const setKey = (label) => (action ? draft.key : slugify(label) || draft.key);

  const body = (
        <div className="space-y-4">
          {errors.length > 0 && (
            <ul role="alert" className="space-y-1 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-400" aria-label="Errores de la acción">
              {errors.slice(0, 6).map((error, i) => <li key={i}><strong>{error.path || "acción"}</strong>: {error.message}</li>)}
            </ul>
          )}
          <Section title="Apariencia y ubicación">
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField label="Nombre del botón" required maxLength={60} value={draft.label ?? ""} disabled={readOnly} onChange={(e) => patch({ label: e.target.value, key: setKey(e.target.value) })} />
              <SelectField label="Icono" placeholder="Sin icono" options={[{ value: "", label: "Sin icono" }, ...ACTION_ICON_NAMES.map((name) => ({ value: name, label: name }))]} value={draft.icon ?? ""} disabled={readOnly} onValueChange={(icon) => patch({ icon: icon || undefined })} />
            </div>
            <TextField label="Descripción (ayuda al pasar el cursor)" maxLength={300} value={draft.description ?? ""} disabled={readOnly} onChange={(e) => patch({ description: e.target.value || undefined })} />
            <div className="space-y-1.5"><span className="text-sm font-medium">Estilo</span>
              <SegmentedControl ariaLabel="Estilo del botón" variant="subtle" options={Object.entries(VARIANT_LABELS).map(([value, label]) => ({ value, label }))} value={draft.variant ?? "secondary"} disabled={readOnly} onChange={(variant) => patch({ variant })} />
            </div>
            <fieldset className="space-y-1.5"><legend className="text-sm font-medium">Dónde aparece</legend>
              {ACTION_PLACEMENTS.filter((p) => !(presentation && p === "bulk")).map((place) => (
                <CheckboxField key={place} label={PLACEMENT_LABELS[place]} checked={placements.includes(place)} disabled={readOnly} onChange={(e) => patch({ placements: e.target.checked ? [...placements, place] : placements.filter((p) => p !== place) })} />
              ))}
            </fieldset>
          </Section>
          <Section title="Cuándo se ofrece" hint="Se evalúa con los datos de cada registro (y del usuario: user_name, user_is_admin).">
            {condition("visibleWhen", "Mostrar solo cuando", "Vacío = siempre visible.")}
            {condition("enabledWhen", "Permitir solo cuando", "Si no se cumple, el botón aparece desactivado con la razón.")}
            {draft.enabledWhen && <TextField label="Razón si está desactivado" value={draft.disabledReason ?? ""} disabled={readOnly} onChange={(e) => patch({ disabledReason: e.target.value || undefined })} />}
          </Section>
          {!presentation && (
            <Section title="Datos que pide" hint="Se piden antes de ejecutar y se validan en el navegador y en el servidor. Úsalos en los pasos como param_<clave>.">
              <ParamsEditor params={draft.params ?? []} onChange={(params) => patch({ params: params.map((p) => ({ ...p, key: p.key || slugify(p.label) })) })} readOnly={readOnly} />
            </Section>
          )}
          <Section title={presentation ? "Qué muestra o abre" : "Qué hace"} hint={presentation ? "Solo navegación y mensajes: no cambia datos." : "Cada paso usa los servicios del módulo: fórmulas, reglas, únicos y permisos se aplican igual que al guardar a mano."}>
            <ActionStepsEditor steps={draft.steps ?? []} onChange={(steps) => patch({ steps })} definition={definition} entity={entity} action={draft} readOnly={readOnly} presentation={presentation} />
          </Section>
          <Section title="Confirmación y resultado">
            <SwitchField label="Pedir confirmación" checked={Boolean(draft.confirm)} disabled={readOnly} onChange={(on) => patch({ confirm: on ? { destructive: draft.variant === "destructive" } : undefined })} />
            {draft.confirm && (
              <>
                <TextField label="Título" value={draft.confirm.title ?? ""} disabled={readOnly} onChange={(e) => patch({ confirm: { ...draft.confirm, title: e.target.value || undefined } })} />
                <TextField label="Mensaje" hint="Puedes usar {{campo}} y {{selected_count}}." value={draft.confirm.message ?? ""} disabled={readOnly} onChange={(e) => patch({ confirm: { ...draft.confirm, message: e.target.value || undefined } })} />
                <SwitchField label="Es una acción destructiva" checked={Boolean(draft.confirm.destructive)} disabled={readOnly} onChange={(destructive) => patch({ confirm: { ...draft.confirm, destructive } })} />
              </>
            )}
            {!presentation && (
              <>
                <TextField label="Mensaje de éxito" hint="Ejemplo: Solicitud {{folio}} aprobada." value={draft.success ?? ""} disabled={readOnly} onChange={(e) => patch({ success: e.target.value || undefined })} />
                <TextField label="Mensaje de error" value={draft.failure ?? ""} disabled={readOnly} onChange={(e) => patch({ failure: e.target.value || undefined })} />
                <SelectField label="Después de ejecutar" options={[{ value: "refresh", label: "Actualizar la lista" }, { value: "list", label: "Volver a la lista" }, { value: "close", label: "Cerrar el registro" }]} value={draft.after ?? "refresh"} disabled={readOnly} onValueChange={(after) => patch({ after })} />
                {placements.includes("bulk") && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <SelectField label="En selección múltiple" options={[{ value: "partial", label: "Parcial: resultado por registro" }, { value: "atomic", label: "Todo o nada" }]} value={draft.bulk?.mode ?? "partial"} disabled={readOnly} onValueChange={(mode) => patch({ bulk: { ...draft.bulk, mode } })} />
                    <TextField label="Máximo de registros (1 a 100)" value={String(draft.bulk?.max ?? 50)} disabled={readOnly} onChange={(e) => patch({ bulk: { ...draft.bulk, max: Number(e.target.value) || undefined } })} />
                  </div>
                )}
              </>
            )}
          </Section>
          <Section title="Vista previa">
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" variant={BUTTON_VARIANT[draft.variant ?? "secondary"]} title={draft.description}>{Icon && <Icon className="h-4 w-4" />}{draft.label || "Nombre del botón"}</Button>
              <span className="text-xs text-[hsl(var(--muted-foreground))]">{placements.map((p) => PLACEMENT_LABELS[p]).join(" · ") || "Sin ubicación"}</span>
            </div>
            <ul className="list-disc space-y-1 pl-5 text-sm" aria-label="Qué hace esta acción">{summary.lines.map((line) => <li key={line}>{line}</li>)}</ul>
            {summary.permissions.length > 0 && <p className="text-xs text-[hsl(var(--muted-foreground))]">Quien la ejecute necesita: {summary.permissions.join(", ")}. El botón no concede permisos.</p>}
          </Section>
        </div>
  );
  const save = () => { const { _entity, ...clean } = draft; onSave(clean); onOpenChange?.(false); };
  const saveDisabled = errors.length > 0 || !draft.label?.trim();
  if (inline) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto p-4 pb-6">
          <div className="mb-4 flex items-start gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-(--builder-accent-soft) text-(--builder-accent-text)"><Zap className="h-4 w-4" /></span><div className="min-w-0"><h2 className="truncate text-base font-semibold">{action ? draft.label || "Acción" : "Nueva acción"}</h2><p className="text-sm text-[hsl(var(--muted-foreground))]">Un botón que hace algo con los registros de {entity.pluralLabel ?? entity.label}. El servidor vuelve a comprobar permisos y condiciones al ejecutarlo.</p></div></div>
          <div className="grid gap-4 2xl:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="min-w-0">{body}</div>
            {aside && <div className="min-w-0 space-y-4 2xl:sticky 2xl:top-0 2xl:self-start">{aside}</div>}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[hsl(var(--border))] bg-[hsl(var(--card))] px-4 py-2.5 pr-20">
          {errors.length > 0 && <span className="mr-auto text-xs text-red-600">{errors.length} problema(s) por resolver para guardar.</span>}
          {!readOnly && <Button type="button" variant="outline" onClick={() => onOpenChange?.(false)}>Descartar cambios</Button>}
          {!readOnly && <Button type="button" disabled={saveDisabled} onClick={save}>Guardar acción</Button>}
        </div>
      </div>
    );
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="2xl" scrollable submitOnEnter={false}>
        <DialogHeader icon={Zap}>
          <DialogTitle>{action ? "Editar acción" : "Nueva acción"}</DialogTitle>
          <DialogDescription>Un botón que hace algo con los registros de {entity.pluralLabel ?? entity.label}. El servidor vuelve a comprobar permisos y condiciones al ejecutarlo.</DialogDescription>
        </DialogHeader>
        {body}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{readOnly ? "Cerrar" : "Cancelar"}</Button>
          {!readOnly && <Button type="button" disabled={saveDisabled} onClick={save}>Guardar acción</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
