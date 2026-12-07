import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { DataTable, EmptyState, ErrorState, SectionCard, SegmentedControl, Skeleton, StatStrip } from "@runly/ui";
import { BarChart3, Wallet } from "lucide-react";
import { toLocalIso } from "@runly/core";
import { runly } from "../../../../lib/runly.js";
import { usd } from "./useAiAdmin.js";

const DAY_MS = 86_400_000;
function rangeOf(preset) {
  const today = new Date();
  if (preset === "last7") return { from: toLocalIso(new Date(today.getTime() - 6 * DAY_MS)), to: toLocalIso(today) };
  if (preset === "last30") return { from: toLocalIso(new Date(today.getTime() - 29 * DAY_MS)), to: toLocalIso(today) };
  if (preset === "previous") {
    const first = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const last = new Date(today.getFullYear(), today.getMonth(), 0);
    return { from: toLocalIso(first), to: toLocalIso(last) };
  }
  return {};
}
const n = (v) => (v == null ? "desconocido" : Number(v).toLocaleString("es-MX"));
const ms = (v) => (v == null ? "—" : `${(v / 1000).toLocaleString("es-MX", { maximumFractionDigits: 1 })} s`);
const groupColumns = (label) => [
  { accessorKey: "key", header: label },
  { accessorKey: "operations", header: "Operaciones" },
  { id: "cost", header: "Costo", cell: ({ row }) => usd(row.original.costUsd) },
  { id: "tokens", header: "Tokens (entrada / salida)", cell: ({ row }) => `${n(row.original.inputTokens)} / ${n(row.original.outputTokens)}` },
  { accessorKey: "failures", header: "Fallas" },
];
const providerColumns = [
  { accessorKey: "key", header: "Proveedor" },
  { accessorKey: "requests", header: "Solicitudes" },
  { id: "tokens", header: "Tokens (entrada / salida)", cell: ({ row }) => `${n(row.original.inputTokens)} / ${n(row.original.outputTokens)}` },
  { accessorKey: "errors", header: "Errores" },
  { id: "lat", header: "Latencia media", cell: ({ row }) => ms(row.original.latencyAvgMs) },
];

// Usage of the instance: budget of the current period and the chosen range. Empty ranges show no invented figures.
export function AiUsagePanel({ token }) {
  const [preset, setPreset] = useState("month");
  const range = rangeOf(preset);
  const query = useQuery({ queryKey: ["ai-admin-usage", preset], queryFn: () => runly.aiAdmin.usage(range, token), enabled: Boolean(token) });
  if (query.isError) return <ErrorState description={query.error?.message || "No se pudo cargar el consumo."} onRetry={() => query.refetch()} />;
  const d = query.data;
  const b = d?.budget;
  const empty = d && d.spend.operations === 0 && d.runs.requests === 0;
  return (
    <div className="space-y-4">
      <SegmentedControl ariaLabel="Periodo" value={preset} onChange={setPreset} variant="subtle"
        options={[{ value: "month", label: "Este mes" }, { value: "previous", label: "Mes anterior" }, { value: "last7", label: "7 días" }, { value: "last30", label: "30 días" }]} />
      {!d ? <Skeleton className="h-64 w-full rounded-md" /> : (
        <>
          <SectionCard title={`Presupuesto del periodo ${b.period}`} icon={Wallet} description="Importes de Runly (estimados con precios del catálogo, o reportados y conciliados por el Gateway). El saldo real de tu cuenta del Gateway se consulta con Probar conexión.">
            <StatStrip items={[
              { key: "limit", label: "Presupuesto", value: b.limitUsd ? usd(b.limitUsd) : "Sin presupuesto" },
              { key: "used", label: "Comprometido", value: usd(b.committedUsd) },
              { key: "reserved", label: "Reservado en curso", value: usd(b.reservedUsd) },
              { key: "pending", label: "Pendiente de conciliar", value: usd(b.pendingUsd) },
              { key: "uncertain", label: "Incierto", value: usd(b.uncertainUsd) },
              { key: "available", label: "Disponible", value: b.availableUsd == null ? "—" : usd(b.availableUsd) },
            ]} />
          </SectionCard>
          {empty ? (
            <EmptyState icon={BarChart3} title="Sin consumo en este periodo" description="Cuando MirAI u otra función use IA generativa, aquí verás solicitudes, tokens y costos." />
          ) : (
            <>
              <SectionCard title={`Del ${d.range.from} al ${d.range.to}`} icon={BarChart3}>
                <div className="space-y-4">
                  <StatStrip items={[
                    { key: "req", label: "Solicitudes de MirAI", value: n(d.runs.requests) },
                    { key: "ops", label: "Operaciones pagadas", value: n(d.spend.operations) },
                    { key: "cost", label: "Costo en el Gateway", value: usd(d.spend.costUsd) },
                    { key: "tok", label: "Tokens reportados", value: d.runs.inputTokens == null ? "desconocido" : `${n(d.runs.inputTokens)} / ${n(d.runs.outputTokens)}` },
                    { key: "err", label: "Errores / respaldos", value: `${d.runs.errors} / ${d.runs.fallbacks}` },
                    { key: "lat", label: "Latencia (media / p95)", value: `${ms(d.runs.latencyAvgMs)} / ${ms(d.runs.latencyP95Ms)}` },
                  ]} />
                  <div className="h-56" aria-label="Costo por día">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={d.daily.map((x) => ({ day: x.day.slice(5), costo: Number(x.costUsd), solicitudes: x.requests }))}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                        <XAxis dataKey="day" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} />
                        <YAxis tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} width={48} />
                        <Tooltip formatter={(v, k) => (k === "costo" ? usd(v) : v)} contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 6 }} />
                        <Bar dataKey="costo" fill="var(--brand-primary)" radius={[3, 3, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </SectionCard>
              <SectionCard title="Por proveedor (MirAI)"><DataTable columns={providerColumns} data={d.byProvider} getRowId={(r) => r.key} emptyTitle="Sin solicitudes" /></SectionCard>
              <SectionCard title="Gateway por modelo"><DataTable columns={groupColumns("Modelo")} data={d.byModel} getRowId={(r) => r.key} emptyTitle="Sin consumo pagado" /></SectionCard>
              <SectionCard title="Gateway por funcionalidad"><DataTable columns={groupColumns("Funcionalidad")} data={d.byFeature} getRowId={(r) => r.key} emptyTitle="Sin consumo pagado" /></SectionCard>
            </>
          )}
        </>
      )}
    </div>
  );
}
