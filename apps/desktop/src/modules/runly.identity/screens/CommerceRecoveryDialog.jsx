import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, ConfirmDialog, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, TextareaField } from "@runly/ui";
import { Copy, LifeBuoy, Upload } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../../../auth/AuthProvider";
import { runly } from "../../../lib/runly";
import { KIND_LABELS, when } from "./commerceSyncShared.jsx";

const STATUS = { AUTHORIZED: ["Autorizada", "warning"], IMPORTED: ["Importada", "success"], CANCELLED: ["Cancelada", "secondary"] };
const MAX_FILE = 64 * 1024 * 1024;

// Supervised recovery of a revoked terminal: an administrator authorizes ONE package (72 h), the terminal seals its
// pending journal for that authorization, and the package arrives by network or as a file uploaded here. What it
// contains goes through the same import and reconciliation rules; nothing is accepted because it came by recovery.
export default function CommerceRecoveryDialog({ device, onClose }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const queryClient = useQueryClient();
  const fileRef = useRef(null);
  const [reason, setReason] = useState("");
  const [issued, setIssued] = useState(null);
  const [result, setResult] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const list = useQuery({ queryKey: ["pos-sync", "recoveries", device?.id], queryFn: () => runly.posCommercial.listRecoveries({ deviceId: device.id }, token), enabled: Boolean(device && token) });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["pos-sync"] });
  const fail = (e) => toast.error(e?.message ?? "No se pudo completar la operacion");

  const authorize = useMutation({ mutationFn: () => runly.posCommercial.authorizeRecovery({ deviceId: device.id, reason }, token), onSuccess: (r) => { setIssued(r.data); setReason(""); refresh(); }, onError: fail });
  const cancel = useMutation({ mutationFn: (id) => runly.posCommercial.cancelRecovery(id, token), onSuccess: () => { toast.success("Autorización cancelada"); setCancelling(null); refresh(); }, onError: fail });
  const upload = useMutation({
    mutationFn: async (file) => {
      if (file.size > MAX_FILE) throw new Error("El archivo es demasiado grande.");
      let pkg;
      try { pkg = JSON.parse(await file.text()); } catch { throw new Error("El archivo no es un paquete de recuperacion."); }
      if (pkg?.deviceId !== device.id) throw new Error("El paquete es de otra caja.");
      return runly.posCommercial.uploadRecoveryPackage(pkg.recoveryId, pkg, token);
    },
    onSuccess: (r) => { setResult(r.data); refresh(); },
    onError: fail,
  });

  const close = () => { setIssued(null); setResult(null); setReason(""); onClose(); };
  const copy = () => navigator.clipboard.writeText(issued.token).then(() => toast.success("Autorización copiada"), () => toast.error("No se pudo copiar"));
  const rows = list.data?.data ?? [];
  const b = result?.summary?.byState ?? {};

  return (
    <Dialog open={Boolean(device)} onOpenChange={(o) => !o && close()}>
      <DialogContent size="lg" scrollable className="p-0 md:p-0">
        <DialogHeader icon={LifeBuoy} className="px-6 pt-6">
          <DialogTitle>Recuperar ventas de una caja desconectada</DialogTitle>
          <DialogDescription>{device ? `${device.terminalName ?? device.label} · motivo: ${KIND_LABELS[device.revocationKind ?? "ADMINISTRATIVE"].toLowerCase()}` : ""}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4 text-sm">
          <p className="text-muted-foreground">
            {device?.revocationKind === "ADMINISTRATIVE" || !device?.revocationKind
              ? "Lo registrado antes de desconectarla se importa normalmente; lo posterior queda por revisar."
              : "Por el motivo de la desconexión, todo lo que se recupere queda por revisar."}
          </p>
          {issued ? (
            <div className="space-y-2 rounded-md border p-3">
              <p className="font-medium">Autorización emitida (vence {when(issued.expiresAt)})</p>
              <p className="text-muted-foreground">Pégala en la caja, en el recuadro de recuperación. Solo sirve para esta caja y para un paquete.</p>
              <TextareaField label="Autorización" rows={4} readOnly value={issued.token} />
              <Button type="button" variant="outline" size="sm" onClick={copy}><Copy className="mr-1 h-4 w-4" />Copiar</Button>
            </div>
          ) : (
            <TextareaField label="Motivo de la recuperación" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} hint="Queda en el historial de la caja." />
          )}
          {result ? (
            <div className="rounded-md border p-3">
              <p className="font-medium">{result.replayed ? "Paquete ya recibido antes: mismas respuestas" : "Paquete importado"}: {result.summary?.ops ?? 0} operaciones</p>
              <p className="text-muted-foreground">En orden {(b.APPLIED ?? 0) + (b.DUPLICATE ?? 0)} · por revisar {b.RECONCILE ?? 0} · en espera {b.WAITING_DEPENDENCY ?? 0} · rechazadas {(b.REJECTED_INTEGRITY ?? 0) + (b.REJECTED_AUTH ?? 0)}</p>
            </div>
          ) : null}
          <div>
            <h3 className="mb-1 font-semibold">Autorizaciones</h3>
            {rows.length ? (
              <ul className="space-y-2">
                {rows.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2">
                    <div>
                      <Badge variant={STATUS[r.status]?.[1] ?? "secondary"}>{STATUS[r.status]?.[0] ?? r.status}</Badge>
                      <span className="ml-2">{when(r.createdAt)}{r.status === "AUTHORIZED" ? ` · vence ${when(r.expiresAt)}` : ""}{r.receivedOps != null ? ` · ${r.receivedOps} operaciones` : ""}</span>
                      <div className="text-muted-foreground">{r.reason}</div>
                    </div>
                    {r.status === "AUTHORIZED" ? <Button type="button" variant="ghost" size="sm" onClick={() => setCancelling(r)}>Cancelar</Button> : null}
                  </li>
                ))}
              </ul>
            ) : <p className="text-muted-foreground">{list.isLoading ? "Cargando..." : "Sin autorizaciones."}</p>}
          </div>
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload.mutate(f); }} />
        </div>
        <DialogFooter className="border-t px-6 py-4">
          <Button type="button" variant="outline" disabled={upload.isPending} onClick={() => fileRef.current?.click()}><Upload className="mr-1 h-4 w-4" />{upload.isPending ? "Importando..." : "Subir paquete"}</Button>
          {!issued ? <Button type="button" disabled={reason.trim().length < 3 || authorize.isPending} onClick={() => authorize.mutate()}>Autorizar recuperación</Button> : <Button type="button" onClick={close}>Listo</Button>}
        </DialogFooter>
        <ConfirmDialog open={Boolean(cancelling)} onOpenChange={(o) => !o && setCancelling(null)} title="Cancelar autorización" description="La caja ya no podrá entregar un paquete con esta autorización. Si ya armó uno, necesitará una nueva." confirmLabel="Cancelar autorización" loading={cancel.isPending} onConfirm={() => cancel.mutate(cancelling.id)} />
      </DialogContent>
    </Dialog>
  );
}
