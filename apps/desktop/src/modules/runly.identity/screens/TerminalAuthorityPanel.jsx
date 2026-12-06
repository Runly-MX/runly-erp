import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, ConfirmDialog, DataTable, EmptyState, SelectField, TextField } from "@runly/ui";
import { toast } from "sonner";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { runly } from "../../../lib/runly";

const ISSUER = { SERVER: "Servidor (en linea)", DEVICE: "Dispositivo (sin conexion)" };

// Folio series and stock quotas per terminal (F02-B). A quota is carved out of the outlet's stock: units assigned to a
// terminal are no longer available to online sales. Returning is never automatic because a disconnected terminal may
// already have sold them; it needs an explicit confirmation that the terminal was reconciled (or a loss write-off).
export default function TerminalAuthorityPanel({ can }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const queryClient = useQueryClient();
  const [outletId, setOutletId] = useState("");
  const [series, setSeries] = useState({ terminalId: "", code: "", issuer: "DEVICE" });
  const [quota, setQuota] = useState({ terminalId: "", productId: "", quantity: "1" });
  const [action, setAction] = useState(null);
  const enabled = Boolean(token && activeCompanyId && can("pos.admin.read"));
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["pos-commercial"] });

  const outlets = useQuery({ queryKey: ["pos-commercial", "outlets", activeCompanyId], queryFn: () => runly.pos.listOutlets(token), enabled });
  const terminals = useQuery({ queryKey: ["pos-commercial", "terminals", activeCompanyId], queryFn: () => runly.pos.listTerminals(token), enabled });
  const seriesQ = useQuery({ queryKey: ["pos-commercial", "series", activeCompanyId, outletId], queryFn: () => runly.posCommercial.listSeries({ outletId }, token), enabled });
  const quotasQ = useQuery({ queryKey: ["pos-commercial", "quotas", activeCompanyId, outletId], queryFn: () => runly.posCommercial.listQuotas({ outletId }, token), enabled });

  const fail = (e) => toast.error(e?.message ?? "No se pudo completar la operacion");
  const createSeries = useMutation({ mutationFn: () => runly.posCommercial.createSeries({ outletId, ...series }, token), onSuccess: () => { toast.success("Serie creada"); setSeries({ terminalId: "", code: "", issuer: "DEVICE" }); refresh(); }, onError: fail });
  const assign = useMutation({ mutationFn: () => runly.posCommercial.assignQuota({ outletId, terminalId: quota.terminalId, productId: quota.productId, quantity: Number(quota.quantity), requestId: crypto.randomUUID() }, token), onSuccess: () => { toast.success("Cupo asignado"); refresh(); }, onError: fail });
  const confirm = useMutation({
    mutationFn: () => (action.kind === "revoke" ? runly.posCommercial.revokeSeries(action.item.id, token)
      : action.kind === "return" ? runly.posCommercial.returnQuota(action.item.id, { quantity: action.item.assigned - action.item.consumed, requestId: crypto.randomUUID(), attestUnused: true }, token)
        : runly.posCommercial.closeQuotaWithWriteOff(action.item.id, { requestId: crypto.randomUUID() }, token)),
    onSuccess: () => { toast.success("Listo"); setAction(null); refresh(); }, onError: fail,
  });

  const terminalName = (id) => (terminals.data?.data ?? terminals.data ?? []).find((t) => t.id === id)?.name ?? id?.slice(-6);
  const terminalOptions = (terminals.data?.data ?? terminals.data ?? []).filter((t) => !outletId || t.outletId === outletId).map((t) => ({ value: t.id, label: t.name }));
  const seriesCols = useMemo(() => [
    { accessorKey: "code", header: "Serie", cell: ({ row }) => <span className="font-mono">{row.original.code}</span> },
    { accessorKey: "terminalName", header: "Terminal" },
    { accessorKey: "issuer", header: "Emisor", cell: ({ row }) => ISSUER[row.original.issuer] ?? row.original.issuer },
    { accessorKey: "status", header: "Estado", cell: ({ row }) => <Badge variant={row.original.status === "ACTIVE" ? "success" : "destructive"}>{row.original.status === "ACTIVE" ? "Activa" : "Revocada"}</Badge> },
    { id: "ranges", header: "Rangos entregados", cell: ({ row }) => (row.original.leases.length ? row.original.leases.map((l) => `${l.from}-${l.to}`).join(", ") : "Ninguno") },
    { id: "next", header: "Siguiente a asignar", cell: ({ row }) => row.original.nextNumber },
    { id: "a", header: "", cell: ({ row }) => (can("pos.admin.update") && row.original.status === "ACTIVE" ? <Button type="button" variant="outline" size="sm" onClick={() => setAction({ kind: "revoke", item: row.original })}>Revocar</Button> : null) },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [terminals.data]);
  const quotaCols = useMemo(() => [
    { id: "t", header: "Terminal", cell: ({ row }) => terminalName(row.original.terminalId) },
    { id: "p", header: "Producto", cell: ({ row }) => <span className="font-mono text-xs">{row.original.variantId ?? row.original.productId}</span> },
    { accessorKey: "assigned", header: "Asignado" },
    { accessorKey: "consumed", header: "Consumo conocido" },
    { id: "out", header: "Pendiente de conciliar", cell: ({ row }) => row.original.assigned - row.original.consumed },
    { accessorKey: "status", header: "Estado", cell: ({ row }) => (row.original.status === "ACTIVE" ? (row.original.assigned === row.original.consumed ? <Badge variant="secondary">Agotado</Badge> : <Badge variant="success">Activo</Badge>) : <Badge variant="secondary">Cerrado</Badge>) },
    { id: "a", header: "", cell: ({ row }) => (can("pos.admin.update") && row.original.status === "ACTIVE" ? (
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setAction({ kind: "return", item: row.original })}>Devolver</Button>
        <Button type="button" variant="outline" size="sm" onClick={() => setAction({ kind: "writeoff", item: row.original })}>Dar por perdido</Button>
      </div>) : null) },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [terminals.data]);

  const texts = { revoke: ["Revocar serie", "La terminal dejara de emitir folios con esta serie. Los numeros ya entregados quedan bloqueados para siempre."],
    return: ["Devolver cupo", "Confirmas que la terminal ya sincronizo y no uso estas unidades. Si sigue desconectada, devolverlas podria vender dos veces la misma existencia."],
    writeoff: ["Dar por perdido", "Para equipo perdido, robado o danado: las unidades pendientes se cierran como consumidas y debes registrar el ajuste de inventario."] };
  if (!can("pos.admin.read")) return null;
  return (
    <section className="space-y-4" aria-label="Series y cupos por terminal">
      <div>
        <h2 className="text-base font-semibold">Series de folios y cupos de existencias</h2>
        <p className="text-sm text-muted-foreground">Cada terminal sin conexion emite folios de su propia serie y vende solo lo que se le asigno. Las unidades asignadas dejan de estar disponibles para ventas en linea.</p>
      </div>
      <SelectField label="Sucursal" value={outletId} onChange={setOutletId} options={[{ value: "", label: "Todas" }, ...(outlets.data?.data ?? outlets.data ?? []).map((o) => ({ value: o.id, label: o.name }))]} />
      <DataTable columns={seriesCols} data={seriesQ.data?.data ?? []} isLoading={seriesQ.isLoading} isError={seriesQ.isError} onRetry={seriesQ.refetch} emptyTitle="Sin series" emptyDescription="Crea una serie para que una terminal pueda emitir folios." />
      {can("pos.admin.update") ? (
        <form className="grid gap-3 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); createSeries.mutate(); }}>
          <SelectField label="Terminal" value={series.terminalId} onChange={(v) => setSeries({ ...series, terminalId: v })} options={terminalOptions} />
          <TextField label="Codigo de serie" value={series.code} onChange={(e) => setSeries({ ...series, code: e.target.value.toUpperCase() })} placeholder="CTR-C01-A" />
          <SelectField label="Emisor" value={series.issuer} onChange={(v) => setSeries({ ...series, issuer: v })} options={Object.entries(ISSUER).map(([value, label]) => ({ value, label }))} />
          <div className="flex items-end"><Button type="submit" disabled={!outletId || !series.terminalId || !series.code || createSeries.isPending}>Crear serie</Button></div>
        </form>
      ) : null}
      <h3 className="text-sm font-semibold">Cupos por terminal</h3>
      {quotasQ.data?.data?.length === 0 && !quotasQ.isLoading ? <EmptyState title="Sin cupos" description="Asigna unidades de un producto con control de existencias a una terminal." /> : <DataTable columns={quotaCols} data={quotasQ.data?.data ?? []} isLoading={quotasQ.isLoading} isError={quotasQ.isError} onRetry={quotasQ.refetch} emptyTitle="Sin cupos" />}
      {can("pos.admin.update") ? (
        <form className="grid gap-3 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); assign.mutate(); }}>
          <SelectField label="Terminal" value={quota.terminalId} onChange={(v) => setQuota({ ...quota, terminalId: v })} options={terminalOptions} />
          <TextField label="ID del producto" value={quota.productId} onChange={(e) => setQuota({ ...quota, productId: e.target.value.trim() })} placeholder="UUID del articulo o variante" />
          <TextField label="Cantidad (piezas)" type="number" min="1" value={quota.quantity} onChange={(e) => setQuota({ ...quota, quantity: e.target.value })} />
          <div className="flex items-end"><Button type="submit" disabled={!outletId || !quota.terminalId || !quota.productId || assign.isPending}>Asignar cupo</Button></div>
        </form>
      ) : null}
      <ConfirmDialog open={Boolean(action)} onOpenChange={(o) => !o && setAction(null)} title={action ? texts[action.kind][0] : ""} description={action ? texts[action.kind][1] : ""} confirmLabel="Confirmar" onConfirm={() => confirm.mutate()} />
    </section>
  );
}
