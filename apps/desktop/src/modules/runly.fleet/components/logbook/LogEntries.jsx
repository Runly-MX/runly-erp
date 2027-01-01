import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  Button, ConfirmDialog, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuTrigger, EmptyState, ErrorState, PageFooter, SegmentedControl, Skeleton, cn, fetchFileAssetUrl,
} from "@runly/ui";
import { BookOpen, Fuel, Gauge, KeyRound, MoreHorizontal, Pencil, Receipt, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../../../../auth/AuthProvider";
import { useActiveCompany } from "../../../../company/ActiveCompanyProvider";
import { getApiUrl } from "../../../../lib/runtimeConfig.js";
import { useLogEntries, useLogPermissions, useRemoveLogEntry } from "../../hooks/useFleetLog.js";
import { LOG_KINDS, formatKm, formatLiters, formatMoment, formatMoney } from "../../lib/fleet-log.js";

const ICONS = { fuel: Fuel, trip: KeyRound, reading: Gauge, replacement: Gauge };
const KIND_FILTER = [{ value: "", label: "Todo" }, { value: "fuel", label: "Cargas" }, { value: "trip", label: "Viajes" }, { value: "reading", label: "Lecturas" }];
const PAGE_SIZE = 10;

function ReceiptDialog({ entry, onClose }) {
  const { session } = useAuth();
  const { activeCompanyId } = useActiveCompany();
  const fileId = entry?.receipt_file_asset_id;
  const { data: url, isLoading } = useQuery({
    queryKey: ["fleet", "log", "receipt", fileId],
    queryFn: () => fetchFileAssetUrl({ apiBaseUrl: getApiUrl(), token: session?.access_token, companyId: activeCompanyId, fileId, signedUrlPath: "/files/:id/signed-url" }),
    enabled: Boolean(fileId),
  });
  return (
    <Dialog open={Boolean(entry)} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent size="lg" scrollable>
        <DialogHeader icon={Receipt}>
          <DialogTitle>Ticket de {entry?.plate}</DialogTitle>
          <DialogDescription>{entry ? formatMoment(entry.occurred_at) : ""}</DialogDescription>
        </DialogHeader>
        {isLoading ? <Skeleton className="h-80 w-full rounded-lg" /> : url
          ? <img src={url} alt={`Ticket de la carga de ${entry?.plate}`} className="mx-auto max-h-[70dvh] rounded-lg object-contain" />
          : <p className="text-sm text-[hsl(var(--muted-foreground))]">No se pudo abrir la foto. Puede que no tengas permiso para ver los archivos del vehículo.</p>}
      </DialogContent>
    </Dialog>
  );
}

function describe(entry) {
  if (entry.kind === "fuel") {
    return {
      main: formatLiters(entry.liters), side: entry.total_cost === null ? null : formatMoney(entry.total_cost),
      detail: [entry.full_tank ? null : "Carga parcial", entry.station].filter(Boolean).join(", "),
    };
  }
  if (entry.kind === "trip") {
    return { main: entry.ended_at ? formatKm(entry.end_odometer_km - entry.odometer_km) : "En uso", side: null, detail: entry.destination };
  }
  if (entry.kind === "replacement") {
    return { main: formatKm(entry.new_odometer_km), side: null, detail: `El anterior quedó en ${formatKm(entry.odometer_km)}` };
  }
  return { main: formatKm(entry.odometer_km), side: null, detail: entry.notes };
}

// The same data as the road, as a list: every entry with its actions.
export function LogEntries({ filters, showVehicle = true, onEdit }) {
  const can = useLogPermissions();
  const { userProfile } = useAuth();
  const navigate = useNavigate();
  const canLedger = Boolean(userProfile?.isAdmin || userProfile?.permissions?.includes("ledger.transactions.read"));
  const remove = useRemoveLogEntry();
  const [kind, setKind] = useState("");
  const [deleting, setDeleting] = useState(null);
  const [receipt, setReceipt] = useState(null);
  // The page belongs to one set of filters: changing any goes back to the first.
  const scope = JSON.stringify([filters, kind]);
  const [paging, setPaging] = useState({ scope, page: 0 });
  const page = paging.scope === scope ? paging.page : 0;
  const goTo = (next) => setPaging({ scope, page: next });

  const query = useLogEntries({ ...filters, ...(kind ? { kind } : {}), page: page + 1, pageSize: PAGE_SIZE });
  const rows = query.data?.data ?? [];
  const total = query.data?.pagination?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  async function confirmRemove() {
    try {
      await remove.mutateAsync(deleting.id);
      toast.success("Registro eliminado");
      setDeleting(null);
    } catch (err) {
      toast.error(err?.message || "No se pudo eliminar el registro.");
    }
  }

  return (
    <section className="surface-card min-w-0 rounded-2xl p-5">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold tracking-tight">Registros</h2>
        <SegmentedControl ariaLabel="Tipo de registro" layout="scroll" options={KIND_FILTER} value={kind} onChange={setKind} />
      </header>
      {query.isError ? (
        <ErrorState title="No se pudieron cargar los registros" description="Revisa tu conexión y vuelve a intentar." onRetry={query.refetch} />
      ) : query.isLoading ? (
        <div className="space-y-2">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-14 rounded-lg" />)}</div>
      ) : !rows.length ? (
        <EmptyState icon={Gauge} title="Sin registros en este periodo" description="Cambia el periodo o los filtros, o registra una carga o una salida." />
      ) : (
        <ul className="divide-y divide-[hsl(var(--border))]">
          {rows.map((entry) => {
            const Icon = ICONS[entry.kind];
            const { main, side, detail } = describe(entry);
            const inLedger = canLedger && Boolean(entry.ledger_account_id);
            const actions = can.update || can.remove || entry.receipt_file_asset_id || inLedger;
            return (
              <li key={entry.id} className="flex min-h-16 items-center gap-3 py-2.5">
                <span className="media-placeholder flex h-10 w-10 shrink-0 items-center justify-center rounded-lg"><Icon className="h-4 w-4" aria-hidden="true" /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium sm:truncate">
                    {showVehicle ? `${entry.plate}, ${LOG_KINDS[entry.kind].toLowerCase()}` : LOG_KINDS[entry.kind]}
                    {entry.driver_name ? <span className="font-normal text-[hsl(var(--muted-foreground))]"> de {entry.driver_name}</span> : null}
                  </p>
                  <p className="text-xs text-[hsl(var(--muted-foreground))] sm:truncate">
                    {formatMoment(entry.occurred_at)}{entry.kind === "replacement" ? "" : ` en el km ${entry.odometer_km.toLocaleString("es-MX")}`}{detail ? `. ${detail}` : ""}
                    {entry.over_tank ? <span className="text-amber-700 dark:text-amber-400">. Más litros que el tanque</span> : null}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className={cn("text-sm font-semibold tabular-nums", entry.kind === "trip" && !entry.ended_at && "text-emerald-700 dark:text-emerald-400")}>{main}</p>
                  {side ? <p className="text-xs tabular-nums text-[hsl(var(--muted-foreground))]">{side}</p> : null}
                </div>
                {actions ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label={`Acciones del registro de ${entry.plate}`}><MoreHorizontal className="h-4 w-4" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {entry.receipt_file_asset_id ? <DropdownMenuItem onSelect={() => setReceipt(entry)}><Receipt />Ver ticket</DropdownMenuItem> : null}
                      {inLedger ? <DropdownMenuItem onSelect={() => navigate(`/app/m/runly.ledger/accounts/${entry.ledger_account_id}`)}><BookOpen />Ver en Ledger</DropdownMenuItem> : null}
                      {can.update ? <DropdownMenuItem onSelect={() => onEdit(entry)}><Pencil />Corregir</DropdownMenuItem> : null}
                      {can.remove ? <DropdownMenuItem onSelect={() => setDeleting(entry)}><Trash2 />Eliminar</DropdownMenuItem> : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {total > PAGE_SIZE ? (
        <PageFooter
          total={total} pageIndex={page} pageCount={pageCount} pageSize={PAGE_SIZE} canPrevious={page > 0} canNext={page + 1 < pageCount}
          onPrevious={() => goTo(page - 1)} onNext={() => goTo(page + 1)} onPageChange={goTo}
        />
      ) : null}
      <ReceiptDialog entry={receipt} onClose={() => setReceipt(null)} />
      <ConfirmDialog
        open={Boolean(deleting)} onOpenChange={(next) => { if (!next) setDeleting(null); }} title="Eliminar registro" confirmLabel="Eliminar" loading={remove.isPending}
        description={deleting ? `Se quitará de la bitácora de ${deleting.plate} y se recalcularán sus kilómetros y su rendimiento.` : ""} onConfirm={confirmRemove}
      />
    </section>
  );
}
