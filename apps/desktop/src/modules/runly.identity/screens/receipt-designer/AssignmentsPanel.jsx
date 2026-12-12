import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button, SelectField } from "@runly/ui";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { runly } from "../../../../lib/runly";
import { DOC_LABELS, SCOPE_LABELS } from "./designerShared.js";

const NONE = "__standard__";
const LATEST = "__latest__";

// Which published design each document type prints with: register > outlet > company > Runly standard format.
// A pinned version is the rollback path; "latest" follows every new publication. Printer routing is separate (F04-B).
export default function AssignmentsPanel({ data, canAssign, token, onChanged }) {
  const [adding, setAdding] = useState(null);
  const published = data.templates.filter((t) => t.status === "PUBLISHED");
  const assign = useMutation({
    mutationFn: (input) => runly.posCommercial.assignReceiptTemplate(input, token),
    onSuccess: () => { toast.success("Asignación guardada. Las cajas la reciben en su próxima sincronización."); setAdding(null); onChanged(); },
    onError: (e) => toast.error(e?.message ?? "No se pudo guardar la asignación"),
  });
  const scopeName = (a) => (a.scope === "COMPANY" ? "Toda la empresa" : a.scope === "OUTLET" ? data.scopes.outlets.find((o) => o.id === a.scopeId)?.name : data.scopes.terminals.find((t) => t.id === a.scopeId)?.name) ?? a.scopeId;
  const save = (doc, scope, scopeId, current, templateId, pinned) => assign.mutate({ documentType: doc, scope, scopeId, templateId: templateId === NONE ? null : templateId, pinnedVersion: pinned && pinned !== LATEST ? Number(pinned) : null, revision: current?.revision ?? 0 });

  // A render helper, not a component: calling it keeps the selects mounted across parent renders.
  function row(doc, a, scope, scopeId) {
    const options = [...(scope === "COMPANY" ? [{ value: NONE, label: "Formato estándar de Runly" }] : []), ...published.filter((t) => t.documentType === doc).map((t) => ({ value: t.id, label: t.name }))];
    const tpl = data.templates.find((t) => t.id === a?.templateId);
    const versions = [{ value: LATEST, label: "Última publicada" }, ...(tpl?.versions ?? []).map((v) => ({ value: String(v.version), label: `V${v.version}${v.state === "SUPERSEDED" ? " (anterior)" : ""}` }))];
    return (
      <div key={`${scope}:${scopeId}`} className="grid items-end gap-2 sm:grid-cols-[10rem_minmax(0,1fr)_10rem_auto]">
        <span className="pb-2 text-sm text-[hsl(var(--muted-foreground))]">{scope === "COMPANY" ? "Toda la empresa" : `${SCOPE_LABELS[scope]}: ${scopeName({ scope, scopeId })}`}</span>
        <SelectField aria-label={`Diseño de ${DOC_LABELS[doc]}`} value={a?.templateId ?? NONE} disabled={!canAssign || assign.isPending} options={options} onChange={(v) => save(doc, scope, scopeId, a, v, null)} />
        <SelectField aria-label="Versión" value={a?.pinnedVersion != null ? String(a.pinnedVersion) : LATEST} disabled={!canAssign || !a || assign.isPending} options={versions} onChange={(v) => save(doc, scope, scopeId, a, a.templateId, v)} />
        {scope !== "COMPANY" && canAssign ? <Button type="button" variant="ghost" size="icon" aria-label="Quitar asignación" onClick={() => save(doc, scope, scopeId, a, NONE, null)}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button> : <span />}
      </div>
    );
  }

  return (
    <section aria-labelledby="assign-title" className="space-y-4 rounded-md border border-[hsl(var(--border))] p-4">
      <div>
        <h2 id="assign-title" className="text-base font-semibold">Asignaciones</h2>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">Una caja usa su propia asignación; si no tiene, la de su sucursal; si tampoco, la de la empresa. Cambiar un diseño no cambia la impresora de ninguna caja.</p>
      </div>
      {Object.entries(DOC_LABELS).map(([doc, label]) => {
        const rows = data.assignments.filter((a) => a.documentType === doc);
        const company = rows.find((a) => a.scope === "COMPANY");
        const overrides = rows.filter((a) => a.scope !== "COMPANY");
        const free = (scope) => (scope === "OUTLET" ? data.scopes.outlets : data.scopes.terminals).filter((x) => !overrides.some((a) => a.scope === scope && a.scopeId === x.id));
        return (
          <div key={doc} className="space-y-2 border-t border-[hsl(var(--border))] pt-3 first-of-type:border-0">
            <h3 className="text-sm font-semibold">{label}</h3>
            {row(doc, company, "COMPANY", "")}
            {overrides.map((a) => row(doc, a, a.scope, a.scopeId))}
            {canAssign && published.some((t) => t.documentType === doc) && (adding?.doc === doc ? (
              <div className="grid items-end gap-2 sm:grid-cols-[10rem_minmax(0,1fr)_minmax(0,1fr)_auto]">
                <SelectField aria-label="Alcance" value={adding.scope} options={[{ value: "OUTLET", label: "Sucursal" }, { value: "TERMINAL", label: "Caja" }]} onChange={(scope) => setAdding({ doc, scope, scopeId: null, templateId: null })} />
                <SelectField aria-label="Sucursal o caja" value={adding.scopeId ?? undefined} placeholder="Elegir..." options={free(adding.scope).map((x) => ({ value: x.id, label: x.name }))} onChange={(scopeId) => setAdding((s) => ({ ...s, scopeId }))} />
                <SelectField aria-label="Diseño" value={adding.templateId ?? undefined} placeholder="Diseño..." options={published.filter((t) => t.documentType === doc).map((t) => ({ value: t.id, label: t.name }))} onChange={(templateId) => setAdding((s) => ({ ...s, templateId }))} />
                <div className="flex gap-1">
                  <Button type="button" variant="ghost" onClick={() => setAdding(null)}>Cancelar</Button>
                  <Button type="submit" disabled={!adding.scopeId || !adding.templateId} loading={assign.isPending} onClick={() => save(doc, adding.scope, adding.scopeId, null, adding.templateId, null)}>Asignar</Button>
                </div>
              </div>
            ) : <Button type="button" variant="outline" size="sm" onClick={() => setAdding({ doc, scope: "OUTLET", scopeId: null, templateId: null })}><Plus className="h-4 w-4" aria-hidden="true" />Asignar a una sucursal o caja</Button>)}
          </div>
        );
      })}
    </section>
  );
}
