// Module Builder — "Acciones" of one entity: the list of declared actions and the designer dialog.
import { useState } from "react";
import { Button, ConfirmDialog } from "@runly/ui";
import { Pencil, Plus, Trash2, Zap } from "lucide-react";
import { MAX_ACTIONS, actionKind } from "@runly/module-compiler/browser";
import { PLACEMENT_LABELS, describeAction } from "../../lib/actionHelpers";
import { ActionDesigner } from "./ActionDesigner";

export function EntityActionsPanel({ entity, definition, readOnly, onChange }) {
  const actions = entity.actions ?? [];
  const [dialog, setDialog] = useState({ open: false, index: -1 });
  const [confirm, setConfirm] = useState(null);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2"><Zap className="h-4 w-4 text-[hsl(var(--muted-foreground))]" /><h3 className="text-sm font-semibold">Acciones</h3><span className="text-xs text-[hsl(var(--muted-foreground))]">{actions.length}</span></div>
        {!readOnly && actions.length < MAX_ACTIONS && <Button size="sm" variant="outline" onClick={() => setDialog({ open: true, index: -1 })}><Plus className="h-3.5 w-3.5" />Nueva acción</Button>}
      </div>
      {actions.length ? actions.map((action, index) => (
        <div key={action.key} className="flex items-center gap-3 rounded-xl border border-[hsl(var(--border))] px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{action.label} <span className="font-normal text-[hsl(var(--muted-foreground))]">· {actionKind(action) === "presentation" ? "navegación" : "negocio"}</span></p>
            <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">{(action.placements ?? []).map((p) => PLACEMENT_LABELS[p]).join(" · ")} — {describeAction(action, definition, entity.key).lines.filter((line) => !line.startsWith("En selección")).join(" ")}</p>
          </div>
          <Button size="icon" variant="ghost" aria-label={`${readOnly ? "Ver" : "Editar"} ${action.label}`} onClick={() => setDialog({ open: true, index })}><Pencil className="h-3.5 w-3.5" /></Button>
          {!readOnly && <Button size="icon" variant="ghost" className="text-red-600" aria-label={`Eliminar ${action.label}`} onClick={() => setConfirm(index)}><Trash2 className="h-3.5 w-3.5" /></Button>}
        </div>
      )) : <p className="text-xs text-[hsl(var(--muted-foreground))]">Ninguna. Crea botones como Aprobar, Rechazar con motivo o Asignar responsable, en cada fila, en el registro o sobre una selección.</p>}
      <ActionDesigner open={dialog.open} onOpenChange={(open) => setDialog((s) => ({ ...s, open }))} definition={definition} entity={entity} action={actions[dialog.index]} index={dialog.index} readOnly={readOnly}
        onSave={(saved) => onChange({ actions: dialog.index >= 0 ? actions.map((a, i) => (i === dialog.index ? saved : a)) : [...actions, saved] })} />
      <ConfirmDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)} title="Eliminar acción" description={`Se quitará el botón «${actions[confirm]?.label ?? ""}». Los registros no cambian.`} confirmLabel="Eliminar"
        onConfirm={() => { onChange({ actions: actions.filter((_, i) => i !== confirm) }); setConfirm(null); }} />
    </div>
  );
}
