// Dialogs of declarative module actions: confirmation + parameters, and the per-record result of
// a bulk run (failures are never hidden). Uses the shared @runly/ui form components.
import { AlertTriangle, CheckCircle2, ListChecks, Play, ShieldAlert } from "lucide-react";
import {
  Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
  DateField, NumberField, SelectField, SwitchField, TextField, TextareaField,
} from "@runly/ui";

const optionsOf = (param) => (param.options ?? []).map((o) => (typeof o === "object" ? { value: String(o.value), label: o.label ?? String(o.value) } : { value: String(o), label: String(o) }));
const valueOf = (event) => (event && event.target ? event.target.value : event);

function ParamField({ param, value, error, onChange }) {
  const common = { label: param.label, required: param.required, error, hint: param.hint ?? undefined };
  if (param.type === "textarea") return <TextareaField {...common} rows={3} value={value ?? ""} onChange={(e) => onChange(valueOf(e))} />;
  if (param.type === "number" || param.type === "decimal") return <NumberField {...common} allowDecimal={param.type === "decimal"} value={value ?? ""} onChange={(e) => onChange(valueOf(e))} />;
  if (param.type === "boolean") return <SwitchField label={param.label} checked={Boolean(value)} onChange={(checked) => onChange(Boolean(checked))} />;
  if (param.type === "select") return <SelectField {...common} options={optionsOf(param)} value={value ?? ""} placeholder="Selecciona una opción" onValueChange={onChange} />;
  if (param.type === "date") return <DateField {...common} value={value ?? ""} onChange={(e) => onChange(valueOf(e))} />;
  return <TextField {...common} value={value ?? ""} onChange={(e) => onChange(valueOf(e))} />;
}

export function ActionRunDialog({ state, onChange, onCancel, onRun, running }) {
  if (!state) return null;
  const { action, text, params, errors, eligible, skipped, overLimit, max } = state;
  const Icon = text.destructive ? ShieldAlert : Play;
  return (
    <Dialog open onOpenChange={(open) => !open && !running && onCancel()}>
      <DialogContent size="md" submitOnEnter={false}>
        <DialogHeader icon={Icon} tone={text.destructive ? "destructive" : "primary"}>
          <DialogTitle>{text.title}</DialogTitle>
          <DialogDescription>
            {text.message ?? (eligible.length > 1 ? `Se aplicará a ${eligible.length} registros.` : action.description ?? "Confirma para continuar.")}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {skipped > 0 && (
            <p className="flex items-start gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {skipped} de {eligible.length + skipped} registros no cumplen las condiciones de esta acción y se omitirán.
            </p>
          )}
          {overLimit && <p role="alert" className="text-xs text-red-600 dark:text-red-400">Esta acción admite hasta {max} registros a la vez; reduce la selección.</p>}
          {(action.params ?? []).map((param) => (
            <ParamField key={param.key} param={param} value={params[param.key]} error={errors?.[param.key]} onChange={(value) => onChange({ ...params, [param.key]: value })} />
          ))}
          {action.bulk?.mode === "atomic" && eligible.length > 1 && <p className="text-xs text-[hsl(var(--muted-foreground))]">Todo o nada: si un registro falla, no se aplica ninguno.</p>}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={running} onClick={onCancel}>Cancelar</Button>
          <Button type="button" variant={text.destructive ? "destructive" : "default"} disabled={running || overLimit || (!eligible.length && !state.toolbar)} onClick={onRun}>
            {running ? "Ejecutando…" : action.label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ActionResultDialog({ result, labelOf, onClose }) {
  if (!result) return null;
  const failures = result.results.filter((entry) => !entry.ok);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="md" submitOnEnter={false}>
        <DialogHeader icon={failures.length ? AlertTriangle : CheckCircle2} tone={failures.length ? "destructive" : "primary"}>
          <DialogTitle>{result.succeeded} de {result.total} completados</DialogTitle>
          <DialogDescription>{result.message}</DialogDescription>
        </DialogHeader>
        {failures.length > 0 && (
          <div className="max-h-72 space-y-1 overflow-y-auto rounded-xl border border-[hsl(var(--border))] p-2" aria-label="Registros con error">
            {failures.map((entry) => (
              <p key={entry.id ?? entry.message} className="flex items-start gap-2 rounded-md px-2 py-1.5 text-sm">
                <ListChecks className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <span><strong>{labelOf(entry.id)}</strong>: {entry.message}</span>
              </p>
            ))}
          </div>
        )}
        <DialogFooter><Button type="button" onClick={onClose}>Cerrar</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
