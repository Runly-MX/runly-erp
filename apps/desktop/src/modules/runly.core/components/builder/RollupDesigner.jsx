// Module Builder — designer of a rollup field: an aggregate (count, sum, average, minimum,
// maximum) over the records of another entity that point to this one through a relation.
// The server refreshes it in the same transaction as every related write.
import { SelectField } from "@runly/ui";

export const ROLLUP_AGGREGATES = [
  { value: "count", label: "Cantidad de registros" },
  { value: "sum", label: "Suma" },
  { value: "avg", label: "Promedio" },
  { value: "min", label: "Mínimo" },
  { value: "max", label: "Máximo" },
];

// Entities that hold a relation to `entity`: the possible sources of a rollup.
export function rollupSources(definition, entity) {
  return (definition?.entities ?? []).flatMap((child) => child.key === entity?.key ? [] : (child.fields ?? [])
    .filter((field) => field.type === "relation" && field.targetEntity === entity?.key)
    .map((field) => ({ child, relation: field })));
}

const isNumeric = (field) => ["number", "decimal"].includes(field.type) || (field.type === "formula" && field.resultType === "number");

export function rollupComplete(rollup) {
  return Boolean(rollup?.entity && rollup.field && rollup.aggregate && (rollup.aggregate === "count" || rollup.source));
}

export function RollupDesigner({ draft, entity, definition, onPatch, readOnly }) {
  const rollup = draft.rollup ?? {};
  const sources = rollupSources(definition, entity);
  const current = `${rollup.entity ?? ""}.${rollup.field ?? ""}`;
  const child = (definition?.entities ?? []).find((item) => item.key === rollup.entity);
  const numeric = (child?.fields ?? []).filter(isNumeric).map((field) => ({ value: field.key, label: field.label }));
  const patch = (next) => onPatch({ rollup: { ...rollup, ...next } });

  if (!sources.length) {
    return (
      <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
        Un resumen necesita otra entidad con un campo de relación hacia «{entity?.label}». Crea primero esa relación (por ejemplo, Tareas con un campo Proyecto).
      </p>
    );
  }
  return (
    <div className="space-y-4 rounded-xl border border-[hsl(var(--border))] p-3">
      <SelectField
        label="Registros a resumir"
        placeholder="Selecciona la entidad relacionada"
        options={sources.map(({ child: item, relation }) => ({ value: `${item.key}.${relation.key}`, label: `${item.pluralLabel ?? item.label} (por ${relation.label})` }))}
        value={sources.some(({ child: item, relation }) => `${item.key}.${relation.key}` === current) ? current : ""}
        disabled={readOnly}
        onValueChange={(value) => { const [entityKey, field] = value.split("."); patch({ entity: entityKey, field, source: undefined, aggregate: rollup.aggregate ?? "sum" }); }}
      />
      <SelectField
        label="Cálculo"
        options={ROLLUP_AGGREGATES}
        value={rollup.aggregate ?? "sum"}
        disabled={readOnly}
        onValueChange={(aggregate) => patch({ aggregate, source: aggregate === "count" ? undefined : rollup.source })}
      />
      {(rollup.aggregate ?? "sum") !== "count" && (
        <SelectField
          label="Campo numérico a calcular"
          placeholder={child ? "Selecciona un campo" : "Elige primero los registros"}
          options={numeric}
          value={rollup.source ?? ""}
          disabled={readOnly || !child}
          onValueChange={(source) => patch({ source })}
        />
      )}
      <SelectField
        label="Presentación"
        options={[{ value: "number", label: "Número" }, { value: "currency", label: "Moneda" }]}
        value={draft.displayFormat ?? "number"}
        disabled={readOnly}
        onValueChange={(displayFormat) => onPatch({ displayFormat })}
      />
      <p className="text-xs text-[hsl(var(--muted-foreground))]">
        Solo cuenta registros activos de la misma empresa. Quien no pueda ver esos registros tampoco verá este resumen.
      </p>
    </div>
  );
}
