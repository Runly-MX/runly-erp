// Module Builder — Automatizaciones tab (specs
// docs/superpowers/specs/2026-10-04-builder-automations-design.md §4.5 and
// 2026-10-24-automation-studio-v2-design.md).
// Each card becomes a definition.automations item compiled by
// @runly/module-compiler: when a record of this module is saved (or a system
// event happens), call up to MAX_STEPS services of system modules in order.
import { useMemo, useState } from "react";
import { Badge, Button, ConfirmDialog, EmptyState } from "@runly/ui";
import { Globe, History, Plus, Workflow, Zap } from "lucide-react";
import { MAX_AUTOMATIONS, SERVICE_CONTRACTS, automationEvents, stepsOf } from "@runly/module-compiler/browser";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../../../../auth/AuthProvider";
import { runly } from "../../../../lib/runly";
import { AutomationCard } from "./AutomationCard";
import { describeTrigger } from "../../lib/flowModel";
import { AutomationConnectionsDialog } from "./AutomationConnectionsDialog";
import { AutomationRunsPanel } from "./AutomationRunsPanel";
import { CapabilityRegistryContext, serviceLabel } from "./AutomationSteps";

const keyOf = (item) => item.key ?? item.name;

function uniqueKey(taken) {
  let index = taken.size + 1;
  while (taken.has(`automatizacion_${index}`)) index += 1;
  return `automatizacion_${index}`;
}

// Optional keys are removed instead of stored as undefined; `steps` replaces a v1 `action`.
function cleaned(automation) {
  const copy = { ...automation };
  if (copy.steps) delete copy.action;
  if (copy.onError === undefined) delete copy.onError;
  if (copy.trigger?.when === undefined) copy.trigger = Object.fromEntries(Object.entries(copy.trigger ?? {}).filter(([key]) => key !== "when"));
  return copy;
}

export function AutomationsTab({ definition, onChange, readOnly, published = false, selectedKey = null, onSelect }) {
  const automations = definition.automations ?? [];
  const entities = definition.entities ?? [];
  const events = useMemo(() => automationEvents(), []);
  // What the company's modules really offer (installed, authorized, permitted); the designer disables the rest and the server re-checks every call.
  const { session } = useAuth();
  const registryQuery = useQuery({ queryKey: ["capability-registry", definition.key, session?.access_token ? "t" : "x"], enabled: Boolean(session?.access_token), staleTime: 60_000, queryFn: () => runly.builder.capabilityRegistry(session.access_token, definition.key) });
  const registry = useMemo(() => new Map((registryQuery.data?.data ?? []).map((entry) => [entry.key, entry])), [registryQuery.data]);
  const [removeIndex, setRemoveIndex] = useState(null);
  const [hostsOpen, setHostsOpen] = useState(false);
  const [pane, setPane] = useState("design");
  const used = [...new Set(automations.flatMap((automation) => stepsOf(automation).map((step) => step.service)).filter(Boolean))];
  // The deep link names one automation; without it the first one is shown (the URL is not rewritten).
  const current = automations.find((automation) => automation.key === selectedKey) ?? automations[0] ?? null;
  const currentIndex = current ? automations.indexOf(current) : -1;

  const setAutomations = (update) => onChange((draft) => {
    const next = update(draft.automations ?? []);
    const copy = { ...draft };
    if (next.length) copy.automations = next; else delete copy.automations;
    return copy;
  });
  const patchAutomation = (position, patch) => setAutomations((list) => list.map((automation, i) => (
    i === position ? cleaned({ ...automation, ...patch }) : automation
  )));
  // Starts as "when a record is created"; the trigger block of the canvas changes it (record, button, event, schedule, webhook, date).
  const create = () => {
    const key = uniqueKey(new Set(automations.map((automation) => automation.key)));
    setAutomations((list) => [...list, { key, label: "Nueva automatización", enabled: true, trigger: { type: "record", entity: keyOf(entities[0] ?? {}), on: "create" }, steps: [{ service: "", args: {} }] }]);
    onSelect?.(key); setPane("design");
  };

  const list = (
    <nav aria-label="Automatizaciones" className="space-y-2">
      {!readOnly && (
        <Button type="button" size="sm" className="w-full" onClick={create} disabled={automations.length >= MAX_AUTOMATIONS || !entities.length}>
          <Plus className="h-4 w-4" />Nueva automatización
        </Button>
      )}
      <ul className="space-y-0.5">
        {automations.map((automation) => {
          const active = current?.key === automation.key;
          const trigger = describeTrigger(automation.trigger ?? {}, { entities, events });
          return (
            <li key={automation.key}>
              <button type="button" aria-current={active ? "true" : undefined} onClick={() => { onSelect?.(automation.key); setPane("design"); }}
                className={`flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm hover:bg-[hsl(var(--muted))] [@media(pointer:coarse)]:min-h-11 ${active ? "bg-(--builder-accent-soft) text-(--builder-accent-text)" : ""}`}>
                <Zap className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1"><span className="block truncate font-medium">{automation.label || "Automatización"}</span><span className="block truncate text-xs text-[hsl(var(--muted-foreground))]">{trigger.title}</span></span>
                {automation.enabled === false && <Badge variant="outline">Pausada</Badge>}
              </button>
            </li>
          );
        })}
      </ul>
      <Button type="button" size="sm" variant="outline" className="w-full" onClick={() => setHostsOpen(true)}><Globe className="h-4 w-4" />Conexiones externas</Button>
      {used.length > 0 && (
        <div className="rounded-md border border-[hsl(var(--border))] p-2 text-xs">
          <p className="font-medium">Este módulo usará</p>
          <ul className="mt-1 list-disc pl-4 text-[hsl(var(--muted-foreground))]">
            {used.map((key) => <li key={key}>{serviceLabel(key, SERVICE_CONTRACTS[key]?.label ?? key)}</li>)}
          </ul>
          <p className="mt-1 text-[hsl(var(--muted-foreground))]">Al publicar quedan autorizados si puedes administrar módulos; si no, un administrador debe autorizarlos en Módulos.</p>
        </div>
      )}
    </nav>
  );

  return (
    <CapabilityRegistryContext.Provider value={registry}>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row" data-testid="automations-designer">
        <aside className="shrink-0 overflow-y-auto border-b border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3 md:w-72 md:border-b-0 md:border-r max-md:max-h-56">{list}</aside>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {!current ? (
            <div className="p-6"><EmptyState icon={Workflow} title="Sin automatizaciones" description="Crea una para que este módulo agende, notifique o registre información en otros módulos al guardar un registro, usar un botón o cuando pase algo en la empresa."
              action={!readOnly && entities.length ? { label: "Nueva automatización", onClick: create } : undefined} /></div>
          ) : (
            <>
              <div className="flex gap-1 border-b border-[hsl(var(--border))] px-3 py-2" role="group" aria-label="Panel de la automatización">
                <Button type="button" size="sm" variant={pane === "design" ? "default" : "outline"} aria-pressed={pane === "design"} onClick={() => setPane("design")}><Workflow className="h-4 w-4" />Diseño</Button>
                <Button type="button" size="sm" variant={pane === "runs" ? "default" : "outline"} aria-pressed={pane === "runs"} onClick={() => setPane("runs")}><History className="h-4 w-4" />Ejecuciones</Button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-3 pb-24">
                {pane === "design" ? (
                  <AutomationCard key={current.key} moduleKey={definition.key} automation={current} entities={entities} events={events} readOnly={readOnly} fill
                    onPatch={(patch) => patchAutomation(currentIndex, patch)} onRemove={() => setRemoveIndex(currentIndex)} />
                ) : (
                  <AutomationRunsPanel moduleKey={definition.key} published={published} automations={automations} />
                )}
              </div>
            </>
          )}
        </div>
        <AutomationConnectionsDialog open={hostsOpen} onOpenChange={setHostsOpen} />
        <ConfirmDialog
          open={removeIndex !== null}
          onOpenChange={(open) => !open && setRemoveIndex(null)}
          title="Quitar automatización"
          description="Al publicar dejará de ejecutarse. Lo que ya creó en otros módulos se conserva."
          confirmLabel="Quitar"
          onConfirm={() => { const gone = automations[removeIndex]; setAutomations((items) => items.filter((_, i) => i !== removeIndex)); if (gone?.key === selectedKey) onSelect?.(null); setRemoveIndex(null); }}
        />
      </div>
    </CapabilityRegistryContext.Provider>
  );
}
