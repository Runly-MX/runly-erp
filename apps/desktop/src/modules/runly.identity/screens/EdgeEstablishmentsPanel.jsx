import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, ConfirmDialog, DataTable, SelectField, TextField, TextareaField } from "@runly/ui";
import { toast } from "sonner";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { runly } from "../../../lib/runly";
import { KIND_LABELS } from "./commerceSyncShared.jsx";
import EdgeReceiptsPanel from "./EdgeReceiptsPanel.jsx";

const STATUS = {
  PENDING_ENROLLMENT: ["secondary", "Esperando vinculacion"],
  AWAITING_APPROVAL: ["warning", "Esperando aprobacion"],
  ACTIVE: ["success", "Activo"],
  REVOKED: ["destructive", "Revocado"],
};
const when = (v) => (v ? new Date(v).toLocaleString("es-MX") : "Nunca");

// F03-C: establishment Edges linked to this instance. What the central knows about an Edge is only what the Edge last
// reported: every figure says when it was received, and held stock is "assigned to the Edge", never live availability.
export default function EdgeEstablishmentsPanel({ can }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const queryClient = useQueryClient();
  const [reg, setReg] = useState({ outletId: "", name: "" });
  const [linkCode, setLinkCode] = useState(null);
  const [action, setAction] = useState(null);
  const [form, setForm] = useState({});
  const [stock, setStock] = useState({ edgeId: "", productId: "", quantity: "1" });
  const [folios, setFolios] = useState({ edgeId: "", terminalId: "", code: "" });
  const enabled = Boolean(token && activeCompanyId && can("identity.devices.read"));
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["edge-central"] });
  const fail = (e) => toast.error(e?.message ?? "No se pudo completar la operacion");

  const edges = useQuery({ queryKey: ["edge-central", "edges", activeCompanyId], queryFn: () => runly.edgeCentral.list(token), enabled });
  const outlets = useQuery({ queryKey: ["pos-commercial", "outlets", activeCompanyId], queryFn: () => runly.pos.listOutlets(token), enabled });
  const terminals = useQuery({ queryKey: ["pos-commercial", "terminals", activeCompanyId], queryFn: () => runly.pos.listTerminals(token), enabled });
  const rows = edges.data?.data ?? [];
  const outletList = outlets.data?.data ?? outlets.data ?? [];
  const terminalList = terminals.data?.data ?? terminals.data ?? [];
  const outletName = (id) => outletList.find((o) => o.id === id)?.name ?? id?.slice(-6);
  const activeEdges = rows.filter((e) => e.status === "ACTIVE");

  const register = useMutation({ mutationFn: () => runly.edgeCentral.register(reg, token), onSuccess: (r) => { setLinkCode(r.data ?? r); setReg({ outletId: "", name: "" }); refresh(); }, onError: fail });
  const assign = useMutation({ mutationFn: () => runly.edgeCentral.assignStock(stock.edgeId, { productId: stock.productId, quantity: Number(stock.quantity), requestId: crypto.randomUUID() }, token), onSuccess: () => { toast.success("Existencias delegadas"); refresh(); }, onError: fail });
  const delegate = useMutation({ mutationFn: () => runly.edgeCentral.delegateFolios(folios.edgeId, { terminalId: folios.terminalId, code: folios.code, requestId: crypto.randomUUID() }, token), onSuccess: () => { toast.success("Rango de folios delegado"); refresh(); }, onError: fail });
  const confirm = useMutation({
    mutationFn: () => {
      const id = action.item.id;
      if (action.kind === "approve") return runly.edgeCentral.approve(id, form.fingerprint, token);
      if (action.kind === "revoke") return runly.edgeCentral.revoke(id, { kind: form.kind ?? "ADMINISTRATIVE", reason: form.reason }, token);
      if (action.kind === "rotate") return runly.edgeCentral.rotateGeneration(id, form.reason, token);
      if (action.kind === "replace") {
        let pkg;
        try { pkg = JSON.parse(form.replacement ?? ""); } catch { throw new Error("El paquete de reemplazo no es valido: pega el bloque que mostro la restauracion."); }
        return runly.edgeCentral.replaceServer(id, { identity: pkg.identity, signingKey: pkg.signingKey, reason: form.reason }, token);
      }
      return runly.edgeCentral.authorizeRecovery(id, form.reason, token);
    },
    onSuccess: () => { toast.success("Listo"); setAction(null); setForm({}); refresh(); }, onError: fail,
  });

  const columns = useMemo(() => [
    { accessorKey: "name", header: "Edge", cell: ({ row }) => <div><div className="font-medium">{row.original.name}</div><div className="text-xs text-muted-foreground">{outletName(row.original.outletId)}</div></div> },
    { accessorKey: "status", header: "Estado", cell: ({ row }) => { const [v, l] = STATUS[row.original.status] ?? ["secondary", row.original.status]; return <Badge variant={v}>{l}{row.original.revocationKind && row.original.revocationKind !== "ADMINISTRATIVE" ? `: ${KIND_LABELS[row.original.revocationKind]}` : ""}</Badge>; } },
    { id: "seen", header: "Ultima informacion recibida", cell: ({ row }) => when(row.original.lastSeenAt) },
    { id: "version", header: "Version", cell: ({ row }) => row.original.edgeVersion ?? "-" },
    { id: "delegation", header: "Delegacion", cell: ({ row }) => (row.original.delegation ? `Gen. ${row.original.delegation.generation}, vence ${when(row.original.delegation.notAfter)}` : "Sin delegacion") },
    { id: "stock", header: "Existencias asignadas al Edge", cell: ({ row }) => `${row.original.stock.reduce((s, d) => s + Number(d.held), 0)} unidades en ${row.original.stock.length} articulos` },
    { id: "folios", header: "Rangos de folios", cell: ({ row }) => row.original.folios.filter((f) => f.status === "ACTIVE").map((f) => `${f.rangeFrom}-${f.rangeTo}`).join(", ") || "Ninguno" },
    { id: "terminals", header: "Terminales", cell: ({ row }) => terminalList.filter((t) => t.outletId === row.original.outletId).length },
    { id: "ops", header: "Operaciones", cell: ({ row }) => { const r = row.original.receipts; return `${(r.APPLIED ?? 0) + (r.DUPLICATE ?? 0)} consolidadas${r.RECONCILE ? `, ${r.RECONCILE} en conciliacion` : ""}${r.WAITING_DEPENDENCY ? `, ${r.WAITING_DEPENDENCY} en espera` : ""}`; } },
    { id: "a", header: "", cell: ({ row }) => {
      const e = row.original;
      return (
        <div className="flex gap-2">
          {e.status === "AWAITING_APPROVAL" && can("identity.devices.provision") ? <Button type="button" size="sm" onClick={() => setAction({ kind: "approve", item: e })}>Aprobar</Button> : null}
          {e.status === "ACTIVE" && can("identity.devices.revoke") ? <Button type="button" variant="outline" size="sm" onClick={() => setAction({ kind: "rotate", item: e })}>Rotar generacion</Button> : null}
          {e.status === "ACTIVE" && can("identity.devices.revoke") ? <Button type="button" variant="outline" size="sm" onClick={() => setAction({ kind: "replace", item: e })}>Reemplazar servidor</Button> : null}
          {e.status !== "REVOKED" && can("identity.devices.revoke") ? <Button type="button" variant="outline" size="sm" onClick={() => setAction({ kind: "revoke", item: e })}>Revocar</Button> : null}
          {e.status === "REVOKED" && can("identity.devices.revoke") ? <Button type="button" variant="outline" size="sm" onClick={() => setAction({ kind: "recovery", item: e })}>Autorizar recuperacion</Button> : null}
        </div>
      );
    } },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [outletList, terminalList]);

  const texts = {
    approve: ["Aprobar Edge", "Compara la huella que muestra el Edge en la sucursal con la que escribes aqui. Solo un Edge aprobado recibe delegaciones."],
    revoke: ["Revocar Edge", "El Edge dejara de renovar su delegacion y de sincronizar. Lo sabra en su siguiente contacto; mientras siga desconectado opera hasta que venza su delegacion. Sus existencias asignadas siguen asignadas hasta conciliarlas."],
    rotate: ["Rotar generacion", "La autoridad del Edge pasa a una generacion nueva. Lo que registro antes de este momento se consolida; lo que firme despues con la generacion anterior queda en conciliacion. No libera existencias ni folios."],
    replace: ["Reemplazar servidor", "Usalo cuando el Edge se restauro desde un respaldo en otro equipo. La identidad nueva va firmada por la clave raiz del Edge; al confirmar, esta instancia solo acepta la clave nueva, pasa a la siguiente generacion y retira las delegaciones anteriores. El equipo anterior, si vuelve, queda rechazado."],
    recovery: ["Autorizar recuperacion", "Durante 72 horas el Edge revocado podra entregar una sola vez lo que registro. Todo pasa por la misma validacion y conciliacion."],
  };
  if (!can("identity.devices.read")) return null;
  const edgeOptions = activeEdges.map((e) => ({ value: e.id, label: e.name }));
  return (
    <section className="space-y-4" aria-label="Edge de establecimiento">
      <div>
        <h2 className="text-base font-semibold">Edge de establecimiento</h2>
        <p className="text-sm text-muted-foreground">Un Edge opera las cajas de una sucursal sin internet con la autoridad que esta instancia le delega. Lo que se muestra es lo ultimo que el Edge informo; sus ventas nuevas llegan cuando se reconecta.</p>
      </div>
      <DataTable columns={columns} data={rows} isLoading={edges.isLoading} isError={edges.isError} onRetry={edges.refetch} emptyTitle="Sin Edge" emptyDescription="Registra el Edge de una sucursal para obtener su codigo de vinculacion." getRowId={(e) => e.id} />
      {linkCode ? (
        <div className="rounded-md border border-[hsl(var(--border))] p-3 text-sm">
          <div className="font-medium">Codigo de vinculacion (se muestra una sola vez, vence {when(linkCode.expiresAt)})</div>
          <div className="mt-1 break-all font-mono text-xs">{linkCode.linkCode}</div>
          <div className="mt-2 flex gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => navigator.clipboard?.writeText(linkCode.linkCode).then(() => toast.success("Copiado"))}>Copiar</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setLinkCode(null)}>Ocultar</Button>
          </div>
        </div>
      ) : null}
      {can("identity.devices.provision") ? (
        <div className="space-y-3">
          <form className="grid gap-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); register.mutate(); }}>
            <SelectField label="Sucursal" value={reg.outletId} onChange={(v) => setReg({ ...reg, outletId: v })} options={outletList.map((o) => ({ value: o.id, label: o.name }))} />
            <TextField label="Nombre del Edge" value={reg.name} onChange={(e) => setReg({ ...reg, name: e.target.value })} placeholder="Edge Sucursal Centro" />
            <div className="flex items-end"><Button type="submit" disabled={!reg.outletId || reg.name.trim().length < 2 || register.isPending}>Registrar Edge</Button></div>
          </form>
          <form className="grid gap-3 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); assign.mutate(); }}>
            <SelectField label="Edge" value={stock.edgeId} onChange={(v) => setStock({ ...stock, edgeId: v })} options={edgeOptions} />
            <TextField label="ID del producto" value={stock.productId} onChange={(e) => setStock({ ...stock, productId: e.target.value.trim() })} placeholder="UUID del articulo" />
            <TextField label="Cantidad (piezas, kg, L o m)" type="number" min="0.001" step="0.001" value={stock.quantity} onChange={(e) => setStock({ ...stock, quantity: e.target.value })} hint="Sale de las existencias libres de la sucursal." />
            <div className="flex items-end"><Button type="submit" disabled={!stock.edgeId || !stock.productId || assign.isPending}>Delegar existencias</Button></div>
          </form>
          <form className="grid gap-3 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); delegate.mutate(); }}>
            <SelectField label="Edge" value={folios.edgeId} onChange={(v) => setFolios({ ...folios, edgeId: v, terminalId: "" })} options={edgeOptions} />
            <SelectField label="Terminal" value={folios.terminalId} onChange={(v) => setFolios({ ...folios, terminalId: v })} options={terminalList.filter((t) => t.outletId === rows.find((e) => e.id === folios.edgeId)?.outletId).map((t) => ({ value: t.id, label: t.name }))} />
            <TextField label="Codigo de serie (si es nueva)" value={folios.code} onChange={(e) => setFolios({ ...folios, code: e.target.value.toUpperCase() })} placeholder="CTR-E01" />
            <div className="flex items-end"><Button type="submit" disabled={!folios.edgeId || !folios.terminalId || delegate.isPending}>Delegar rango de folios</Button></div>
          </form>
        </div>
      ) : null}
      <EdgeReceiptsPanel can={can} edges={rows} />
      <ConfirmDialog open={Boolean(action)} onOpenChange={(o) => { if (!o) { setAction(null); setForm({}); } }} title={action ? texts[action.kind][0] : ""} description={action ? texts[action.kind][1] : ""} confirmLabel="Confirmar" loading={confirm.isPending}
        onConfirm={() => confirm.mutate()}>
        {action?.kind === "approve" ? <TextField label="Huella del Edge" value={form.fingerprint ?? ""} onChange={(e) => setForm({ ...form, fingerprint: e.target.value })} placeholder="ABCD-1234-..." /> : null}
        {action?.kind === "revoke" ? <SelectField label="Motivo de la revocacion" value={form.kind ?? "ADMINISTRATIVE"} onChange={(v) => setForm({ ...form, kind: v })} options={Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label }))} /> : null}
        {action?.kind === "replace" ? <TextareaField label="Paquete de reemplazo" value={form.replacement ?? ""} onChange={(e) => setForm({ ...form, replacement: e.target.value })} placeholder='{"identity":"...","signingKey":"..."}' hint="Lo muestra el comando de restauracion del Edge. Solo contiene datos publicos." /> : null}
        {action && action.kind !== "approve" ? <TextField label="Detalle" value={form.reason ?? ""} onChange={(e) => setForm({ ...form, reason: e.target.value })} /> : null}
      </ConfirmDialog>
    </section>
  );
}
