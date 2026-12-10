import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, ConfirmDialog, DataTable, ErrorState, PageHeader, SelectField } from "@runly/ui";
import { Ban } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { runly } from "../../../lib/runly";
import TerminalAuthorityPanel from "./TerminalAuthorityPanel.jsx";
import ReceiptProfilePanel from "./ReceiptProfilePanel.jsx";
import CommerceSyncPanel from "./CommerceSyncPanel.jsx";
import EdgeEstablishmentsPanel from "./EdgeEstablishmentsPanel.jsx";
import { KIND_LABELS } from "./commerceSyncShared.jsx";

const APP_LABELS = { "runly.pos": "Punto de venta", "runly.inventory": "Inventarios", "runly.attendance": "Asistencia", "runly.ledger": "Contabilidad", "runly.prototype": "Prototipo" };
const when = (v) => (v ? new Date(v).toLocaleString("es-MX") : "-");

// Offline devices of the company: who holds a signed grant, until when, and the revoke action. Provisioning is
// started on the device (it proves possession of its own key); this screen never shows keys, PINs or grants.
export default function DevicesScreen() {
  const { session, userProfile } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const permissions = userProfile?.permissions ?? [];
  const can = (key) => Boolean(userProfile?.isAdmin || permissions.includes(key));
  const queryClient = useQueryClient();
  const [target, setTarget] = useState(null);
  const [kind, setKind] = useState("ADMINISTRATIVE");

  const query = useQuery({
    queryKey: ["offline-devices", activeCompanyId],
    queryFn: () => runly.offlineDevices.list(token),
    enabled: Boolean(token && activeCompanyId && can("identity.devices.read")),
  });
  const revoke = useMutation({
    mutationFn: (device) => runly.offlineDevices.revoke(device.id, "Revocado desde Identidad", token, kind),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["offline-devices"] }); queryClient.invalidateQueries({ queryKey: ["pos-sync"] }); setTarget(null); toast.success("Dispositivo revocado. Las operaciones pendientes se conservan en el equipo."); },
    onError: () => toast.error("No se pudo revocar el dispositivo"),
  });

  const columns = useMemo(() => [
    { accessorKey: "label", header: "Dispositivo", cell: ({ row }) => <span className="font-medium">{row.original.label}</span> },
    { accessorKey: "appId", header: "Aplicacion", cell: ({ row }) => APP_LABELS[row.original.appId] ?? row.original.appId },
    { accessorKey: "status", header: "Estado", cell: ({ row }) => (row.original.status === "ACTIVE" ? <Badge variant="success">Activo</Badge> : <Badge variant="destructive">Revocado{row.original.revocationKind && row.original.revocationKind !== "ADMINISTRATIVE" ? `: ${KIND_LABELS[row.original.revocationKind]}` : ""}</Badge>) },
    { id: "validity", header: "Vigencia de la autorizacion", cell: ({ row }) => `${Math.round((row.original.policy?.deviceValidityMs ?? 0) / 86_400_000)} dias` },
    { id: "users", header: "Operadores", cell: ({ row }) => row.original.users?.length ?? 0 },
    { accessorKey: "lastRenewedAt", header: "Ultima renovacion", cell: ({ row }) => when(row.original.lastRenewedAt ?? row.original.createdAt) },
    { id: "actions", header: "", cell: ({ row }) => (can("identity.devices.revoke") && row.original.status === "ACTIVE" ? <Button type="button" variant="outline" size="sm" onClick={() => { setKind("ADMINISTRATIVE"); setTarget(row.original); }}><Ban className="mr-1 h-4 w-4" />Revocar</Button> : null) },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [userProfile]);

  if (!can("identity.devices.read")) return <ErrorState title="Sin permiso" description="No tienes permiso para ver los dispositivos offline." />;
  return (
    <div className="space-y-4">
      <PageHeader title="Dispositivos offline" description="Equipos con autorizacion firmada para operar sin conexion. Revocar impide nuevas operaciones; el trabajo pendiente del equipo se conserva y se puede recuperar." />
      {query.error?.code === "SCHEMA_INCOMPATIBLE" && (
        <ErrorState title="La instancia necesita actualizarse" description={`${query.error.message} Migraciones pendientes: ${(query.error.details?.missing ?? []).join(", ") || "sin detalle"}.`} />
      )}
      <DataTable columns={columns} data={query.data?.data ?? []} isLoading={query.isLoading} isError={query.isError} onRetry={query.refetch} emptyTitle="Sin dispositivos" emptyDescription="Los equipos se aprovisionan desde la propia aplicacion local con una cuenta administradora." getRowId={(d) => d.id} />
      <ConfirmDialog open={Boolean(target)} onOpenChange={(o) => !o && setTarget(null)} title="Revocar dispositivo" description={`El equipo "${target?.label ?? ""}" dejara de poder crear operaciones y de descargar datos. Lo que ya registro se conserva y debera conciliarse.`} confirmLabel="Revocar" loading={revoke.isPending} onConfirm={() => revoke.mutate(target)}>
        <SelectField label="Motivo de la revocacion" value={kind} onChange={setKind} options={Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label }))} hint={kind === "ADMINISTRATIVE" ? "Sus ventas anteriores a la revocacion se podran recuperar normalmente." : "Todo lo que el equipo entregue despues quedara en conciliacion para revision reforzada."} />
      </ConfirmDialog>
      <TerminalAuthorityPanel can={can} />
      <ReceiptProfilePanel can={can} />
      <CommerceSyncPanel can={can} />
      <EdgeEstablishmentsPanel can={can} />
    </div>
  );
}
