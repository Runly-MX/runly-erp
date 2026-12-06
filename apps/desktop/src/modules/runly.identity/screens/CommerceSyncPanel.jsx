import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge, Button, DataTable, SelectField } from "@runly/ui";
import { Eye, LifeBuoy } from "lucide-react";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { runly } from "../../../lib/runly";
import CommerceOpDialog from "./CommerceOpDialog.jsx";
import CommerceRecoveryDialog from "./CommerceRecoveryDialog.jsx";
import { KIND_LABELS, OP_LABELS, STATE_LABELS, StateBadge, money, when } from "./commerceSyncShared.jsx";

const ALL = "ALL";
const FILTERS = [{ value: "ATTENTION", label: "Requieren atencion" }, { value: ALL, label: "Todas" }, ...Object.entries(STATE_LABELS).map(([value, [label]]) => ({ value, label }))];

// F02-E reconciliation center: what each offline terminal delivered, what is waiting and what needs a person. There is
// no "force import" and no amount editing: a reviewer can only retry, accept a reviewable reason, reject, or annotate,
// always with a written reason that stays in the trail.
export default function CommerceSyncPanel({ can }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const [state, setState] = useState("ATTENTION");
  const [deviceId, setDeviceId] = useState(ALL);
  const [opened, setOpened] = useState(null);
  const [recovering, setRecovering] = useState(null);
  const enabled = Boolean(token && activeCompanyId && can("pos.admin.read"));

  const terminals = useQuery({ queryKey: ["pos-sync", "terminals", activeCompanyId], queryFn: () => runly.posCommercial.syncTerminals(token), enabled, refetchInterval: 30_000 });
  const inbox = useQuery({ queryKey: ["pos-sync", "inbox", activeCompanyId, state, deviceId], queryFn: () => runly.posCommercial.syncInbox({ state: state === ALL ? "" : state, deviceId: deviceId === ALL ? "" : deviceId, limit: 200 }, token), enabled, refetchInterval: 30_000 });

  const terminalColumns = useMemo(() => [
    { id: "terminal", header: "Terminal", cell: ({ row }) => <div><div className="font-medium">{row.original.terminalName ?? "Sin terminal"}</div><div className="text-xs text-muted-foreground">{row.original.label}</div></div> },
    { id: "status", header: "Estado", cell: ({ row }) => (row.original.status === "ACTIVE" ? <Badge variant="success">Activo</Badge> : <Badge variant="destructive">Revocado: {KIND_LABELS[row.original.revocationKind ?? "ADMINISTRATIVE"]}</Badge>) },
    { id: "applied", header: "Consolidadas", cell: ({ row }) => (row.original.byState.APPLIED ?? 0) + (row.original.byState.DUPLICATE ?? 0) },
    { id: "attention", header: "Requieren atencion", cell: ({ row }) => (row.original.attention ? <Badge variant="warning">{row.original.attention}</Badge> : 0) },
    { id: "last", header: "Ultima recepcion", cell: ({ row }) => `${when(row.original.lastReceivedAt)}${row.original.lastSeq ? ` (diario ${row.original.lastSeq})` : ""}` },
    { id: "actions", header: "", cell: ({ row }) => (
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => { setDeviceId(row.original.id); setState(ALL); }}>Ver operaciones</Button>
        {row.original.status !== "ACTIVE" && can("identity.devices.revoke") ? <Button type="button" variant="outline" size="sm" onClick={() => setRecovering(row.original)}><LifeBuoy className="mr-1 h-4 w-4" />Recuperacion</Button> : null}
      </div>
    ) },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [can]);

  const opColumns = useMemo(() => [
    { id: "op", header: "Operacion", cell: ({ row }) => <div><div className="font-medium">{OP_LABELS[row.original.opType] ?? row.original.opType}{row.original.folio ? ` ${row.original.folio}` : ""}</div><div className="text-xs text-muted-foreground">Diario {row.original.seq}{row.original.channel === "RECOVERY" ? " · recuperacion" : ""}</div></div> },
    { id: "state", header: "Estado", cell: ({ row }) => <StateBadge state={row.original.state} /> },
    { id: "reason", header: "Motivo", cell: ({ row }) => <span className="text-sm">{row.original.reason ?? "-"}</span> },
    { id: "total", header: "Importe", cell: ({ row }) => money(row.original.total) },
    { id: "dates", header: "Fecha original / recibida", cell: ({ row }) => <div className="text-xs"><div>{when(row.original.localAt)}</div><div className="text-muted-foreground">{when(row.original.receivedAt)}</div></div> },
    { id: "actions", header: "", cell: ({ row }) => <Button type="button" variant="ghost" size="sm" onClick={() => setOpened(row.original.id)}><Eye className="mr-1 h-4 w-4" />Revisar</Button> },
  ], []);

  if (!can("pos.admin.read")) return null;
  const devices = terminals.data?.data ?? [];
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">Sincronizacion de terminales offline</h2>
        <p className="text-sm text-muted-foreground">Ventas, cajas y cortes registrados sin conexion. Lo consolidado ya figura en el punto de venta con su fecha original; lo que no cuadra espera una decision documentada.</p>
      </div>
      <DataTable columns={terminalColumns} data={devices} isLoading={terminals.isLoading} isError={terminals.isError} onRetry={terminals.refetch} emptyTitle="Sin terminales offline" emptyDescription="Las terminales aparecen aqui cuando un equipo aprovisionado se asigna a una caja." getRowId={(d) => d.id} />
      <div className="grid gap-3 sm:grid-cols-2 lg:max-w-2xl">
        <SelectField label="Estado" value={state} onChange={setState} options={FILTERS} />
        <SelectField label="Terminal" value={deviceId} onChange={setDeviceId} options={[{ value: ALL, label: "Todas" }, ...devices.map((d) => ({ value: d.id, label: d.terminalName ?? d.label }))]} />
      </div>
      <DataTable columns={opColumns} data={inbox.data?.data?.items ?? []} isLoading={inbox.isLoading} isError={inbox.isError} onRetry={inbox.refetch} emptyTitle={state === "ATTENTION" ? "Nada pendiente" : "Sin operaciones"} emptyDescription={state === "ATTENTION" ? "Todas las operaciones recibidas estan consolidadas o resueltas." : "No hay operaciones con este filtro."} getRowId={(r) => r.id} />
      <CommerceOpDialog id={opened} onClose={() => setOpened(null)} can={can} />
      <CommerceRecoveryDialog device={recovering} onClose={() => setRecovering(null)} />
    </section>
  );
}
