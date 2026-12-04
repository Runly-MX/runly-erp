// Charts of the Home results surface (loaded on demand: recharts never ships
// with the Inicio). Bars for categories, a pie only for a few parts, lines for
// months. Same palette and tooltip as the Inventory dashboard.
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { cn } from "@runly/ui";
import { ChartTooltip, VIZ_VARS, vizColor } from "../../modules/runly.inventory/components/dashboard/dashboard-theme.jsx";
import { CHART_MAX_BARS } from "../../lib/universal/query/results";

const AXIS = { fontSize: 12, fill: "hsl(var(--muted-foreground))" };
const fmt = (v) => new Intl.NumberFormat("es-MX", { maximumFractionDigits: 2 }).format(v);
// Charts draw at once when the person asked the system for less motion.
const still = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export default function HomeResultChart({ mode, groups, onSelect, label, series = "Total", decimals = false }) {
  const animate = !still();
  const data = groups.slice(0, mode === "bar" ? CHART_MAX_BARS : groups.length).map((g, i) => ({ ...g, fill: mode === "pie" ? vizColor(i) : "var(--viz-1)" }));
  const pick = (entry) => entry?.payload && onSelect?.(entry.payload);
  return (
    <div role="img" aria-label={label} className={cn(VIZ_VARS, "w-full")}>
      {mode === "pie" ? (
        <div className="grid items-center gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)]">
          <ResponsiveContainer width="100%" height={260}>
            <PieChart>
              <Pie data={data} dataKey="count" nameKey="label" innerRadius="55%" outerRadius="85%" paddingAngle={2} cornerRadius={4} onClick={pick} className="cursor-pointer" isAnimationActive={animate}>
                {data.map((d) => <Cell key={String(d.key)} fill={d.fill} />)}
              </Pie>
              <Tooltip content={<ChartTooltip formatter={fmt} />} />
            </PieChart>
          </ResponsiveContainer>
          <ul className="space-y-1.5 text-sm" aria-hidden>
            {data.map((d) => (
              <li key={String(d.key)} className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: d.fill }} />
                <span className="min-w-0 flex-1 truncate">{d.label}</span>
                <span className="tabular-nums font-medium">{fmt(d.count)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : mode === "line" ? (
        <ResponsiveContainer width="100%" height={280}>
          <LineChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
            <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} />
            <YAxis allowDecimals={decimals} tick={AXIS} tickLine={false} axisLine={false} width={40} />
            <Tooltip content={<ChartTooltip formatter={fmt} />} />
            <Line type="monotone" dataKey="count" name={series} isAnimationActive={animate} stroke="var(--viz-1)" strokeWidth={2.5} dot={{ r: 3 }} activeDot={{ r: 5, onClick: (_, p) => pick(p) }} />
          </LineChart>
        </ResponsiveContainer>
      ) : (
        <ResponsiveContainer width="100%" height={Math.max(160, data.length * 34 + 24)}>
          <BarChart data={data} layout="vertical" margin={{ top: 4, right: 24, left: 4, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
            <XAxis type="number" allowDecimals={decimals} tick={AXIS} tickLine={false} axisLine={false} />
            <YAxis type="category" dataKey="label" width={140} tick={AXIS} tickLine={false} axisLine={false} interval={0} />
            <Tooltip cursor={{ fill: "hsl(var(--foreground) / 0.05)" }} content={<ChartTooltip formatter={fmt} />} />
            <Bar dataKey="count" name={series} isAnimationActive={animate} radius={[0, 6, 6, 0]} onClick={pick} className="cursor-pointer" fill="var(--viz-1)" />
          </BarChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}
