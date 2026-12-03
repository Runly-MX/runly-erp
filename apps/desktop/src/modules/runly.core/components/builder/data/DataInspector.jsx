// Inspector of the Data Designer. Nothing here edits on its own: the entity body is the existing
// EntityCard (labels, fields, rules, actions, archived fields with their FieldSheet, formula and
// rollup designers), and the relation lists only navigate. Nothing is duplicated with the canvas.
import { Badge, Button } from "@runly/ui";
import { ArrowRight, Database, Fingerprint, Link2, Pencil, Sigma } from "lucide-react";
import { FIELD_TYPE_LABELS } from "../../../lib/builderHelpers";
import { diagramEdges, fieldFacts } from "../../../lib/dataDiagram";
import { EntityCard } from "../EntityCard";

const labelOf = (definition, key) => definition.entities?.find((e) => e.key === key)?.label || key;

function Group({ title, children }) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">{title}</h3>
      {children}
    </section>
  );
}

function Overview({ definition, onSelect }) {
  const entities = definition.entities ?? [];
  const edges = diagramEdges(definition);
  const computed = entities.reduce((n, e) => n + (e.fields ?? []).filter((f) => f.type === "formula" || f.type === "rollup").length, 0);
  return (
    <div className="space-y-5">
      <Group title="Modelo">
        <dl className="grid grid-cols-3 gap-2 text-center">
          {[["Entidades", entities.length], ["Relaciones", edges.length], ["Calculados", computed]].map(([name, value]) => (
            <div key={name} className="rounded-lg border border-[hsl(var(--border))] px-2 py-2">
              <dd className="text-lg font-semibold tabular-nums">{value}</dd>
              <dt className="text-[11px] text-[hsl(var(--muted-foreground))]">{name}</dt>
            </div>
          ))}
        </dl>
      </Group>
      <Group title="Entidades">
        {entities.length ? (
          <ul className="space-y-1">
            {entities.map((entity) => (
              <li key={entity.key}>
                <button type="button" onClick={() => onSelect(entity.key, null)} className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-[hsl(var(--muted))] [@media(pointer:coarse)]:min-h-11">
                  <Database className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" />
                  <span className="min-w-0 flex-1 truncate">{entity.label || entity.key}</span>
                  <span className="text-xs text-[hsl(var(--muted-foreground))]">{entity.fields?.length ?? 0}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-[hsl(var(--muted-foreground))]">Crea una entidad con el botón «Entidad» del lienzo.</p>}
      </Group>
      <p className="text-xs text-[hsl(var(--muted-foreground))]">Selecciona una entidad o un campo del diagrama para editarlo aquí. Arrastra los encabezados para ordenar; las flechas mueven la entidad seleccionada.</p>
    </div>
  );
}

function FieldSummary({ definition, entity, field, readOnly, onEdit }) {
  const facts = fieldFacts(entity, field);
  const unique = (entity.uniques ?? []).filter((u) => u.fields?.includes(field.key));
  return (
    <section className="space-y-2 rounded-lg border border-(--builder-accent) p-3" aria-label={`Campo ${field.label}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{field.label}</p>
          <p className="truncate font-mono text-xs text-[hsl(var(--muted-foreground))]">{field.key}</p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={onEdit}><Pencil className="h-3.5 w-3.5" />{readOnly ? "Ver" : "Editar"}</Button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Badge variant="outline">{FIELD_TYPE_LABELS[field.type] ?? field.type}</Badge>
        {facts.required && <Badge variant="secondary">Requerido</Badge>}
        {facts.computed && <Badge variant="secondary"><Sigma className="mr-1 h-3 w-3" />Calculado, solo lectura</Badge>}
        {unique.length > 0 && <Badge variant="secondary"><Fingerprint className="mr-1 h-3 w-3" />Único</Badge>}
      </div>
      {field.type === "relation" && (
        <p className="text-xs text-[hsl(var(--muted-foreground))]">
          {field.targetExternal ? `Apunta a un registro de otro módulo (${field.targetExternal}).` : `Muchos registros de ${entity.label} apuntan a uno de ${labelOf(definition, field.targetEntity)}.`}
        </p>
      )}
      {field.type === "formula" && field.expression && <p className="break-words rounded-md bg-[hsl(var(--muted))] px-2 py-1 font-mono text-xs">{field.expression}</p>}
      {field.type === "rollup" && field.rollup && (
        <p className="text-xs text-[hsl(var(--muted-foreground))]">{field.rollup.aggregate} de {labelOf(definition, field.rollup.entity)}{field.rollup.source ? ` · ${field.rollup.source}` : ""}</p>
      )}
    </section>
  );
}

function Relations({ definition, entity, onSelect }) {
  const edges = diagramEdges(definition);
  const outgoing = edges.filter((e) => e.from === entity.key);
  const incoming = edges.filter((e) => e.to === entity.key && e.from !== entity.key);
  if (!outgoing.length && !incoming.length) {
    return <Group title="Relaciones"><p className="text-sm text-[hsl(var(--muted-foreground))]">Sin relaciones. Crea un campo de tipo Relación o usa «Relación» en el lienzo.</p></Group>;
  }
  const row = (edge, key, text, target, field) => (
    <li key={key}>
      <button type="button" onClick={() => onSelect(target, field)} className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-[hsl(var(--muted))] [@media(pointer:coarse)]:min-h-11">
        <Link2 className="h-4 w-4 shrink-0 text-(--builder-accent-text)" />
        <span className="min-w-0 flex-1 truncate">{text}</span>
        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--muted-foreground))]" />
      </button>
    </li>
  );
  return (
    <Group title="Relaciones">
      <ul className="space-y-0.5">
        {outgoing.map((e) => row(e, e.id, `${e.label} → ${labelOf(definition, e.to)} (muchos a uno)`, e.to, null))}
        {incoming.map((e) => row(e, `in-${e.id}`, `${labelOf(definition, e.from)} · ${e.label} → aquí`, e.from, e.field))}
      </ul>
    </Group>
  );
}

export function DataInspector({ definition, onChange, publishedDefinition, readOnly, selection, onSelect, command, onCommandHandled, onDeleteEntity }) {
  const entity = (definition.entities ?? []).find((e) => e.key === selection.entity);
  if (!entity) return <Overview definition={definition} onSelect={onSelect} />;
  const field = selection.field ? (entity.fields ?? []).find((f) => f.key === selection.field) : null;
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={() => onSelect(null, null)}>Todas las entidades</Button>
      </div>
      {field && <FieldSummary definition={definition} entity={entity} field={field} readOnly={readOnly} onEdit={() => onSelect(entity.key, field.key, { command: "edit" })} />}
      <EntityCard
        key={entity.key}
        bare
        entity={entity}
        definition={definition}
        onChange={onChange}
        publishedDefinition={publishedDefinition}
        readOnly={readOnly}
        onDelete={() => onDeleteEntity(entity)}
        command={command}
        onCommandHandled={onCommandHandled}
        afterFields={<Relations definition={definition} entity={entity} onSelect={onSelect} />}
      />
      {!readOnly && <Button type="button" size="sm" variant="outline" className="text-red-600" onClick={() => onDeleteEntity(entity)}>Eliminar entidad</Button>}
    </div>
  );
}
