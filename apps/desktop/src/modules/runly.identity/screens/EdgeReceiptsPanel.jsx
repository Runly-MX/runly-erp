import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, ConfirmDialog, DataTable, SelectField, TextField } from "@runly/ui";
import { toast } from "sonner";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { runly } from "../../../lib/runly";

const STATES = {
  APPLIED: ["success", "Consolidada"], DUPLICATE: ["success", "Ya consolidada"], RECONCILE: ["warning", "En conciliacion"],
  WAITING_DEPENDENCY: ["secondary", "Esperando dependencia"], RESOLVED: ["secondary", "Resuelta"],
  REJECTED_INTEGRITY: ["destructive", "Rechazada: integridad"], REJECTED_AUTH: ["destructive", "Rechazada: autoridad"],
};
const OPS = { SALE: "Venta", REFUND: "Devolucion", REFUND_RELEASE: "Liberacion", CASH_SESSION_OPEN: "Apertura de caja", CASH_MOVEMENT: "Movimiento de caja", CASH_SESSION_CLOSE: "Corte" };
const ACTIONS = { RETRY: "Reintentar", ACCEPT: "Aceptar tras revision", REJECT: "Rechazar" };
const when = (v) => (v ? new Date(v).toLocaleString("es-MX") : "-");

// F03-C conciliation of what Edges delivered: reception (receivedAt) is kept apart from the commercial date (localAt).
// No "force apply": a person retries after fixing the cause, accepts a reviewable reason, or rejects with a note.
export default function EdgeReceiptsPanel({ can, edges }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState({ edgeId: "", state: "RECONCILE" });
  const [action, setAction] = useState(null);
  const [note, setNote] = useState("");
  const receipts = useQuery({ queryKey: ["edge-central", "receipts", activeCompanyId, filter], queryFn: () => runly.edgeCentral.receipts(filter, token), enabled: Boolean(token && activeCompanyId) });
  const resolve = useMutation({
    mutationFn: () => runly.edgeCentral.resolveReceipt(action.item.id, { action: action.kind, note }, token),
    onSuccess: () => { toast.success("Operacion actualizada"); setAction(null); setNote(""); queryClient.invalidateQueries({ queryKey: ["edge-central"] }); },
    onError: (e) => toast.error(e?.message ?? "No se pudo resolver"),
  });
  const edgeName = (id) => edges.find((e) => e.edgeId === id)?.name ?? id?.slice(-6);
  const columns = useMemo(() => [
    { id: "edge", header: "Edge", cell: ({ row }) => edgeName(row.original.edgeId) },
    { id: "op", header: "Operacion", cell: ({ row }) => OPS[row.original.opType] ?? row.original.opType },
    { id: "state", header: "Estado", cell: ({ row }) => { const [v, l] = STATES[row.original.state] ?? ["secondary", row.original.state]; return <Badge variant={v}>{l}</Badge>; } },
    { accessorKey: "reasonCode", header: "Motivo", cell: ({ row }) => row.original.reasonCode ?? "-" },
    { id: "local", header: "Fecha comercial", cell: ({ row }) => when(row.original.localAt) },
    { id: "received", header: "Recibida", cell: ({ row }) => when(row.original.receivedAt) },
    { id: "a", header: "", cell: ({ row }) => (can("identity.devices.provision") && ["RECONCILE", "WAITING_DEPENDENCY"].includes(row.original.state) ? (
      <div className="flex gap-2">{Object.entries(ACTIONS).map(([kind, label]) => <Button key={kind} type="button" variant="outline" size="sm" onClick={() => setAction({ kind, item: row.original })}>{label}</Button>)}</div>) : null) },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [edges]);
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold">Operaciones recibidas de los Edge</h3>
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectField label="Edge" value={filter.edgeId} onChange={(v) => setFilter({ ...filter, edgeId: v })} options={[{ value: "", label: "Todos" }, ...edges.filter((e) => e.edgeId).map((e) => ({ value: e.edgeId, label: e.name }))]} />
        <SelectField label="Estado" value={filter.state} onChange={(v) => setFilter({ ...filter, state: v })} options={[{ value: "", label: "Todos" }, ...Object.entries(STATES).map(([value, [, label]]) => ({ value, label }))]} />
      </div>
      <DataTable columns={columns} data={receipts.data?.data ?? []} isLoading={receipts.isLoading} isError={receipts.isError} onRetry={receipts.refetch} emptyTitle="Sin operaciones" emptyDescription="No hay operaciones de Edge con este filtro." getRowId={(r) => r.id} />
      <ConfirmDialog open={Boolean(action)} onOpenChange={(o) => { if (!o) { setAction(null); setNote(""); } }} title={action ? ACTIONS[action.kind] : ""} loading={resolve.isPending}
        description={action?.kind === "REJECT" ? "La operacion queda resuelta sin efectos en esta instancia. El Edge recibe el resultado firmado." : action?.kind === "ACCEPT" ? "Solo para motivos revisables: se aplica con la misma validacion, dejando constancia de quien la reviso." : "Se vuelve a evaluar con el estado actual (por ejemplo, despues de corregir el catalogo o de que llegue su dependencia)."}
        confirmLabel="Confirmar" onConfirm={() => resolve.mutate()}>
        <TextField label="Nota" value={note} onChange={(e) => setNote(e.target.value)} hint={action?.kind === "REJECT" ? "Obligatoria al rechazar." : undefined} />
      </ConfirmDialog>
    </div>
  );
}
