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

const SOURCE = { instance: "Instancia", inherit: "Heredada", custom: "Propia" };
const STATUS = { reserved: "Reservada", settled: "Cerrada", uncertain: "Incierta", released: "Sin cargo" };
const companyColumns = [
  { id: "company", header: "Empresa", cell: ({ row }) => row.original.name ?? "—" },
  { id: "keys", header: "Credencial", cell: ({ row }) => (row.original.credentialScope === "company" ? "Propia de la empresa" : "Compartida") },
  { accessorKey: "operations", header: "Operaciones" },
  { id: "cost", header: "Costo", cell: ({ row }) => usd(row.original.costUsd) },
  { id: "unc", header: "Incierto", cell: ({ row }) => usd(row.original.uncertainUsd) },
  { accessorKey: "failures", header: "Fallas" },
];
const recentColumns = (withCompany) => [
  { id: "at", header: "Fecha", cell: ({ row }) => new Date(row.original.at).toLocaleString("es-MX") },
  ...(withCompany ? [{ id: "co", header: "Empresa", cell: ({ row }) => row.original.companyId?.slice(0, 8) ?? "—" }] : []),
  { id: "route", header: "Proveedor / modelo", cell: ({ row }) => `${row.original.gateway ?? row.original.provider} · ${row.original.model}` },
  { id: "src", header: "Configuración", cell: ({ row }) => `${SOURCE[row.original.configSource] ?? row.original.configSource} · ${row.original.credentialScope === "company" ? "presupuesto propio" : "presupuesto compartido"}` },
  { id: "cred", header: "Credencial", cell: ({ row }) => row.original.credentialId?.slice(0, 8) ?? "entorno" },
  { id: "cost", header: "Costo", cell: ({ row }) => usd(row.original.costUsd) },
  { id: "st", header: "Estado", cell: ({ row }) => `${STATUS[row.original.status] ?? row.original.status}${row.original.reconciled ? " · conciliada" : ""}` },
];

// Usage of the instance: budget of the current period and the chosen range. Empty ranges show no invented figures.
// load: usage fetcher (instance by default, or the company's own).
export function AiUsagePanel({ token, load = (r, t) => runly.aiAdmin.usage(r, t), scope = "instance", scopeKey=[] }) {
  const [preset, setPreset] = useState("month");
  const range = rangeOf(preset);
  const query = useQuery({ queryKey: ["ai-admin-usage", scope,...scopeKey, preset], queryFn: () => load(range, token), enabled: Boolean(token),gcTime:0,staleTime:0,retry:false });
  if (query.isError) return <ErrorState description={query.error?.message || "No se pudo cargar el consumo."} onRetry={() => query.refetch()} />;
  const d = query.data;
  const b = d?.budget;
  const empty = d && d.spend.operations === 0 && d.runs.requests === 0;
  return (
    <div className="space-y-4">
      <SegmentedControl layout="scroll" ariaLabel="Periodo" value={preset} onChange={setPreset} variant="subtle"
        options={[{ value: "month", label: "Este mes" }, { value: "previous", label: "Mes anterior" }, { value: "last7", label: "7 días" }, { value: "last30", label: "30 días" }]} />
      {!d ? <Skeleton className="h-64 w-full rounded-md" /> : (
        <>
          <SectionCard title={b.period ? `Presupuesto del periodo ${b.period}` : "Presupuesto"} icon={Wallet} description={scope === "company" ? "Importes de Runly para esta empresa: su presupuesto propio, o la cuota que la instancia le asignó del presupuesto compartido. El saldo real de tu cuenta se consulta con Probar conexión." : "Importes de Runly del presupuesto compartido de la instancia (estimados con precios del catálogo, o reportados y conciliados por el Gateway). Las empresas con clave propia llevan su propio presupuesto. El saldo real de tu cuenta del Gateway se consulta con Probar conexión."}>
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
              <SectionCard title="Por proveedor (MirAI)"><DataTable mobileCards columns={providerColumns} data={d.byProvider} getRowId={(r) => r.key} emptyTitle="Sin solicitudes" /></SectionCard>
              <SectionCard title="Gateway por modelo"><DataTable mobileCards columns={groupColumns("Modelo")} data={d.byModel} getRowId={(r) => r.key} emptyTitle="Sin consumo pagado" /></SectionCard>
              {d.byCompany && <SectionCard title="Por empresa" description="Consumo con la clave compartida de la instancia o con la clave propia de cada empresa."><DataTable mobileCards columns={companyColumns} data={d.byCompany} getRowId={(r) => `${r.companyId}-${r.credentialScope}`} emptyTitle="Sin consumo" /></SectionCard>}
              <SectionCard title="Operaciones recientes" description="Cada fila es una operación pagada: empresa, proveedor, modelo, origen de la configuración y credencial (identificador no secreto)."><DataTable mobileCards columns={recentColumns(Boolean(d.byCompany))} data={d.recent} getRowId={(r) => r.id} pageSize={10} emptyTitle="Sin operaciones" /></SectionCard>
              <SectionCard title="Gateway por funcionalidad"><DataTable mobileCards columns={groupColumns("Funcionalidad")} data={d.byFeature} getRowId={(r) => r.key} emptyTitle="Sin consumo pagado" /></SectionCard>
            </>
          )}
        </>
      )}
    </div>
  );
}
