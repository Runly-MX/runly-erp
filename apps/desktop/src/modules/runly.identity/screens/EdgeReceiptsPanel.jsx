import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Card, ConfirmDialog, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, ErrorState, SelectField, Skeleton, TextField } from "@runly/ui";
import { MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { runly } from "../../../lib/runly";
import { OP_LABELS, when } from "./commerceSyncShared.jsx";

const STATES = {
  APPLIED: ["success", "En orden"], DUPLICATE: ["success", "Ya contada"], RECONCILE: ["warning", "Por revisar"],
  WAITING_DEPENDENCY: ["secondary", "En espera"], RESOLVED: ["secondary", "Resuelta"],
  REJECTED_INTEGRITY: ["destructive", "Rechazada: datos alterados"], REJECTED_AUTH: ["destructive", "Rechazada: sin permiso"],
};
const ACTIONS = { RETRY: "Reintentar", ACCEPT: "Aceptar tras revisión", REJECT: "Rechazar" };

// F03-C conciliation of what Edges delivered: reception (receivedAt) is kept apart from the commercial date (localAt).
// No "force apply": a person retries after fixing the cause, accepts a reviewable reason, or rejects with a note.
export default function EdgeReceiptsPanel({ can, edges }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState({ edgeId: "ALL", state: "RECONCILE" });
  const [action, setAction] = useState(null);
  const [note, setNote] = useState("");
  const receipts = useQuery({ queryKey: ["edge-central", "receipts", activeCompanyId, filter], queryFn: () => runly.edgeCentral.receipts(Object.fromEntries(Object.entries(filter).filter(([, v]) => v !== "ALL")), token), enabled: Boolean(token && activeCompanyId) });
  const resolve = useMutation({
    mutationFn: () => runly.edgeCentral.resolveReceipt(action.item.id, { action: action.kind, note }, token),
    onSuccess: () => { toast.success("Movimiento actualizado"); setAction(null); setNote(""); queryClient.invalidateQueries({ queryKey: ["edge-central"] }); },
    onError: (e) => toast.error(e?.message ?? "No se pudo resolver"),
  });
  const edgeName = (id) => edges.find((e) => e.edgeId === id)?.name ?? "Servidor";
  const rows = receipts.data?.data ?? [];
  return (
    <div className="space-y-3">
      <h2 className="text-sm font-semibold">Movimientos enviados por los servidores locales</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:max-w-2xl">
        <SelectField label="Servidor" value={filter.edgeId} onChange={(v) => setFilter({ ...filter, edgeId: v })} options={[{ value: "ALL", label: "Todos" }, ...edges.filter((e) => e.edgeId).map((e) => ({ value: e.edgeId, label: e.name }))]} />
        <SelectField label="Mostrar" value={filter.state} onChange={(v) => setFilter({ ...filter, state: v })} options={[{ value: "ALL", label: "Todos" }, ...Object.entries(STATES).map(([value, [, label]]) => ({ value, label }))]} />
      </div>
      {receipts.isLoading ? <Skeleton className="h-20 w-full" /> : receipts.isError ? <ErrorState title="No se pudieron cargar los movimientos" onRetry={receipts.refetch} /> : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No hay movimientos con este filtro.</p>
      ) : (
        <Card className="overflow-hidden p-0">
          <ul className="divide-y divide-[hsl(var(--border))]">
            {rows.map((r) => {
              const [variant, label] = STATES[r.state] ?? ["secondary", r.state];
              return (
                <li key={r.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium break-words">{OP_LABELS[r.opType] ?? r.opType}</p>
                    <p className="text-xs text-muted-foreground break-words">{[edgeName(r.edgeId), `hecho ${when(r.localAt)}`, `recibido ${when(r.receivedAt)}`, r.reasonCode].filter(Boolean).join(" · ")}</p>
                  </div>
                  <Badge variant={variant}>{label}</Badge>
                  {can("identity.devices.provision") && ["RECONCILE", "WAITING_DEPENDENCY"].includes(r.state) ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="pointer-coarse:h-11 pointer-coarse:w-11" aria-label="Resolver movimiento"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end">{Object.entries(ACTIONS).map(([kind, text]) => <DropdownMenuItem key={kind} onSelect={() => setAction({ kind, item: r })}>{text}</DropdownMenuItem>)}</DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      <ConfirmDialog open={Boolean(action)} onOpenChange={(o) => { if (!o) { setAction(null); setNote(""); } }} title={action ? ACTIONS[action.kind] : ""} loading={resolve.isPending}
        description={action?.kind === "REJECT" ? "Queda resuelto sin efectos aquí. El servidor local recibe el resultado firmado." : action?.kind === "ACCEPT" ? "Solo para motivos revisables: se aplica con las mismas validaciones y queda constancia de quién lo revisó." : "Se vuelve a evaluar con los datos actuales (por ejemplo, después de corregir el catálogo)."}
        confirmLabel="Confirmar" onConfirm={() => resolve.mutate()}>
        <TextField label="Nota" value={note} onChange={(e) => setNote(e.target.value)} hint={action?.kind === "REJECT" ? "Obligatoria al rechazar." : undefined} />
      </ConfirmDialog>
    </div>
  );
}
