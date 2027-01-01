import { useCallback, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  RunlyTable,
  Button,
  ErrorState,
  PageHeader,
  StatusCounters,
  useIsMobile,
} from "@runly/ui";
import { UserPlus } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { useAuth } from "../../../auth/AuthProvider.jsx";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { runly } from "../../../lib/runly.js";
import { getApiUrl } from "../../../lib/runtimeConfig.js";
import { componentRegistry } from "../../../lib/moduleComponentRegistry.js";
import { CreateLeadDialog } from "../components/CreateLeadDialog.jsx";
import { LEADS_BLUEPRINT } from "../lib/leads-list-blueprint.js";

const API_BASE_URL = getApiUrl();

// Each counter is one value of the "Estado" filter, matching what the summary counts.
const COUNTERS = [
  { value: "all", status: "", key: "total", label: "Total" },
  { value: "new", status: "new", key: "new", label: "Nuevos", color: "#0ea5e9" },
  { value: "follow_up", status: "follow_up", key: "followUp", label: "En seguimiento", color: "#d97706" },
  { value: "converted", status: "converted", key: "converted", label: "Convertidos", color: "#10b981" },
];

export default function GrowthLeadsScreen() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { session, userProfile } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const permissions = userProfile?.permissions ?? [];
  const hasPermission = (key) =>
    Boolean(userProfile?.isAdmin || permissions.includes(key));
  const canRead = hasPermission("growth.leads.read");
  const canCreate = hasPermission("growth.leads.create");
  const isMobile = useIsMobile();
  // Phones open on cards; a view the user picked is remembered and wins.
  const blueprint = useMemo(
    () => ({ ...LEADS_BLUEPRINT, schema: { ...LEADS_BLUEPRINT.schema, defaultViewMode: isMobile ? "cards" : "table" } }),
    [isMobile],
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);

  const summaryQuery = useQuery({
    queryKey: ["growth", "leads", "summary"],
    queryFn: () => runly.growth.getLeadSummary(token),
    enabled: Boolean(token && canRead),
  });

  // Mirrors the table's "Estado" filter; null until the table reports it.
  const [applied, setApplied] = useState(null);
  const filters = applied?.companyId === activeCompanyId ? applied.filters : null;
  const syncFilters = useCallback(({ filters: next }) => {
    const status = next.status ?? "";
    setApplied((current) =>
      current?.companyId === activeCompanyId && current.filters.status === status
        ? current
        : { companyId: activeCompanyId, filters: { status } },
    );
  }, [activeCompanyId]);
  const activeCounter = COUNTERS.find((c) => c.status === (filters?.status ?? ""))?.value ?? null;
  const selectCounter = (value) => {
    const status = value === activeCounter ? "" : COUNTERS.find((c) => c.value === value).status;
    setApplied({ companyId: activeCompanyId, filters: { status } });
  };

  const createMutation = useMutation({
    mutationFn: (payload) => runly.growth.createLead(payload, token),
    onSuccess: async () => {
      setCreateOpen(false);
      setRefreshSignal((s) => s + 1);
      await queryClient.invalidateQueries({ queryKey: ["growth", "leads", "summary"] });
      toast.success("Lead creado");
    },
    onError: (error) =>
      toast.error(error?.message || "No se pudo crear el lead"),
  });

  if (!canRead) {
    return (
      <div className="min-h-dvh p-4 md:p-6">
        <PageHeader eyebrow="Runly Growth" title="Leads" />
        <ErrorState message="No tienes permisos para consultar leads." />
      </div>
    );
  }

  const summary = summaryQuery.data?.data ?? {};

  return (
    <div className="min-h-dvh space-y-6 p-4 md:p-6">
      <PageHeader
        eyebrow="Runly Growth"
        title="Leads"
        description="Clasifica, asigna y convierte las consultas recibidas desde tu sitio web."
        actions={
          canCreate ? (
            <Button onClick={() => setCreateOpen(true)}>
              <UserPlus className="h-4 w-4" />
              Nuevo lead
            </Button>
          ) : null
        }
      />

      {(summaryQuery.isLoading || summaryQuery.data) && (
        <StatusCounters
          items={COUNTERS.map(({ value, label, color, key }) => ({ value, label, color, count: summary[key] ?? 0 }))}
          active={activeCounter}
          onSelect={selectCounter}
          isLoading={summaryQuery.isLoading}
        />
      )}

      <RunlyTable
        key={activeCompanyId}
        blueprint={blueprint}
        token={token}
        companyId={activeCompanyId}
        apiBaseUrl={API_BASE_URL}
        componentRegistry={componentRegistry}
        onView={(row) => navigate(`/app/m/runly.growth/leads/${row.id}`)}
        rowHref={(row) => `/app/m/runly.growth/leads/${row.id}`}
        externalFilters={filters}
        onContextChange={syncFilters}
        onEmptyCreate={canCreate ? () => setCreateOpen(true) : undefined}
        refreshSignal={refreshSignal}
      />

      <CreateLeadDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onSubmit={(payload) => createMutation.mutate(payload)}
        loading={createMutation.isPending}
      />
    </div>
  );
}
