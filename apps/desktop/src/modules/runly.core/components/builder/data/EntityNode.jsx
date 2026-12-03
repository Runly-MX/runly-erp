// One entity of the Data Designer: header (drag / select), up to eight field rows with the
// facts RME3 knows (computed, relation, unique, required) and a footer for the rest.
// Everything is a real button, so the diagram is fully keyboard operable.
import { Badge, cn } from "@runly/ui";
import { Fingerprint, GripVertical, Link2, Plus, Sigma } from "lucide-react";
import { FIELD_TYPE_LABELS } from "../../../lib/builderHelpers";
import { FIELD_TYPE_ICONS, DEFAULT_FIELD_ICON } from "../../../lib/builderFieldIcons";
import { FOOT_H, HEAD_H, MAX_ROWS, ROW_H, fieldFacts } from "../../../lib/dataDiagram";

function Row({ entity, field, selected, onSelect, onEdit }) {
  const Icon = FIELD_TYPE_ICONS[field.type] ?? DEFAULT_FIELD_ICON;
  const facts = fieldFacts(entity, field);
  return (
    <button
      type="button"
      data-no-pan
      style={{ height: ROW_H }}
      aria-pressed={selected}
      aria-label={`${field.label}, ${FIELD_TYPE_LABELS[field.type] ?? field.type}${facts.computed ? ", calculado" : ""}${facts.unique ? ", único" : ""}${facts.required ? ", requerido" : ""}`}
      onClick={onSelect}
      onDoubleClick={onEdit}
      className={cn("flex w-full cursor-pointer items-center gap-2 px-3 text-left text-xs hover:bg-[hsl(var(--muted))]", selected && "bg-(--builder-accent-soft) text-(--builder-accent-text)")}
    >
      <Icon className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate font-medium">{field.label}</span>
      {facts.required && <span className="text-[hsl(var(--muted-foreground))]" aria-hidden="true">*</span>}
      {facts.unique && <Fingerprint className="h-3 w-3 shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden="true" />}
      {facts.computed && <Sigma className="h-3 w-3 shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden="true" />}
      {facts.relation && <Link2 className="h-3 w-3 shrink-0 text-(--builder-accent-text)" aria-hidden="true" />}
      <span className="w-[4.25rem] shrink-0 truncate text-right text-[10px] text-[hsl(var(--muted-foreground))]">{FIELD_TYPE_LABELS[field.type] ?? field.type}</span>
    </button>
  );
}

export function EntityNode({ node, selected, selectedField, readOnly, onSelect, onSelectField, onEditField, onAddField, headerProps }) {
  const { entity } = node;
  const fields = entity.fields ?? [];
  const shown = node.expanded ? fields : fields.slice(0, MAX_ROWS);
  const checks = entity.checks?.length ?? 0;
  return (
    <div
      data-no-pan
      data-testid={`entity-node-${entity.key}`}
      className={cn("absolute overflow-hidden rounded-lg border bg-[hsl(var(--card))]", selected ? "border-2 border-(--builder-accent)" : "border-[hsl(var(--border))]")}
      style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
    >
      <div className="flex items-center gap-1 border-b border-[hsl(var(--border))] pr-1" style={{ height: HEAD_H }}>
        <button
          type="button"
          {...headerProps}
          aria-pressed={selected}
          aria-label={`${entity.label || entity.key}: seleccionar. Flechas para mover, Mayús para mover más.`}
          className="flex min-w-0 flex-1 cursor-grab touch-none items-center gap-2 self-stretch px-2 text-left active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden="true" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold leading-tight">{entity.label || "Sin nombre"}</span>
            <span className="block truncate font-mono text-[10px] leading-tight text-[hsl(var(--muted-foreground))]">{entity.key}</span>
          </span>
        </button>
        {checks > 0 && <Badge variant="outline" className="shrink-0 px-1.5 py-0 text-[10px]">{checks} {checks === 1 ? "regla" : "reglas"}</Badge>}
        {!readOnly && (
          <button
            type="button"
            aria-label={`Crear campo en ${entity.label}`}
            onClick={onAddField}
            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))] [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10"
          >
            <Plus className="h-4 w-4" />
          </button>
        )}
      </div>
      {shown.length ? shown.map((field) => (
        <Row key={field.key} entity={entity} field={field} selected={selected && selectedField === field.key} onSelect={() => onSelectField(field.key)} onEdit={() => onEditField(field.key)} />
      )) : <p className="px-3 text-xs text-[hsl(var(--muted-foreground))]" style={{ height: ROW_H, lineHeight: `${ROW_H}px` }}>Sin campos</p>}
      {!node.expanded && fields.length > MAX_ROWS && (
        <button type="button" onClick={onSelect} className="block w-full cursor-pointer px-3 text-left text-xs text-(--builder-accent-text) hover:bg-[hsl(var(--muted))]" style={{ height: FOOT_H }}>
          +{fields.length - MAX_ROWS} más
        </button>
      )}
    </div>
  );
}
