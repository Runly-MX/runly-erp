import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DataTable,
  EmptyState,
  StatCard,
  useIsMobile,
} from "@runly/ui";
import {
  Activity,
  Clock3,
  Eye,
  MousePointerClick,
  Route,
  Target,
  UserRoundCheck,
  UsersRound,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import {
  formatAnalyticsDay,
  formatAnalyticsNumber,
  formatAnalyticsPercent,
} from "../lib/growth-analytics.js";

const COLORS = {
  primary: "var(--brand-primary)",
  secondary: "#0ea5e9",
  warning: "#f59e0b",
};

const AXIS = {
  axisLine: false,
  tickLine: false,
  tick: { fill: "hsl(var(--muted-foreground))", fontSize: 12 },
};
const GRID = { stroke: "hsl(var(--border))", strokeDasharray: "3 3" };
const TOOLTIP = {
  contentStyle: {
    background: "hsl(var(--popover, var(--card)))",
    border: "1px solid hsl(var(--border))",
    borderRadius: 12,
    color: "hsl(var(--foreground))",
  },
  cursor: { fill: "hsl(var(--muted))", fillOpacity: 0.4 },
};

const acquisitionColumns = [
  { accessorKey: "source", header: "Fuente" },
  { accessorKey: "medium", header: "Medio" },
  { accessorKey: "campaign", header: "Campaña" },
  {
    accessorKey: "sessions",
    header: "Sesiones",
    cell: ({ getValue }) => formatAnalyticsNumber(getValue()),
  },
  {
    accessorKey: "engagedSessions",
    header: "Comprometidas",
    cell: ({ getValue }) => formatAnalyticsNumber(getValue()),
  },
  {
    accessorKey: "conversionRate",
    header: "Conversión",
    cell: ({ getValue }) => formatAnalyticsPercent(getValue()),
  },
];

const landingColumns = [
  { accessorKey: "path", header: "Página de entrada" },
  {
    accessorKey: "sessions",
    header: "Sesiones",
    cell: ({ getValue }) => formatAnalyticsNumber(getValue()),
  },
  {
    accessorKey: "engagedSessions",
    header: "Comprometidas",
    cell: ({ getValue }) => formatAnalyticsNumber(getValue()),
  },
  {
    accessorKey: "conversionRate",
    header: "Conversión",
    cell: ({ getValue }) => formatAnalyticsPercent(getValue()),
  },
];

const pageColumns = [
  { accessorKey: "path", header: "Ruta" },
  {
    accessorKey: "pageviews",
    header: "Vistas",
    cell: ({ getValue }) => formatAnalyticsNumber(getValue()),
  },
  {
    accessorKey: "visitors",
    header: "Visitantes",
    cell: ({ getValue }) => formatAnalyticsNumber(getValue()),
  },
];

const ctaColumns = [
  { accessorKey: "label", header: "CTA" },
  { accessorKey: "placement", header: "Ubicación" },
  {
    accessorKey: "clicks",
    header: "Clics",
    cell: ({ getValue }) => formatAnalyticsNumber(getValue()),
  },
  {
    accessorKey: "visitors",
    header: "Visitantes",
    cell: ({ getValue }) => formatAnalyticsNumber(getValue()),
  },
  {
    accessorKey: "ctr",
    header: "CTR",
    cell: ({ getValue }) => formatAnalyticsPercent(getValue()),
  },
];

const formColumns = [
  { accessorKey: "formId", header: "Formulario" },
  {
    accessorKey: "views",
    header: "Vistas",
    cell: ({ getValue }) => formatAnalyticsNumber(getValue()),
  },
  {
    accessorKey: "starts",
    header: "Inicios",
    cell: ({ getValue }) => formatAnalyticsNumber(getValue()),
  },
  {
    accessorKey: "submits",
    header: "Envíos",
    cell: ({ getValue }) => formatAnalyticsNumber(getValue()),
  },
  {
    accessorKey: "completionRate",
    header: "Finalización",
    cell: ({ getValue }) => formatAnalyticsPercent(getValue()),
  },
];

const funnelColumns = [
  { accessorKey: "label", header: "Paso" },
  {
    accessorKey: "count",
    header: "Personas",
    cell: ({ getValue }) => formatAnalyticsNumber(getValue()),
  },
];

const retentionColumns = [
  { accessorKey: "cohortDate", header: "Cohorte" },
  {
    accessorKey: "cohortVisitors",
    header: "Visitantes",
    cell: ({ getValue }) => formatAnalyticsNumber(getValue()),
  },
  {
    accessorKey: "d1Rate",
    header: "D1",
    cell: ({ getValue }) => formatAnalyticsPercent(getValue()),
  },
  {
    accessorKey: "d7Rate",
    header: "D7",
    cell: ({ getValue }) => formatAnalyticsPercent(getValue()),
  },
  {
    accessorKey: "d30Rate",
    header: "D30",
    cell: ({ getValue }) => formatAnalyticsPercent(getValue()),
  },
];

const campaignColumns = [
  { accessorKey: "campaign", header: "Campaña" },
  { accessorKey: "source", header: "Fuente" },
  {
    accessorKey: "sessions",
    header: "Sesiones",
    cell: ({ getValue }) => formatAnalyticsNumber(getValue()),
  },
  {
    accessorKey: "conversions",
    header: "Conversiones",
    cell: ({ getValue }) => formatAnalyticsNumber(getValue()),
  },
  {
    accessorKey: "conversionRate",
    header: "Tasa",
    cell: ({ getValue }) => formatAnalyticsPercent(getValue()),
  },
];

function ReportCard({ title, description, children }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function EmptyChart() {
  return (
    <EmptyState
      icon={Activity}
      title="Todavía no hay movimiento en este periodo"
      description="Prueba con un rango de fechas más amplio, o revisa que tu sitio esté enviando visitas."
    />
  );
}

function OverviewReport({ data }) {
  const totals = data.totals ?? {};
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard
          label="Visitantes"
          value={formatAnalyticsNumber(totals.visitors)}
          icon={UsersRound}
          trend={data.deltas?.visitors?.percent}
        />
        <StatCard
          label="Sesiones"
          value={formatAnalyticsNumber(totals.sessions)}
          icon={Route}
          trend={data.deltas?.sessions?.percent}
        />
        <StatCard
          label="Rebote"
          value={formatAnalyticsPercent(totals.bounceRate)}
          icon={Clock3}
          trend={
            data.deltas?.bounceRate?.percent == null
              ? null
              : -data.deltas.bounceRate.percent
          }
        />
        <StatCard
          label="Conversión"
          value={formatAnalyticsPercent(totals.conversionRate)}
          icon={Target}
          trend={data.deltas?.conversionRate?.percent}
        />
      </div>

      <ReportCard
        title="Actividad diaria"
        description="Sesiones y vistas de página recibidas por día."
      >
        {data.series?.length ? (
          <ResponsiveContainer width="100%" height={320}>
            <AreaChart data={data.series}>
              <defs>
                <linearGradient id="growthSessions" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={COLORS.primary} stopOpacity={0.35} />
                  <stop offset="95%" stopColor={COLORS.primary} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid {...GRID} vertical={false} />
              <XAxis {...AXIS} dataKey="date" tickFormatter={formatAnalyticsDay} />
              <YAxis {...AXIS} allowDecimals={false} />
              <Tooltip {...TOOLTIP} labelFormatter={formatAnalyticsDay} />
              <Legend />
              <Area
                type="monotone"
                dataKey="sessions"
                name="Sesiones"
                stroke={COLORS.primary}
                fill="url(#growthSessions)"
              />
              <Area
                type="monotone"
                dataKey="pageviews"
                name="Vistas"
                stroke={COLORS.secondary}
                fillOpacity={0}
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <EmptyChart />
        )}
      </ReportCard>
    </div>
  );
}

function AcquisitionReport({ data }) {
  return (
    <div className="space-y-6">
      <ReportCard title="Sesiones por fuente">
        {data.rows?.length ? (
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={data.rows.slice(0, 10)}>
              <CartesianGrid {...GRID} vertical={false} />
              <XAxis {...AXIS} dataKey="source" />
              <YAxis {...AXIS} allowDecimals={false} />
              <Tooltip {...TOOLTIP} />
              <Bar dataKey="sessions" name="Sesiones" fill={COLORS.primary} radius={[6, 6, 0, 0]} maxBarSize={48} />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <EmptyChart />
        )}
      </ReportCard>
      <DataTable
        mobileCards
        columns={funnelColumns}
        data={data.funnel ?? []}
        searchPlaceholder="Buscar paso del embudo..."
        emptyTitle="Sin actividad en el embudo"
        emptyDescription="Los pasos aparecerán cuando existan interacciones."
        emptyIcon={Target}
        pageSize={10}
      />
      <DataTable
        mobileCards
        columns={acquisitionColumns}
        data={data.rows ?? []}
        searchPlaceholder="Buscar fuente, medio o campaña..."
        emptyTitle="Sin fuentes registradas"
        emptyDescription="La atribucion aparecerá cuando existan sesiones."
        emptyIcon={Route}
        pageSize={15}
      />
      <DataTable
        mobileCards
        columns={landingColumns}
        data={data.landingPages ?? []}
        searchPlaceholder="Buscar página de entrada..."
        emptyTitle="Sin páginas de entrada"
        emptyDescription="No hay sesiones de entrada para este periodo."
        emptyIcon={Route}
        pageSize={15}
      />
    </div>
  );
}

function ContentReport({ data }) {
  const isMobile = useIsMobile();
  return (
    <div className="space-y-6">
      <ReportCard title="Contenido más visto">
        {data.rows?.length ? (
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={data.rows.slice(0, 10)} layout="vertical">
              <CartesianGrid {...GRID} horizontal={false} />
              <XAxis {...AXIS} type="number" allowDecimals={false} />
              <YAxis {...AXIS} type="category" dataKey="path" width={isMobile ? 80 : 120} />
              <Tooltip {...TOOLTIP} />
              <Bar dataKey="pageviews" name="Vistas" fill={COLORS.primary} radius={[0, 6, 6, 0]} maxBarSize={48} />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <EmptyChart />
        )}
      </ReportCard>
      <DataTable
        mobileCards
        columns={pageColumns}
        data={data.rows ?? []}
        searchPlaceholder="Buscar ruta..."
        emptyTitle="Sin contenido medido"
        emptyDescription="Las vistas de página aparecerán aquí."
        emptyIcon={Eye}
        pageSize={15}
      />
      <DataTable
        mobileCards
        columns={ctaColumns}
        data={data.ctas ?? []}
        searchPlaceholder="Buscar CTA..."
        emptyTitle="Sin CTA medidos"
        emptyDescription="Usa data-runly-event en los elementos que quieras seguir (data-atlas-event también sigue funcionando)."
        emptyIcon={MousePointerClick}
        pageSize={15}
      />
    </div>
  );
}

function ConversionsReport({ data }) {
  const isMobile = useIsMobile();
  return (
    <div className="space-y-6">
      <ReportCard
        title="Embudo de conversión"
        description="Secuencia fija desde la vista del formulario hasta la conversión."
      >
        {data.funnel?.length ? (
          <ResponsiveContainer width="100%" height={320}>
            <BarChart data={data.funnel} layout="vertical">
              <CartesianGrid {...GRID} horizontal={false} />
              <XAxis {...AXIS} type="number" allowDecimals={false} />
              <YAxis {...AXIS} type="category" dataKey="label" width={isMobile ? 90 : 150} />
              <Tooltip {...TOOLTIP} />
              <Bar dataKey="count" name="Personas" fill={COLORS.primary} radius={[0, 6, 6, 0]} maxBarSize={48} />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <EmptyChart />
        )}
      </ReportCard>
      <DataTable
        mobileCards
        columns={formColumns}
        data={data.rows ?? []}
        searchPlaceholder="Buscar formulario..."
        emptyTitle="Sin formularios medidos"
        emptyDescription="Las vistas, inicios y envíos aparecerán aquí."
        emptyIcon={UserRoundCheck}
        pageSize={15}
      />
      <DataTable
        mobileCards
        columns={campaignColumns}
        data={data.campaigns ?? []}
        searchPlaceholder="Buscar campaña o fuente..."
        emptyTitle="Sin conversiones por campaña"
        emptyDescription="Las campañas con conversiones aparecerán aquí."
        emptyIcon={Target}
        pageSize={15}
      />
    </div>
  );
}

function RetentionReport({ data }) {
  return (
    <div className="space-y-6">
      <ReportCard
        title="Visitantes nuevos y recurrentes"
        description="Visitantes reconocidos por primera vez frente a quienes regresaron."
      >
        {data.series?.length ? (
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={data.series}>
              <CartesianGrid {...GRID} vertical={false} />
              <XAxis {...AXIS} dataKey="date" tickFormatter={formatAnalyticsDay} />
              <YAxis {...AXIS} allowDecimals={false} />
              <Tooltip {...TOOLTIP} />
              <Legend />
              <Bar
                dataKey="newVisitors"
                name="Nuevos"
                fill={COLORS.primary}
                radius={[6, 6, 0, 0]}
                maxBarSize={48}
              />
              <Bar
                dataKey="returningVisitors"
                name="Recurrentes"
                fill={COLORS.secondary}
                radius={[6, 6, 0, 0]}
                maxBarSize={48}
              />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <EmptyChart />
        )}
      </ReportCard>
      <ReportCard
        title="Retención por cohorte"
        description="Porcentaje de visitantes que vuelve después de 1, 7 y 30 días."
      >
        {data.cohortSeries?.length ? (
          <ResponsiveContainer width="100%" height={320}>
            <LineChart data={data.cohortSeries}>
              <CartesianGrid {...GRID} vertical={false} />
              <XAxis {...AXIS} dataKey="date" tickFormatter={formatAnalyticsDay} />
              <YAxis {...AXIS} unit="%" />
              <Tooltip {...TOOLTIP} />
              <Legend />
              <Line
                type="monotone"
                dataKey="d1Rate"
                name="D1"
                stroke={COLORS.primary}
                strokeWidth={2}
              />
              <Line
                type="monotone"
                dataKey="d7Rate"
                name="D7"
                stroke={COLORS.secondary}
                strokeWidth={2}
              />
              <Line
                type="monotone"
                dataKey="d30Rate"
                name="D30"
                stroke={COLORS.warning}
                strokeWidth={2}
              />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <EmptyChart />
        )}
      </ReportCard>
      <DataTable
        mobileCards
        columns={retentionColumns}
        data={data.rows ?? []}
        searchPlaceholder="Buscar cohorte..."
        emptyTitle="Sin cohortes suficientes"
        emptyDescription="D1, D7 y D30 se completan conforme regresan los visitantes."
        emptyIcon={UsersRound}
        pageSize={15}
      />
    </div>
  );
}

export function GrowthAnalyticsReport({ report, data }) {
  if (report === "acquisition") return <AcquisitionReport data={data} />;
  if (report === "content") return <ContentReport data={data} />;
  if (report === "conversions") return <ConversionsReport data={data} />;
  if (report === "retention") return <RetentionReport data={data} />;
  return <OverviewReport data={data} />;
}
