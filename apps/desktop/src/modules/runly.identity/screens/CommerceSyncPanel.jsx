import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge, Button, Card, EmptyState, ErrorState, SelectField, Skeleton } from "@runly/ui";
import { CheckCircle2, LifeBuoy } from "lucide-react";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { runly } from "../../../lib/runly";
import CommerceOpDialog from "./CommerceOpDialog.jsx";
import CommerceRecoveryDialog from "./CommerceRecoveryDialog.jsx";
import { KIND_LABELS, OP_LABELS, STATE_LABELS, StateBadge, money, when } from "./commerceSyncShared.jsx";
import { ago } from "./devices/deviceState.js";

const ALL = "ALL";
const FILTERS = [{ value: "ATTENTION", label: "Necesitan revisión" }, { value: ALL, label: "Todas" }, ...Object.entries(STATE_LABELS).map(([value, [label]]) => ({ value, label }))];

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

  if (!can("pos.admin.read")) return null;
  const devices = terminals.data?.data ?? [];
  const items = inbox.data?.data?.items ?? [];
  const nameOf = (id) => devices.find((d) => d.id === id)?.terminalName ?? devices.find((d) => d.id === id)?.label;
  const revoked = devices.filter((d) => d.status !== "ACTIVE" && can("identity.devices.revoke"));
  return (
    <section className="space-y-4" aria-label="Ventas por revisar">
      <p className="text-sm text-muted-foreground">Ventas y cortes hechos sin internet. Lo que cuadra ya está en tu punto de venta con su fecha original; lo demás espera tu decisión.</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:max-w-2xl">
        <SelectField label="Mostrar" value={state} onChange={setState} options={FILTERS} />
        <SelectField label="Caja" value={deviceId} onChange={setDeviceId} options={[{ value: ALL, label: "Todas" }, ...devices.map((d) => ({ value: d.id, label: d.terminalName ?? d.label }))]} />
      </div>
      {inbox.isLoading ? <Skeleton className="h-32 w-full" /> : inbox.isError ? <ErrorState title="No se pudieron cargar las ventas" onRetry={inbox.refetch} /> : items.length === 0 ? (
        <EmptyState icon={CheckCircle2} title={state === "ATTENTION" ? "No hay nada por revisar" : "No hay movimientos con este filtro"} description={state === "ATTENTION" ? "Todo lo que han enviado las cajas está en orden." : undefined} />
      ) : (
        <Card className="overflow-hidden p-0">
          <ul className="divide-y divide-[hsl(var(--border))]">
            {items.map((row) => (
              <li key={row.id}>
                <button type="button" onClick={() => setOpened(row.id)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-[hsl(var(--muted))]">
                  <span className="text-sm font-medium break-words">{OP_LABELS[row.opType] ?? row.opType}{row.folio ? ` ${row.folio}` : ""}</span>
                  <span className="text-right text-sm font-semibold tabular-nums">{row.total == null ? "" : money(row.total)}</span>
                  <span className="text-xs text-muted-foreground break-words">{[nameOf(row.deviceId), when(row.localAt), row.reason].filter(Boolean).join(" · ")}</span>
                  <span className="justify-self-end"><StateBadge state={row.state} /></span>
                  <span className="sr-only">Revisar</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <h2 className="pt-2 text-sm font-semibold">Lo que ha enviado cada caja</h2>
      {terminals.isLoading ? <Skeleton className="h-24 w-full" /> : terminals.isError ? <ErrorState title="No se pudieron cargar las cajas" onRetry={terminals.refetch} /> : devices.length === 0 ? (
        <p className="text-sm text-muted-foreground">Todavía ninguna caja ha enviado ventas.</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {devices.map((d) => (
            <Card key={d.id} className="space-y-2 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0"><h3 className="font-semibold break-words">{d.terminalName ?? d.label}</h3><p className="text-xs text-muted-foreground break-words">{d.label}</p></div>
                {d.status !== "ACTIVE" ? <Badge variant="secondary">Revocada: {KIND_LABELS[d.revocationKind ?? "ADMINISTRATIVE"]}</Badge> : d.attention ? <Badge variant="warning">{d.attention} por revisar</Badge> : <Badge variant="success">Al corriente</Badge>}
              </div>
              <p className="text-sm text-muted-foreground tabular-nums">{(d.byState.APPLIED ?? 0) + (d.byState.DUPLICATE ?? 0)} en orden · último envío {ago(d.lastReceivedAt)}</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="ghost" size="sm" className="pointer-coarse:h-11" onClick={() => { setDeviceId(d.id); setState(ALL); }}>Ver sus movimientos</Button>
                {revoked.includes(d) ? <Button type="button" variant="outline" size="sm" className="pointer-coarse:h-11" onClick={() => setRecovering(d)}><LifeBuoy className="mr-1 h-4 w-4" />Recuperación</Button> : null}
              </div>
            </Card>
          ))}
        </div>
      )}
      <CommerceOpDialog id={opened} onClose={() => setOpened(null)} can={can} />
      <CommerceRecoveryDialog device={recovering} onClose={() => setRecovering(null)} />
    </section>
  );
}
