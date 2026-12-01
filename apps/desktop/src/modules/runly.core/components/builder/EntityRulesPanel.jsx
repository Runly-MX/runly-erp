// Module Builder — "Reglas de datos" of one entity: unique constraints (a value or a combination
// of values that cannot repeat) and validation rules (a condition every saved record must meet).
// Both are enforced by the server on every write; this panel only declares them.
import { useEffect, useMemo, useState } from "react";
import {
  Button, CheckboxField, ConfirmDialog, Dialog, DialogContent, DialogFooter, DialogHeader, DialogDescription, DialogTitle,
  SwitchField, TextField,
} from "@runly/ui";
import { Fingerprint, Pencil, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { slugify } from "../../lib/builderHelpers";
import { checkFormula, evaluateRule, isFormulaSource } from "../../lib/formulaHelpers";
import { ExpressionEditor } from "./ExpressionEditor";
import { SampleInputs, sampleRecord } from "./FormulaDesigner";

const UNIQUE_TYPES = new Set(["text", "number", "decimal", "select", "date", "datetime", "email", "phone", "relation", "boolean", "color"]);
const MAX_UNIQUE_FIELDS = 4;

function RuleRow({ icon: Icon, title, subtitle, readOnly, onEdit, onDelete }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-[hsl(var(--border))] px-3 py-2.5">
      <Icon className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{title}</p>
        <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">{subtitle}</p>
      </div>
      {!readOnly && (
        <>
          <Button size="icon" variant="ghost" aria-label={`Editar ${title}`} onClick={onEdit}><Pencil className="h-3.5 w-3.5" /></Button>
          <Button size="icon" variant="ghost" className="text-red-600" aria-label={`Eliminar ${title}`} onClick={onDelete}><Trash2 className="h-3.5 w-3.5" /></Button>
        </>
      )}
    </div>
  );
}

function UniqueDialog({ open, onOpenChange, entity, unique, existing, onSave }) {
  const [draft, setDraft] = useState({ fields: [], message: "", activeOnly: true });
  useEffect(() => { if (open) setDraft(unique ?? { fields: [], message: "", activeOnly: true }); }, [open, unique]);
  const candidates = (entity.fields ?? []).filter((field) => UNIQUE_TYPES.has(field.type));
  const labels = draft.fields.map((key) => candidates.find((field) => field.key === key)?.label ?? key);
  const name = unique?.name ?? uniqueName(draft.fields, existing);
  const toggle = (key, checked) => setDraft((d) => ({ ...d, fields: checked ? [...d.fields, key].slice(0, MAX_UNIQUE_FIELDS) : d.fields.filter((item) => item !== key) }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md" submitOnEnter={false}>
        <DialogHeader icon={Fingerprint}>
          <DialogTitle>{unique ? "Editar valor único" : "Nuevo valor único"}</DialogTitle>
          <DialogDescription>Impide que dos registros de la misma empresa repitan el mismo valor. Elige un campo, o varios para que cuente la combinación.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Campos (máximo {MAX_UNIQUE_FIELDS})</legend>
            {candidates.length ? candidates.map((field) => (
              <CheckboxField key={field.key} label={field.label} checked={draft.fields.includes(field.key)} disabled={!draft.fields.includes(field.key) && draft.fields.length >= MAX_UNIQUE_FIELDS} onChange={(event) => toggle(field.key, event.target.checked)} />
            )) : <p className="text-xs text-[hsl(var(--muted-foreground))]">Agrega primero campos de texto, número, fecha o selección.</p>}
          </fieldset>
          <TextField
            label="Mensaje si se repite (opcional)"
            placeholder={labels.length ? `Ya existe un registro con el mismo valor de ${labels.join(" + ").toLowerCase()}.` : "Ese valor ya existe."}
            value={draft.message ?? ""}
            maxLength={200}
            onChange={(event) => setDraft((d) => ({ ...d, message: event.target.value }))}
          />
          {entity.softDelete !== false && (
            <SwitchField
              label="Ignorar registros desactivados"
              description="Un registro desactivado libera su valor. Al reactivarlo se vuelve a comprobar."
              checked={draft.activeOnly !== false}
              onChange={(activeOnly) => setDraft((d) => ({ ...d, activeOnly }))}
            />
          )}
          <p className="text-xs text-[hsl(var(--muted-foreground))]">Los campos vacíos no cuentan como repetidos. Si ya existen duplicados, al publicar se te mostrará cuáles son y no se modificará ningún registro.</p>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button type="button" disabled={!draft.fields.length} onClick={() => { onSave({ ...draft, name, message: draft.message?.trim() || undefined, activeOnly: draft.activeOnly === false ? false : undefined }); onOpenChange(false); }}>Guardar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function uniqueName(fields, existing) {
  const base = slugify(fields.join("_")).slice(0, 40) || "unico";
  let name = base;
  for (let i = 2; (existing ?? []).some((item) => item.name === name); i++) name = `${base}_${i}`;
  return name;
}

function CheckDialog({ open, onOpenChange, entity, check, existing, onSave }) {
  const [draft, setDraft] = useState({ expression: "", message: "", label: "" });
  const [values, setValues] = useState({});
  useEffect(() => { if (open) { setDraft(check ?? { expression: "", message: "", label: "" }); setValues({}); } }, [open, check]);
  const fields = (entity.fields ?? []).filter(isFormulaSource);
  const status = useMemo(() => {
    const result = checkFormula({ source: draft.expression, resultType: "boolean", entity: { ...entity, fields: entity.fields }, fieldKey: "__regla" });
    return result.ok && result.type !== "boolean" ? { ok: false, dependencies: result.dependencies, error: { message: "La regla debe dar verdadero o falso (por ejemplo, cantidad >= 0)." } } : result;
  }, [draft.expression, entity]);
  const verdict = useMemo(() => (status.ok ? evaluateRule({ tree: status.tree, entity, sample: sampleRecord(entity, status.dependencies, values) }) : null), [status, entity, values]);
  const key = check?.key ?? uniqueKey(draft.label || draft.message, existing);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" submitOnEnter={false}>
        <DialogHeader icon={ShieldCheck}>
          <DialogTitle>{check ? "Editar regla" : "Nueva regla de validación"}</DialogTitle>
          <DialogDescription>Cada registro debe cumplirla para guardarse. Si no se cumple, se muestra el mensaje y no se guarda.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <ExpressionEditor
            label="Condición que debe cumplirse"
            value={draft.expression}
            onChange={(expression) => setDraft((d) => ({ ...d, expression }))}
            fields={fields}
            check={status}
            expectLabel="verdadero o falso"
            rows={2}
            placeholder="fecha_fin > fecha_inicio"
            hint="Si un campo opcional puede estar vacío, incluye ese caso: EMPTY(descuento) OR descuento <= 100."
          />
          <TextField label="Mensaje de error" required maxLength={200} placeholder="La fecha final debe ser posterior a la inicial." value={draft.message} onChange={(event) => setDraft((d) => ({ ...d, message: event.target.value }))} />
          {status.ok && (
            <div className="space-y-3 rounded-lg bg-[hsl(var(--muted))]/50 p-3">
              <p className="text-xs font-medium text-[hsl(var(--muted-foreground))]">Prueba con datos de ejemplo</p>
              <SampleInputs dependencies={status.dependencies} entity={entity} values={values} onChange={setValues} />
              <p className="text-sm">Con estos datos: <strong>{verdict?.ok ? (verdict.value === true ? "se cumple" : "no se cumple") : verdict?.message}</strong></p>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button type="button" disabled={!status.ok || !draft.message?.trim()} onClick={() => { onSave({ key, expression: draft.expression, message: draft.message.trim(), ...(draft.label ? { label: draft.label } : {}) }); onOpenChange(false); }}>Guardar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function uniqueKey(text, existing) {
  const base = slugify(text).slice(0, 30) || "regla";
  let key = /^[a-z]/.test(base) ? base : `r_${base}`;
  for (let i = 2; (existing ?? []).some((item) => item.key === key); i++) key = `${base}_${i}`;
  return key;
}

export function EntityRulesPanel({ entity, readOnly, onChange }) {
  const uniques = entity.uniques ?? [];
  const checks = entity.checks ?? [];
  const [uniqueDialog, setUniqueDialog] = useState({ open: false, index: -1 });
  const [checkDialog, setCheckDialog] = useState({ open: false, index: -1 });
  const [confirm, setConfirm] = useState(null);
  const label = (key) => (entity.fields ?? []).find((field) => field.key === key)?.label ?? key;
  const replace = (list, index, value) => (index >= 0 ? list.map((item, i) => (i === index ? value : item)) : [...list, value]);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <ShieldCheck className="h-4 w-4 text-[hsl(var(--muted-foreground))]" />
        <h3 className="text-sm font-semibold">Reglas de datos</h3>
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-[hsl(var(--muted-foreground))]">Valores únicos</span>
          {!readOnly && <Button size="sm" variant="outline" onClick={() => setUniqueDialog({ open: true, index: -1 })}><Plus className="h-3.5 w-3.5" />Agregar</Button>}
        </div>
        {uniques.length ? uniques.map((unique, index) => (
          <RuleRow key={unique.name} icon={Fingerprint} title={unique.fields.map(label).join(" + ")} subtitle={unique.message ?? "No se puede repetir dentro de la empresa."} readOnly={readOnly}
            onEdit={() => setUniqueDialog({ open: true, index })} onDelete={() => setConfirm({ kind: "unique", index, title: unique.fields.map(label).join(" + ") })} />
        )) : <p className="text-xs text-[hsl(var(--muted-foreground))]">Ninguno. Úsalo para números de serie, folios o códigos que no deben repetirse.</p>}
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-[hsl(var(--muted-foreground))]">Reglas de validación</span>
          {!readOnly && <Button size="sm" variant="outline" onClick={() => setCheckDialog({ open: true, index: -1 })}><Plus className="h-3.5 w-3.5" />Agregar</Button>}
        </div>
        {checks.length ? checks.map((check, index) => (
          <RuleRow key={check.key} icon={ShieldCheck} title={check.message} subtitle={check.expression} readOnly={readOnly}
            onEdit={() => setCheckDialog({ open: true, index })} onDelete={() => setConfirm({ kind: "check", index, title: check.message })} />
        )) : <p className="text-xs text-[hsl(var(--muted-foreground))]">Ninguna. Úsalo para cantidades no negativas, rangos o fechas coherentes.</p>}
      </div>

      <UniqueDialog open={uniqueDialog.open} onOpenChange={(open) => setUniqueDialog((s) => ({ ...s, open }))} entity={entity} existing={uniques}
        unique={uniques[uniqueDialog.index]} onSave={(unique) => onChange({ uniques: replace(uniques, uniqueDialog.index, unique) })} />
      <CheckDialog open={checkDialog.open} onOpenChange={(open) => setCheckDialog((s) => ({ ...s, open }))} entity={entity} existing={checks}
        check={checks[checkDialog.index]} onSave={(check) => onChange({ checks: replace(checks, checkDialog.index, check) })} />
      <ConfirmDialog
        open={Boolean(confirm)}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={confirm?.kind === "unique" ? "Quitar valor único" : "Quitar regla"}
        description={`Se dejará de exigir «${confirm?.title ?? ""}». Los registros existentes no cambian.`}
        confirmLabel="Quitar"
        onConfirm={() => {
          if (confirm.kind === "unique") onChange({ uniques: uniques.filter((_, i) => i !== confirm.index) });
          else onChange({ checks: checks.filter((_, i) => i !== confirm.index) });
          setConfirm(null);
        }}
      />
    </div>
  );
}
