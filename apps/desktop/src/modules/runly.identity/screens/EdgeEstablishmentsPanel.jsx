import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, AlertDescription, AlertTitle, Badge, Button, Card, ConfirmDialog, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, ErrorState, SelectField, Skeleton, TextField, TextareaField } from "@runly/ui";
import { MoreHorizontal, Plus } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { runly } from "../../../lib/runly";
import { KIND_LABELS } from "./commerceSyncShared.jsx";
import EdgeReceiptsPanel from "./EdgeReceiptsPanel.jsx";
import EdgeFormDialog from "./devices/EdgeForms.jsx";
import { ago } from "./devices/deviceState.js";

const STATUS = {
  PENDING_ENROLLMENT: ["secondary", "Esperando vinculación"],
  AWAITING_APPROVAL: ["warning", "Esperando tu aprobación"],
  ACTIVE: ["success", "Activo"],
  REVOKED: ["secondary", "Revocado"],
};
const when = (v) => (v ? new Date(v).toLocaleString("es-MX") : "Nunca");

// F03-C: establishment Edges linked to this instance. What the central knows about an Edge is only what the Edge last
// reported: every figure says when it was received, and held stock is "assigned to the Edge", never live availability.
export default function EdgeEstablishmentsPanel({ can }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const queryClient = useQueryClient();
  const [linkCode, setLinkCode] = useState(null);
  const [opening, setOpening] = useState(null);
  const [action, setAction] = useState(null);
  const [form, setForm] = useState({});
  const enabled = Boolean(token && activeCompanyId && can("identity.devices.read"));
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["edge-central"] });
  const fail = (e) => toast.error(e?.message ?? "No se pudo completar la operación");

  const edges = useQuery({ queryKey: ["edge-central", "edges", activeCompanyId], queryFn: () => runly.edgeCentral.list(token), enabled });
  const outlets = useQuery({ queryKey: ["pos-commercial", "outlets", activeCompanyId], queryFn: () => runly.pos.listOutlets(token), enabled });
  const terminals = useQuery({ queryKey: ["pos-commercial", "terminals", activeCompanyId], queryFn: () => runly.pos.listTerminals(token), enabled });
  const rows = edges.data?.data ?? [];
  const outletList = outlets.data?.data ?? outlets.data ?? [];
  const terminalList = terminals.data?.data ?? terminals.data ?? [];
  const outletName = (id) => outletList.find((o) => o.id === id)?.name ?? "Sucursal";

  const confirm = useMutation({
    mutationFn: () => {
      const id = action.item.id;
      if (action.kind === "approve") return runly.edgeCentral.approve(id, form.fingerprint, token);
      if (action.kind === "revoke") return runly.edgeCentral.revoke(id, { kind: form.kind ?? "ADMINISTRATIVE", reason: form.reason }, token);
      if (action.kind === "rotate") return runly.edgeCentral.rotateGeneration(id, form.reason, token);
      if (action.kind === "replace") {
        let pkg;
        try { pkg = JSON.parse(form.replacement ?? ""); } catch { throw new Error("El paquete de reemplazo no es válido: pega el bloque que mostró la restauración."); }
        return runly.edgeCentral.replaceServer(id, { identity: pkg.identity, signingKey: pkg.signingKey, reason: form.reason }, token);
      }
      return runly.edgeCentral.authorizeRecovery(id, form.reason, token);
    },
    onSuccess: () => { toast.success("Listo"); setAction(null); setForm({}); refresh(); }, onError: fail,
  });

  const texts = {
    approve: ["Aprobar servidor", "Compara la huella que muestra el servidor en la sucursal con la que escribes aquí. Solo un servidor aprobado puede vender por ti."],
    revoke: ["Revocar servidor", "Dejará de renovar su permiso y de sincronizar. Lo sabrá en su siguiente contacto; mientras siga desconectado funciona hasta que venza el permiso. Sus existencias apartadas siguen apartadas hasta revisarlas."],
    rotate: ["Renovar credencial", "El servidor recibe una credencial nueva. Lo que registró antes se toma en cuenta; lo que firme después con la anterior queda por revisar. No libera existencias ni folios."],
    replace: ["Reemplazar equipo", "Úsalo cuando el servidor se restauró desde un respaldo en otra computadora. La identidad nueva va firmada por la clave raíz del servidor; al confirmar solo se acepta la clave nueva. El equipo anterior, si vuelve, queda rechazado."],
    recovery: ["Autorizar recuperación", "Durante 72 horas el servidor revocado podrá entregar una sola vez lo que registró. Todo pasa por la misma validación y revisión."],
  };
  if (!can("identity.devices.read")) return null;
  const actionsFor = (e) => [
    e.status === "ACTIVE" && can("identity.devices.provision") && ["Apartar existencias", () => setOpening({ kind: "stock", edge: e })],
    e.status === "ACTIVE" && can("identity.devices.provision") && ["Dar folios", () => setOpening({ kind: "folios", edge: e })],
    e.status === "ACTIVE" && can("identity.devices.revoke") && ["Renovar credencial", () => setAction({ kind: "rotate", item: e })],
    e.status === "ACTIVE" && can("identity.devices.revoke") && ["Reemplazar equipo", () => setAction({ kind: "replace", item: e })],
    e.status !== "REVOKED" && can("identity.devices.revoke") && ["Revocar", () => setAction({ kind: "revoke", item: e })],
    e.status === "REVOKED" && can("identity.devices.revoke") && ["Autorizar recuperación", () => setAction({ kind: "recovery", item: e })],
  ].filter(Boolean);
  return (
    <section className="space-y-4" aria-label="Servidores locales">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted-foreground"><Badge variant="secondary" className="mr-2">Avanzado</Badge>La mayoría de los negocios no lo necesita: es un equipo en la sucursal que mantiene las cajas vendiendo entre sí si se cae el internet.</p>
        {can("identity.devices.provision") ? <Button type="button" variant="outline" onClick={() => setOpening({ kind: "register" })}><Plus className="h-4 w-4" aria-hidden="true" />Agregar servidor</Button> : null}
      </div>
      {linkCode ? (
        <Alert>
          <AlertTitle>Código de vinculación (se muestra una sola vez, vence {when(linkCode.expiresAt)})</AlertTitle>
          <AlertDescription>
            <span className="block break-all font-mono text-xs">{linkCode.linkCode}</span>
            <span className="mt-2 flex gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => navigator.clipboard?.writeText(linkCode.linkCode).then(() => toast.success("Copiado"))}>Copiar</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setLinkCode(null)}>Ocultar</Button>
            </span>
          </AlertDescription>
        </Alert>
      ) : null}
      {edges.isLoading ? <Skeleton className="h-32 w-full" /> : edges.isError ? <ErrorState title="No se pudieron cargar los servidores" onRetry={edges.refetch} /> : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No tienes servidores locales.</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {rows.map((e) => {
            const [variant, label] = STATUS[e.status] ?? ["secondary", e.status];
            const r = e.receipts ?? {};
            const items = actionsFor(e);
            const held = e.stock.reduce((s, d) => s + Number(d.held), 0);
            return (
              <Card key={e.id} className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0"><h3 className="font-semibold break-words">{e.name}</h3><p className="text-sm text-muted-foreground">{outletName(e.outletId)} · último aviso {ago(e.lastSeenAt)}</p></div>
                  <Badge variant={variant}>{label}{e.revocationKind && e.revocationKind !== "ADMINISTRATIVE" ? `: ${KIND_LABELS[e.revocationKind]}` : ""}</Badge>
                </div>
                <p className="text-sm tabular-nums">{held} {held === 1 ? "unidad apartada" : "unidades apartadas"} en {e.stock.length} {e.stock.length === 1 ? "artículo" : "artículos"} · {(r.APPLIED ?? 0) + (r.DUPLICATE ?? 0)} movimientos en orden{r.RECONCILE ? `, ${r.RECONCILE} por revisar` : ""}{r.WAITING_DEPENDENCY ? `, ${r.WAITING_DEPENDENCY} en espera` : ""}</p>
                <details className="text-sm text-muted-foreground">
                  <summary className="cursor-pointer pointer-coarse:py-2">Detalle técnico</summary>
                  <p>Versión {e.edgeVersion ?? "sin dato"} · {e.delegation ? `generación ${e.delegation.generation}, vence ${when(e.delegation.notAfter)}` : "sin permiso vigente"}</p>
                  <p>Folios: {e.folios.filter((f) => f.status === "ACTIVE").map((f) => `${f.rangeFrom}-${f.rangeTo}`).join(", ") || "ninguno"}</p>
                </details>
                <div className="flex items-center gap-2">
                  {e.status === "AWAITING_APPROVAL" && can("identity.devices.provision") ? <Button type="button" onClick={() => setAction({ kind: "approve", item: e })}>Aprobar</Button> : null}
                  {items.length ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button type="button" variant="outline" className="pointer-coarse:h-11" aria-label={`Opciones de ${e.name}`}><MoreHorizontal className="h-4 w-4" aria-hidden="true" />Opciones</Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="start">{items.map(([text, run]) => <DropdownMenuItem key={text} onSelect={run}>{text}</DropdownMenuItem>)}</DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </div>
              </Card>
            );
          })}
        </div>
      )}
      {rows.length ? <EdgeReceiptsPanel can={can} edges={rows} /> : null}
      {opening ? <EdgeFormDialog form={opening} onClose={() => setOpening(null)} onRegistered={setLinkCode} outlets={outletList} terminals={terminalList} /> : null}
      <ConfirmDialog open={Boolean(action)} onOpenChange={(o) => { if (!o) { setAction(null); setForm({}); } }} title={action ? texts[action.kind][0] : ""} description={action ? texts[action.kind][1] : ""} confirmLabel="Confirmar" loading={confirm.isPending}
        onConfirm={() => confirm.mutate()}>
        {action?.kind === "approve" ? <TextField label="Huella del servidor" value={form.fingerprint ?? ""} onChange={(e) => setForm({ ...form, fingerprint: e.target.value })} placeholder="ABCD-1234-..." /> : null}
        {action?.kind === "revoke" ? <SelectField label="Motivo de la revocación" value={form.kind ?? "ADMINISTRATIVE"} onChange={(v) => setForm({ ...form, kind: v })} options={Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label }))} /> : null}
        {action?.kind === "replace" ? <TextareaField label="Paquete de reemplazo" value={form.replacement ?? ""} onChange={(e) => setForm({ ...form, replacement: e.target.value })} placeholder='{"identity":"...","signingKey":"..."}' hint="Lo muestra el comando de restauración del servidor. Solo contiene datos públicos." /> : null}
        {action && action.kind !== "approve" ? <TextField label="Detalle" value={form.reason ?? ""} onChange={(e) => setForm({ ...form, reason: e.target.value })} /> : null}
      </ConfirmDialog>
    </section>
  );
}
