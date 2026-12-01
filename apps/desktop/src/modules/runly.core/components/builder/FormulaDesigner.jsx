// Module Builder — designer of a calculated (formula) field: result type, presentation,
// the expression editor and a live preview computed with sample values by the real engine.
import { useMemo, useState } from "react";
import { SegmentedControl, SelectField, TextField } from "@runly/ui";
import { ExpressionEditor } from "./ExpressionEditor";
import {
  RESULT_TYPES, checkFormula, formatPreviewValue, isFormulaSource, previewFormula, sampleValue,
} from "../../lib/formulaHelpers";

const BOOLEAN_OPTIONS = [{ value: "true", label: "Sí" }, { value: "false", label: "No" }];

function parseSample(field, raw) {
  if (raw === "" || raw === undefined) return null;
  if (["number", "decimal"].includes(field.type) || field.type === "rollup") { const n = Number(raw); return Number.isFinite(n) ? n : null; }
  if (field.type === "boolean") return raw === "true";
  return raw;
}

// Sample inputs for the fields a formula or rule reads (formulas they read are computed, not typed).
export function SampleInputs({ dependencies, entity, selfKey, values, onChange }) {
  const inputs = dependencies.map((key) => (entity?.fields ?? []).find((field) => field.key === key)).filter((field) => field && field.key !== selfKey && field.type !== "formula");
  if (!inputs.length) return null;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {inputs.map((field) => {
        const raw = values[field.key] ?? String(sampleValue(field) ?? "");
        const set = (value) => onChange({ ...values, [field.key]: value });
        if (field.type === "boolean") return <SelectField key={field.key} label={field.label} options={BOOLEAN_OPTIONS} value={raw} onValueChange={set} />;
        if (field.type === "select") return <SelectField key={field.key} label={field.label} options={(field.options ?? []).map((o) => (typeof o === "object" ? { value: String(o.value), label: o.label ?? String(o.value) } : { value: String(o), label: String(o) }))} value={raw} onValueChange={set} />;
        return <TextField key={field.key} label={field.label} value={raw} placeholder={["date", "datetime"].includes(field.type) ? "AAAA-MM-DD" : undefined} onChange={(event) => set(event.target.value)} />;
      })}
    </div>
  );
}

export function sampleRecord(entity, dependencies, values) {
  const record = {};
  for (const key of dependencies) {
    const field = (entity?.fields ?? []).find((item) => item.key === key);
    if (field && isFormulaSource(field) && field.type !== "formula") record[key] = parseSample(field, values[key] ?? String(sampleValue(field) ?? ""));
  }
  return record;
}

export function FormulaDesigner({ draft, entity, onPatch, readOnly, check }) {
  const [values, setValues] = useState({});
  const fields = (entity?.fields ?? []).filter((field) => field.key !== draft.key && isFormulaSource(field));
  const preview = useMemo(() => {
    if (!check.ok) return null;
    return previewFormula({ tree: check.tree, resultType: draft.resultType, entity, fieldKey: draft.key, sample: sampleRecord(entity, check.dependencies, values) });
  }, [check, draft.resultType, draft.key, entity, values]);

  return (
    <div className="space-y-4 rounded-xl border border-[hsl(var(--border))] p-3">
      <div className="space-y-1.5">
        <span className="text-sm font-medium">Tipo de resultado</span>
        <SegmentedControl
          ariaLabel="Tipo de resultado"
          variant="subtle"
          options={RESULT_TYPES}
          value={draft.resultType ?? "number"}
          disabled={readOnly}
          onChange={(resultType) => onPatch({ resultType, displayFormat: resultType === "number" ? draft.displayFormat : undefined })}
        />
      </div>
      {(draft.resultType ?? "number") === "number" && (
        <SelectField
          label="Presentación"
          options={[{ value: "number", label: "Número" }, { value: "currency", label: "Moneda" }]}
          value={draft.displayFormat ?? "number"}
          disabled={readOnly}
          onValueChange={(displayFormat) => onPatch({ displayFormat })}
        />
      )}
      <ExpressionEditor
        value={draft.expression ?? ""}
        onChange={(expression) => onPatch({ expression })}
        fields={fields}
        check={check}
        readOnly={readOnly}
        placeholder="cantidad * precio * (1 - descuento / 100)"
        hint="El servidor calcula el valor al guardar. Los usuarios no pueden editarlo."
      />
      {check.ok && (
        <div className="space-y-3 rounded-lg bg-[hsl(var(--muted))]/50 p-3">
          <p className="text-xs font-medium text-[hsl(var(--muted-foreground))]">Prueba con datos de ejemplo</p>
          <SampleInputs dependencies={check.dependencies} entity={entity} selfKey={draft.key} values={values} onChange={setValues} />
          <p className="text-sm">
            Resultado: <strong data-testid="formula-preview">{preview?.ok ? formatPreviewValue(preview.value, draft.resultType ?? "number") : preview?.message}</strong>
          </p>
        </div>
      )}
    </div>
  );
}

export { checkFormula };
