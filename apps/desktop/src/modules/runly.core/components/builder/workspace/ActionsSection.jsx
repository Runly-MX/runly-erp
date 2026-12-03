// Builder workspace — Lógica > Acciones: contextual access to each entity's
// actions. Same editor (EntityActionsPanel) and same data (entity.actions) as in
// Modelos de datos; nothing is duplicated.
import { EmptyState } from "@runly/ui";
import { Database, Zap } from "lucide-react";
import { EntityActionsPanel } from "../EntityActionsPanel";

export function ActionsSection({ definition, onChange, readOnly, onGo }) {
  const entities = definition.entities ?? [];
  if (!entities.length) {
    return <EmptyState icon={Database} title="Primero crea un modelo de datos" description="Las acciones son botones de cada entidad (Aprobar, Asignar responsable...)." action={{ label: "Ir a Modelos de datos", onClick: () => onGo("data") }} />;
  }
  const patchEntity = (key, patch) => onChange((current) => ({ ...current, entities: current.entities.map((entity) => (entity.key === key ? { ...entity, ...patch } : entity)) }));
  return (
    <div className="space-y-4">
      {entities.map((entity) => (
        <section key={entity.key} aria-label={`Acciones de ${entity.label}`} className="rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4">
          <div className="mb-3 flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="font-medium text-[hsl(var(--foreground))]">{entity.label}</span>
          </div>
          <EntityActionsPanel entity={entity} definition={definition} readOnly={readOnly} onChange={(patch) => patchEntity(entity.key, patch)} />
        </section>
      ))}
    </div>
  );
}
