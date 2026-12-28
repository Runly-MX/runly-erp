import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, TextareaField } from "@runly/ui";
import { FileSearch } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../../../auth/AuthProvider";
import { runly } from "../../../lib/runly";
import { DISPOSITION_LABELS, KIND_LABELS, OP_LABELS, STATE_LABELS, StateBadge, money, when } from "./commerceSyncShared.jsx";

const ACTIONS = {
  RETRY: ["Reintentar", "Vuelve a revisarla con las reglas actuales (por ejemplo, después de que llegue su apertura o se aparten existencias)."],
  ACCEPT_REVIEWED: ["Aceptar tras revisión", "Se importa tal como se registró y queda constancia de que una persona revisó el motivo."],
  REJECT: ["Rechazar", "No se importa. Queda en el historial con tu motivo; la caja la verá como conflicto."],
  NOTE: ["Agregar nota", "Agrega una observación al historial sin cambiar el estado."],
};
const ACTION_LABELS = { ...Object.fromEntries(Object.entries(ACTIONS).map(([k, [l]]) => [k, l])) };
const Row = ({ label, children }) => <div className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-2 py-1 text-sm"><span className="text-muted-foreground">{label}</span><span className="min-w-0 break-words">{children}</span></div>;

// Detail of one received operation with its evidence and decision trail. Amounts are shown, never edited.
export default function CommerceOpDialog({ id, onClose, can }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const queryClient = useQueryClient();
  const [action, setAction] = useState(null);
  const [note, setNote] = useState("");
  const detail = useQuery({ queryKey: ["pos-sync", "op", id], queryFn: () => runly.posCommercial.syncInboxDetail(id, token), enabled: Boolean(id && token) });
  const resolve = useMutation({
    mutationFn: () => runly.posCommercial.resolveSyncOp(id, { action, note }, token),
    onSuccess: (r) => { toast.success(`Registrado. Estado: ${STATE_LABELS[r?.data?.state]?.[0] ?? "actualizado"}`); setAction(null); setNote(""); queryClient.invalidateQueries({ queryKey: ["pos-sync"] }); },
    onError: (e) => toast.error(e?.message ?? "No se pudo registrar la decisión"),
  });

  const op = detail.data?.data;
  const p = op?.payload ?? {};
  // Refund envelopes carry ids only; names live in the sealed refund receipt attached to the operation.
  const doc = op?.attachments?.receipt ?? {};
  const nameOf = (l) => l.name ?? l.snapshot?.name ?? doc.lines?.find((x) => x.lineId === l.lineId)?.snapshot?.name ?? l.productId;
  const canResolve = can("pos.admin.update");
  const allowed = !op ? [] : [
    ...(op.state === "RECONCILE" || op.state === "WAITING_DEPENDENCY" ? ["RETRY"] : []),
    ...(op.reviewable ? ["ACCEPT_REVIEWED"] : []),
    ...(op.state === "RECONCILE" && op.opType !== "CASH_SESSION_OPEN" ? ["REJECT"] : []),
    "NOTE",
  ];
  const close = () => { setAction(null); setNote(""); onClose(); };

  return (
    <Dialog open={Boolean(id)} onOpenChange={(o) => !o && close()}>
      <DialogContent size="lg" scrollable className="p-0 md:p-0">
        <DialogHeader icon={FileSearch} className="px-6 pt-6">
          <DialogTitle>{op ? `${OP_LABELS[op.opType] ?? op.opType}${op.folio ? ` ${op.folio}` : ""}` : "Movimiento"}</DialogTitle>
          <DialogDescription>{op ? `Caja ${op.device?.label ?? "sin nombre"} · movimiento ${op.seq}` : "Cargando…"}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          {op ? (
            <div className="space-y-4">
              <div>
                <Row label="Estado"><StateBadge state={op.state} /></Row>
                {op.reason ? <Row label="Motivo">{op.reason}</Row> : null}
                <Row label="Importe">{money(op.total)}</Row>
                <Row label="Fecha original">{when(op.localAt)}</Row>
                <Row label="Recibida">{when(op.receivedAt)}{op.channel === "RECOVERY" ? " (paquete de recuperación)" : ""}</Row>
                {op.appliedAt ? <Row label="Aplicada">{when(op.appliedAt)}</Row> : null}
                {op.device?.status && op.device.status !== "ACTIVE" ? <Row label="Dispositivo">Desconectado ({KIND_LABELS[op.device.revocationKind ?? "ADMINISTRATIVE"]}) el {when(op.device.revokedAt)}</Row> : null}
                {op.opType === "REFUND" || op.opType === "REFUND_RELEASE" ? <Row label="Venta original">{p.saleFolio ?? p.saleId}</Row> : null}
                {p.reason?.code ? <Row label="Motivo de devolución">{[p.reason.label, p.reason.text].filter(Boolean).join(": ")}</Row> : null}
                {p.approvedBy ? <Row label="Autorizó">{doc.approver?.name ?? `Supervisor ${p.approvedBy.slice(-6)}`} (distinto del cajero)</Row> : null}
                {p.lines?.length ? <Row label="Partidas">{p.lines.map((l) => `${l.quantity} x ${nameOf(l)}${l.disposition ? ` (${DISPOSITION_LABELS[l.disposition] ?? l.disposition}, ${money(l.amount)})` : ""}`).join(", ")}</Row> : null}
                {op.opType === "REFUND_RELEASE" ? <Row label="Devoluciones">{p.refundIds?.length ?? 0} devolución(es) declaradas por la caja antes de liberar</Row> : null}
                {op.dependsOn?.length ? <Row label="Depende de">{op.dependsOn.length} movimiento(s) anteriores</Row> : null}
                <Row label="Huella (detalle técnico)">{op.payloadHash?.slice(0, 16)}…</Row>
                {op.siblings?.length ? <Row label="Otras copias">{op.siblings.map((s) => `${STATE_LABELS[s.state]?.[0] ?? s.state} (${when(s.receivedAt)})`).join("; ")}</Row> : null}
              </div>
              <div>
                <h3 className="mb-1 text-sm font-semibold">Historial de decisiones</h3>
                {op.resolutions?.length ? (
                  <ul className="space-y-2">
                    {op.resolutions.map((r) => (
                      <li key={r.id} className="rounded-md border p-2 text-sm">
                        <div className="font-medium">{ACTION_LABELS[r.action] ?? r.action} · {r.actorName ?? "Usuario"} · {when(r.createdAt)}</div>
                        <div className="text-muted-foreground">{r.fromState === r.toState ? "" : `${STATE_LABELS[r.fromState]?.[0] ?? r.fromState} a ${STATE_LABELS[r.toState]?.[0] ?? r.toState}: `}{r.note}</div>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-muted-foreground">Sin decisiones registradas.</p>}
              </div>
              {canResolve && action ? (
                <div className="space-y-2 rounded-md border p-3">
                  <p className="text-sm">{ACTIONS[action][1]}</p>
                  <TextareaField label="Motivo de la decisión" required rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
                </div>
              ) : null}
            </div>
          ) : <p className="text-sm text-muted-foreground">{detail.isError ? "No se pudo cargar el movimiento." : "Cargando…"}</p>}
        </div>
        <DialogFooter className="border-t px-6 py-4">
          {canResolve && op && !action ? allowed.map((a) => <Button key={a} type="button" variant={a === "REJECT" ? "outline" : a === "NOTE" ? "ghost" : "default"} onClick={() => setAction(a)}>{ACTIONS[a][0]}</Button>) : null}
          {action ? (
            <>
              <Button type="button" variant="ghost" onClick={() => { setAction(null); setNote(""); }}>Cancelar</Button>
              <Button type="button" variant={action === "REJECT" ? "destructive" : "default"} disabled={note.trim().length < 3 || resolve.isPending} onClick={() => resolve.mutate()}>{ACTIONS[action][0]}</Button>
            </>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
