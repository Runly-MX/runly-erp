// Builder workspace — Lógica > Acciones: master-detail over every entity's actions. The list is the same data
// (entity.actions) the Data Designer edits through EntityActionsPanel, so changing an action from either place
// updates the same draft. The editor is the existing ActionDesigner, docked instead of in a dialog.
import { useState } from "react";
import { Badge, Button, ConfirmDialog, EmptyState } from "@runly/ui";
import { ArrowRight, Database, KeyRound, Plus, Trash2, Workflow, Zap } from "lucide-react";
import { MAX_ACTIONS, actionKind } from "@runly/module-compiler/browser";
import { PLACEMENT_LABELS, describeAction } from "../../../lib/actionHelpers";
import { keyFromName } from "../../../lib/automationStarters";
import { ActionDesigner } from "../ActionDesigner";

const NEW = "+nueva";
const idOf = (entityKey, actionKey) => `${entityKey}.${actionKey}`;

function parseSelection(item, entities) {
  if (!item) return null;
  const dot = item.indexOf(".");
  const entityKey = dot < 0 ? item : item.slice(0, dot);
  const entity = entities.find((candidate) => candidate.key === entityKey);
  if (!entity) return null;
  const actionKey = dot < 0 ? null : item.slice(dot + 1);
  if (actionKey === NEW) return { entity, action: null, index: -1 };
  const index = (entity.actions ?? []).findIndex((action) => action.key === actionKey);
  return index < 0 ? null : { entity, action: entity.actions[index], index };
}

export function ActionsSection({ definition, onChange, readOnly, onGo, selectedKey = null, onSelect }) {
  const entities = definition.entities ?? [];
  const [confirm, setConfirm] = useState(null);
  const [resetStamp, setResetStamp] = useState(0);
  if (!entities.length) {
    return <div className="p-6"><EmptyState icon={Database} title="Primero crea un modelo de datos" description="Las acciones son botones de cada entidad (Aprobar, Asignar responsable...)." action={{ label: "Ir a Modelos de datos", onClick: () => onGo("data") }} /></div>;
  }
  const selection = parseSelection(selectedKey, entities);
  const patchEntity = (key, patch) => onChange((current) => ({ ...current, entities: current.entities.map((entity) => (entity.key === key ? { ...entity, ...patch } : entity)) }));
  // An action starts an automation through a step { op: "automation", key }; the automation's trigger points back at the button.
  const automationsOf = (action) => { const keys = new Set((action.steps ?? []).filter((step) => step.op === "automation").map((step) => step.key)); return (definition.automations ?? []).filter((automation) => keys.has(automation.key)); };

  const createAutomation = (entity, action) => {
    const taken = new Set((definition.automations ?? []).map((automation) => automation.key));
    const key = keyFromName(`${action.label} automatica`, taken);
    onChange((current) => ({
      ...current,
      automations: [...(current.automations ?? []), { key, label: `${action.label}: automatización`, enabled: true, trigger: { type: "action", entity: entity.key, action: action.key }, steps: [{ service: "", args: {} }] }],
      entities: current.entities.map((item) => (item.key !== entity.key ? item : { ...item, actions: (item.actions ?? []).map((candidate) => (candidate.key === action.key ? { ...candidate, steps: [...(candidate.steps ?? []), { op: "automation", key }] } : candidate)) })),
    }));
    onGo("automations", key);
  };

  const list = (
    <nav aria-label="Acciones" className="space-y-3">
      {entities.map((entity) => {
        const actions = entity.actions ?? [];
        return (
          <section key={entity.key} aria-label={`Acciones de ${entity.label}`} className="space-y-0.5">
            <div className="flex items-center gap-1 px-1">
              <p className="flex-1 truncate text-xs font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">{entity.label}</p>
              {!readOnly && actions.length < MAX_ACTIONS && (
                <Button type="button" size="icon" variant="ghost" className="h-7 w-7 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" aria-label={`Nueva acción de ${entity.label}`} onClick={() => onSelect(idOf(entity.key, NEW))}><Plus className="h-4 w-4" /></Button>
              )}
            </div>
            {actions.length === 0 && <p className="px-2 py-1 text-xs text-[hsl(var(--muted-foreground))]">Sin acciones.</p>}
            {actions.map((action) => {
              const active = selection?.entity.key === entity.key && selection.action?.key === action.key;
              return (
                <button key={action.key} type="button" aria-current={active ? "true" : undefined} onClick={() => onSelect(idOf(entity.key, action.key))}
                  className={`flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm hover:bg-[hsl(var(--muted))] [@media(pointer:coarse)]:min-h-11 ${active ? "bg-(--builder-accent-soft) text-(--builder-accent-text)" : ""}`}>
                  <Zap className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium">{action.label}</span><span className="block truncate text-xs text-[hsl(var(--muted-foreground))]">{actionKind(action) === "presentation" ? "Navegación" : "Negocio"} · {(action.placements ?? []).map((place) => PLACEMENT_LABELS[place]).join(", ") || "Sin ubicación"}</span></span>
                </button>
              );
            })}
          </section>
        );
      })}
    </nav>
  );

  let detail;
  if (!selection) {
    detail = <div className="p-6"><EmptyState icon={Zap} title="Elige o crea una acción" description="Las acciones son botones en cada fila, en el registro o sobre una selección: Aprobar, Rechazar con motivo, Asignar responsable..." /></div>;
  } else {
    const { entity, action, index } = selection;
    const linked = action ? automationsOf(action) : [];
    const summary = action ? describeAction(action, definition, entity.key) : null;
    const aside = action && (
      <>
        <section className="space-y-2 rounded-xl border border-[hsl(var(--border))] p-3 text-sm" aria-label="Automatizaciones asociadas">
          <h4 className="flex items-center gap-1.5 text-sm font-semibold"><Workflow className="h-4 w-4" aria-hidden="true" />Automatizaciones asociadas</h4>
          {linked.length === 0 && <p className="text-xs text-[hsl(var(--muted-foreground))]">Ninguna automatización se dispara con este botón.</p>}
          {linked.map((automation) => (
            <button key={automation.key} type="button" onClick={() => onGo("automations", automation.key)} className="flex w-full cursor-pointer items-center gap-2 rounded-md border border-[hsl(var(--border))] px-2 py-1.5 text-left text-xs hover:bg-[hsl(var(--muted))] [@media(pointer:coarse)]:min-h-11">
              <span className="min-w-0 flex-1 truncate font-medium">{automation.label}</span>{automation.enabled === false && <Badge variant="outline">Pausada</Badge>}<ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ))}
          {!readOnly && actionKind(action) === "business" && <Button type="button" size="sm" variant="outline" onClick={() => createAutomation(entity, action)}><Plus className="h-3.5 w-3.5" />Crear automatización asociada</Button>}
        </section>
        <section className="space-y-1.5 rounded-xl border border-[hsl(var(--border))] p-3 text-xs" aria-label="Permisos requeridos">
          <h4 className="flex items-center gap-1.5 text-sm font-semibold"><KeyRound className="h-4 w-4" aria-hidden="true" />Permisos requeridos</h4>
          {summary.permissions.length ? <ul className="space-y-0.5 font-mono">{summary.permissions.map((key) => <li key={key} className="truncate">{key}</li>)}</ul> : <p className="text-[hsl(var(--muted-foreground))]">Solo el permiso de lectura de {entity.label}.</p>}
          <Button type="button" size="sm" variant="ghost" onClick={() => onGo("permissions")}>Ver todos los permisos<ArrowRight className="h-3.5 w-3.5" /></Button>
        </section>
      </>
    );
    detail = (
      <div className="flex min-h-0 flex-1 flex-col">
        {action && !readOnly && (
          <div className="flex justify-end px-4 pt-3"><Button type="button" size="sm" variant="ghost" className="text-red-600" onClick={() => setConfirm({ entity, index })}><Trash2 className="h-4 w-4" />Eliminar acción</Button></div>
        )}
        <ActionDesigner key={`${entity.key}.${action?.key ?? NEW}.${resetStamp}`} inline open definition={definition} entity={entity} action={action} index={index} readOnly={readOnly} aside={aside}
          onOpenChange={(open) => { if (!open) setResetStamp((stamp) => stamp + 1); }}
          onSave={(saved) => {
            const actions = entity.actions ?? [];
            patchEntity(entity.key, { actions: index >= 0 ? actions.map((current, i) => (i === index ? saved : current)) : [...actions, saved] });
            if (index < 0) onSelect(idOf(entity.key, saved.key));
          }} />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row" data-testid="actions-designer">
      <aside className="shrink-0 overflow-y-auto border-b border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3 md:w-72 md:border-b-0 md:border-r max-md:max-h-56">{list}</aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{detail}</div>
      <ConfirmDialog open={Boolean(confirm)} onOpenChange={(open) => !open && setConfirm(null)} title="Eliminar acción" description={`Se quitará el botón «${confirm?.entity.actions?.[confirm.index]?.label ?? ""}». Los registros no cambian.`} confirmLabel="Eliminar"
        onConfirm={() => { patchEntity(confirm.entity.key, { actions: confirm.entity.actions.filter((_, i) => i !== confirm.index) }); onSelect(null); setConfirm(null); }} />
    </div>
  );
}
