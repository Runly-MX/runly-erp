import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  Button, ComboboxField, DateRangeFilter, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, ErrorState, Skeleton, cn,
} from "@runly/ui";
import { BookOpen, Download, FileSpreadsheet, FileText, LogIn, Route } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../../../../auth/AuthProvider";
import { runly } from "../../../../lib/runly";
import { saveBlob } from "../../../runly.attendance/lib/attendanceRequest.js";
import { ChartTooltip, VIZ_VARS } from "../../../runly.inventory/components/dashboard/dashboard-theme.jsx";
import { useLedgerLink, useLogOptions, useLogPermissions, useLogSummary } from "../../hooks/useFleetLog.js";
import { driverColors, formatDuration, formatKm, formatLiters, formatMoment, formatMoney, formatYield } from "../../lib/fleet-log.js";
import { FinishTripDialog } from "./FinishTripDialog.jsx";
import { LedgerLinkDialog } from "./LedgerLinkDialog.jsx";
import { LogEntries } from "./LogEntries.jsx";
import { RoadStrip } from "./RoadStrip.jsx";

const BASE = "/app/m/runly.fleet";
const RANGE = { key: "period", label: "Periodo", fromKey: "from", toKey: "to" };
const VISIBLE_ROADS = 6;
// Same height as the period button beside it.
const FILTER_FIELD = { className: "sm:w-56", triggerClassName: "sm:h-9" };

function DownloadMenu({ filters }) {
  const token = useAuth().session?.access_token;
  const [busy, setBusy] = useState(false);
  async function download(format) {
    setBusy(true);
    try {
      saveBlob(await runly.fleet.log.export({ ...filters, format }, token), `bitacora-${filters.from}-${filters.to}.${format}`);
    } catch (err) {
      toast.error(err?.message || "No se pudo generar el reporte.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" disabled={busy}><Download className="mr-2 h-4 w-4" />{busy ? "Generando..." : "Descargar"}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => download("pdf")}><FileText />Reporte en PDF</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => download("xlsx")}><FileSpreadsheet />Datos en Excel</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function InUseNow({ vehicles, canFinish, onFinish }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <section className="surface-card rounded-2xl p-5">
      <h2 className="text-[15px] font-semibold tracking-tight">En uso ahora</h2>
      <ul className={cn("mt-2 grid grid-cols-1 gap-x-8", vehicles.length > 1 && "md:grid-cols-2")}>
        {vehicles.map((v) => (
          <li key={v.id} className="flex min-h-16 items-center gap-3 border-t border-[hsl(var(--border))] py-3 max-md:first:border-t-0 md:[&:nth-child(-n+2)]:border-t-0">
            <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true"><span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{v.plate} con {v.open_trip.driver_name}</p>
              <p className="text-xs text-[hsl(var(--muted-foreground))]">
                Desde hace {formatDuration((now - new Date(v.open_trip.occurred_at)) / 60_000)}{v.open_trip.destination ? `, a ${v.open_trip.destination}` : ""}
              </p>
            </div>
            {canFinish ? (
              <Button size="sm" variant="outline" onClick={() => onFinish({ ...v.open_trip, plate: v.plate })}><LogIn className="mr-2 h-4 w-4" />Recibir</Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Totals({ facts }) {
  return (
    <dl className="surface-card grid grid-cols-2 gap-x-6 gap-y-5 rounded-2xl p-5 lg:grid-flow-col lg:grid-cols-none lg:auto-cols-fr">
      {facts.map(({ label, value, note }) => (
        <div key={label} className="min-w-0">
          <dt className="text-sm text-[hsl(var(--muted-foreground))]">{label}</dt>
          <dd className="mt-0.5 truncate text-xl font-semibold tabular-nums tracking-tight sm:text-2xl">{value}</dd>
          {note ? <dd className="text-xs text-[hsl(var(--muted-foreground))]">{note}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

// One bar per measured stretch against the average of the period.
function Consumption({ stretches, average }) {
  const rows = stretches.map((s) => ({ ...s, label: formatMoment(s.occurredAt).split(",")[0], value: Number(s.kmPerLiter.toFixed(1)) }));
  return (
    <section className="surface-card rounded-2xl p-5">
      <h2 className="text-[15px] font-semibold tracking-tight">Rendimiento por tanque</h2>
      <p className="text-sm text-[hsl(var(--muted-foreground))]">La línea es el promedio del periodo, {formatYield(average)}. En ámbar, los tanques que rindieron menos de lo normal.</p>
      <div className="mt-4 h-52" role="img" aria-label={`Kilómetros por litro de ${rows.length} tanques, promedio ${formatYield(average)}`}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 1, height: 1 }}>
          <BarChart data={rows} margin={{ top: 18, right: 4, bottom: 0, left: -20 }}>
            <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} />
            <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} />
            <Tooltip cursor={{ fill: "hsl(var(--muted) / 0.4)" }} content={<ChartTooltip formatter={(v, p) => `${v} km/L en ${formatKm(p.payload.km)}`} />} />
            <ReferenceLine y={average} stroke="hsl(var(--foreground))" strokeOpacity={0.5} />
            <Bar dataKey="value" name="Rindió" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false}>
              {rows.map((r) => <Cell key={r.entryId} fill={r.high ? "#f59e0b" : "var(--viz-1)"} />)}
              {rows.length <= 12 ? <LabelList dataKey="value" position="top" fontSize={11} fill="hsl(var(--foreground))" /> : null}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

// Body of the logbook: the whole fleet on its screen, one unit inside its record.
export function LogbookPanel({ vehicleId = null, initialRange, onEdit }) {
  const navigate = useNavigate();
  const can = useLogPermissions();
  const [range, setRange] = useState(initialRange);
  const [pickedVehicle, setPickedVehicle] = useState(null);
  const [driverId, setDriverId] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [finishing, setFinishing] = useState(null);
  const [linking, setLinking] = useState(false);
  const ledger = useLedgerLink(can.update && can.ledger);
  const canLink = can.update && can.ledger && ledger.data?.available;

  const period = { from: range.from || initialRange.from, to: range.to || initialRange.to };
  const unit = vehicleId ?? pickedVehicle;
  const scope = { ...period, ...(unit ? { vehicle_id: unit } : {}) };
  const filters = { ...scope, ...(driverId ? { driver_id: driverId } : {}) };

  const options = useLogOptions();
  const summary = useLogSummary(scope);
  const data = summary.data;
  const colors = useMemo(() => driverColors(data?.drivers ?? [], options.data?.drivers), [data?.drivers, options.data?.drivers]);
  const driver = driverId ? data?.drivers.find((d) => d.driverId === driverId) : null;
  const inUse = (options.data?.vehicles ?? []).filter((v) => v.open_trip && (!unit || v.id === unit));
  const vehicles = (data?.vehicles ?? []).filter((v) => !driverId || v.pieces.some((p) => p.driverId === driverId) || v.fuel.some((f) => f.driverId === driverId));
  const shown = showAll ? vehicles : vehicles.slice(0, VISIBLE_ROADS);

  // From a mark on the road to its entry; the dialog needs the full row.
  const token = useAuth().session?.access_token;
  async function openEntry(entryId) {
    if (!can.update) return;
    try {
      onEdit((await runly.fleet.log.get(entryId, token)).data);
    } catch (err) {
      toast.error(err?.message || "No se pudo abrir el registro.");
    }
  }

  const facts = driverId
    ? [
      { label: "Recorrido", value: formatKm(driver?.km ?? 0) },
      { label: "Viajes", value: driver?.trips ?? 0 },
      { label: "Tiempo en uso", value: formatDuration(driver?.minutes ?? 0) },
      { label: "Cargó", value: formatLiters(driver?.liters ?? 0) },
      { label: "Gasto en combustible", value: formatMoney(driver?.cost ?? 0) },
    ]
    : data ? [
      { label: "Recorrido", value: formatKm(data.totals.km) },
      { label: "Rendimiento", value: data.totals.kmPerLiter ? formatYield(data.totals.kmPerLiter) : "Sin medir", note: data.totals.kmPerLiter ? null : "Faltan dos tanques llenos" },
      { label: "Combustible por km", value: data.totals.costPerKm ? formatMoney(data.totals.costPerKm) : "Sin medir" },
      { label: "Gasto en combustible", value: formatMoney(data.totals.cost), note: data.totals.liters ? formatLiters(data.totals.liters) : null },
      { label: "Sin viaje registrado", value: formatKm(data.totals.untrackedKm) },
    ] : [];

  return (
    <div className={cn("min-w-0 space-y-5", VIZ_VARS)}>
      {inUse.length ? <InUseNow vehicles={inUse} canFinish={can.create} onFinish={setFinishing} /> : null}

      <div className="flex flex-wrap items-center gap-2 max-sm:flex-col max-sm:items-stretch">
        <DateRangeFilter filter={RANGE} value={period} onChange={(next) => setRange({ from: next.from, to: next.to })} />
        {vehicleId ? null : (
          <ComboboxField
            {...FILTER_FIELD} clearable value={pickedVehicle} onChange={(id) => setPickedVehicle(id || null)} placeholder="Todos los vehículos"
            options={(options.data?.vehicles ?? []).map((v) => ({ value: v.id, label: [v.plate, v.model].filter(Boolean).join(" ") }))}
          />
        )}
        <ComboboxField
          {...FILTER_FIELD} clearable value={driverId} onChange={(id) => setDriverId(id || null)} placeholder="Todos los choferes"
          options={(options.data?.drivers ?? []).map((d) => ({ value: d.id, label: d.name }))}
        />
        <div className="flex gap-2 sm:ml-auto max-sm:flex-col max-sm:[&>button]:w-full">
          {canLink ? <Button variant="outline" onClick={() => setLinking(true)}><BookOpen className="mr-2 h-4 w-4" />Ledger</Button> : null}
          <DownloadMenu filters={filters} />
        </div>
      </div>

      {summary.isError ? (
        <ErrorState title="No se pudo cargar la bitácora" description={summary.error?.message || "Revisa tu conexión y vuelve a intentar."} onRetry={summary.refetch} />
      ) : summary.isLoading ? (
        <><Skeleton className="h-24 rounded-2xl" /><Skeleton className="h-56 rounded-2xl" /></>
      ) : (
        <>
          <Totals facts={facts} />
          <section className="surface-card min-w-0 rounded-2xl p-5">
            <header className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-semibold tracking-tight">Recorrido por kilómetro</h2>
                <p className="text-sm text-[hsl(var(--muted-foreground))]">Cada color es un chofer. Lo rayado son kilómetros sin viaje registrado.</p>
              </div>
              {data.drivers.length ? (
                <ul className="flex max-w-full flex-wrap gap-1">
                  {data.drivers.map((d) => (
                    <li key={d.driverId}>
                      <button
                        type="button" aria-pressed={driverId === d.driverId} onClick={() => setDriverId(driverId === d.driverId ? null : d.driverId)}
                        className={cn(
                          "flex min-h-9 items-center gap-2 rounded-md px-2.5 text-sm transition-colors hover:bg-[hsl(var(--muted))]/60 pointer-coarse:min-h-11",
                          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]",
                          driverId === d.driverId && "bg-[hsl(var(--muted))]", driverId && driverId !== d.driverId && "opacity-60",
                        )}
                      >
                        <span className="h-3 w-3 rounded-[3px]" style={{ backgroundColor: colors.get(d.driverId) }} aria-hidden="true" />
                        {d.name}
                        <span className="tabular-nums text-[hsl(var(--muted-foreground))]">{formatKm(d.km)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </header>

            {vehicles.length ? (
              <ul className="mt-4 divide-y divide-[hsl(var(--border))]">
                {shown.map((v) => (
                  <li key={v.vehicleId} className="min-w-0 py-4 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                      {vehicleId ? null : (
                        <button type="button" onClick={() => navigate(`${BASE}/vehicles/${v.vehicleId}`)} className="rounded-sm text-base font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]">{v.plate}</button>
                      )}
                      <span className="text-sm tabular-nums">{formatKm(v.km)}</span>
                      {v.kmPerLiter ? <span className="text-sm tabular-nums">{formatYield(v.kmPerLiter)}</span> : null}
                      {v.costPerKm ? <span className="text-sm tabular-nums">{formatMoney(v.costPerKm)} por km</span> : null}
                      {v.untrackedKm ? <span className="text-sm tabular-nums text-[hsl(var(--muted-foreground))]">{formatKm(v.untrackedKm)} sin viaje</span> : null}
                    </div>
                    <div className="mt-2">
                      <RoadStrip
                        vehicle={v} colors={colors} drivers={data.drivers} driverId={driverId}
                        onOpenEntry={openEntry} onOpenReport={(id) => navigate(`${BASE}/reports/${id}`)}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState icon={Route} title="Sin recorridos en este periodo" description="Registra una carga o da salida a un vehículo para empezar su bitácora." />
            )}
            {vehicles.length > VISIBLE_ROADS ? (
              <Button variant="ghost" className="mt-3" onClick={() => setShowAll((v) => !v)}>{showAll ? "Ver menos" : `Ver los ${vehicles.length} vehículos`}</Button>
            ) : null}
          </section>
          {unit && vehicles[0]?.stretches.length ? <Consumption stretches={vehicles[0].stretches} average={vehicles[0].kmPerLiter} /> : null}
        </>
      )}

      <LogEntries filters={filters} showVehicle={!unit} onEdit={onEdit} />
      {canLink ? <LedgerLinkDialog open={linking} onOpenChange={setLinking} link={ledger.data} /> : null}
      <FinishTripDialog trip={finishing} onOpenChange={(next) => { if (!next) setFinishing(null); }} />
    </div>
  );
}
