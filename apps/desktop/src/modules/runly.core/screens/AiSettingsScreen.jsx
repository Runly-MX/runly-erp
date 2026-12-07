import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ErrorState, PageHeader, SegmentedControl, Skeleton } from "@runly/ui";
import { useAuth } from "../../../auth/AuthProvider.jsx";
import { runly } from "../../../lib/runly.js";
import { CoreSettingsTabs } from "../components/CoreSettingsTabs.jsx";
import { InstanceScopeAlert } from "../components/PlatformOwnerCard.jsx";
import { usePlatformOwner } from "../lib/usePlatformOwner.js";
import { AiSimpleSettings } from "../components/ai/AiSimpleSettings.jsx";
import { AiAdvancedSettings } from "../components/ai/AiAdvancedSettings.jsx";
import { AiUsagePanel } from "../components/ai/AiUsagePanel.jsx";

export const AI_ADMIN_KEY = ["ai-admin"];

// MirAI 2.0 Block D: instance AI administration. Instance-wide: on a multi-company instance only the platform owner.
export default function AiSettingsScreen() {
  const { session } = useAuth();
  const token = session?.access_token;
  const owner = usePlatformOwner();
  const [view, setView] = useState("simple");
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: AI_ADMIN_KEY,
    queryFn: () => runly.aiAdmin.get(token),
    enabled: Boolean(token && !owner.isLoading && !owner.readOnly),
  });
  const setData = (data) => qc.setQueryData(AI_ADMIN_KEY, data);

  return (
    <div className="flex flex-col min-h-full">
      <div className="flex-1 p-4 md:p-6 space-y-6 max-w-4xl mx-auto w-full">
        <PageHeader eyebrow="Runly Core" title="Configuracion" description="Inteligencia artificial de la instancia: proveedores, presupuesto, privacidad y consumo." />
        <CoreSettingsTabs />
        {owner.readOnly ? (
          <InstanceScopeAlert owner={owner.owner} />
        ) : query.isError && !query.data ? (
          <ErrorState description={query.error?.message || "No se pudo cargar la configuración de IA."} onRetry={() => query.refetch()} />
        ) : !query.data ? (
          <div className="space-y-3"><Skeleton className="h-11 w-full rounded-md" /><Skeleton className="h-40 w-full rounded-md" /><Skeleton className="h-40 w-full rounded-md" /></div>
        ) : (
          <>
            <SegmentedControl
              ariaLabel="Sección"
              value={view}
              onChange={setView}
              variant="subtle"
              options={[{ value: "simple", label: "Básico" }, { value: "advanced", label: "Avanzado" }, { value: "usage", label: "Consumo" }]}
            />
            {view === "simple" && <AiSimpleSettings data={query.data} token={token} onData={setData} />}
            {view === "advanced" && <AiAdvancedSettings data={query.data} token={token} onData={setData} />}
            {view === "usage" && <AiUsagePanel token={token} />}
          </>
        )}
      </div>
    </div>
  );
}
