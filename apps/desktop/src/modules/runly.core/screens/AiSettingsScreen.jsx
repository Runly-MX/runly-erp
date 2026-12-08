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
import { AiCompanyMode } from "../components/ai/AiCompanyMode.jsx";
import { AiInstanceCompanies } from "../components/ai/AiInstanceCompanies.jsx";

export const AI_ADMIN_KEY = ["ai-admin"];
export const AI_COMPANY_KEY = ["ai-company"];

// Adapter so the shared admin components talk to the active company's endpoints (the company is the session's).
const companyApi = {
  save: (settings, token) => runly.aiAdmin.company.save("custom", settings, token),
  saveKey: runly.aiAdmin.company.saveKey, removeKey: runly.aiAdmin.company.removeKey, toggleKey: runly.aiAdmin.company.toggleKey, test: runly.aiAdmin.company.test,
};

// MirAI 2.0 Block D + D-MT: AI administration. Instance scope (platform owner / single-company admin) and company
// scope (the active company's own mode, keys, budget and usage). A person who can only administer their company
// goes straight to it; nobody sees a selector for companies they do not administer.
export default function AiSettingsScreen() {
  const { session } = useAuth();
  const token = session?.access_token;
  const owner = usePlatformOwner();
  const [view, setView] = useState("simple");
  const [scope, setScope] = useState(null);
  const qc = useQueryClient();
  const instanceQuery = useQuery({
    queryKey: AI_ADMIN_KEY,
    queryFn: () => runly.aiAdmin.get(token),
    enabled: Boolean(token && !owner.isLoading && !owner.readOnly),
  });
  // The company view answers 403 to whoever lacks core.ai.company.manage: then there is no company scope for them.
  const companyQuery = useQuery({
    queryKey: AI_COMPANY_KEY,
    queryFn: () => runly.aiAdmin.company.get(token),
    enabled: Boolean(token && !owner.isLoading),
    retry: false,
  });
  const hasInstance = !owner.readOnly && Boolean(instanceQuery.data);
  const hasCompany = Boolean(companyQuery.data);
  const active = scope ?? (hasInstance ? "instance" : "company");
  const query = active === "company" ? companyQuery : instanceQuery;
  const setData = (data) => qc.setQueryData(active === "company" ? AI_COMPANY_KEY : AI_ADMIN_KEY, data);
  const denied = owner.readOnly && !hasCompany && !companyQuery.isLoading;
  const customCompany = active === "company" && query.data?.mode === "custom";
  const section = view === "advanced" && !(active === "instance" || customCompany) ? "simple" : view;

  return (
    <div className="flex flex-col min-h-full">
      <div className="flex-1 p-4 md:p-6 space-y-6 max-w-4xl mx-auto w-full">
        <PageHeader eyebrow="Runly Core" title="Configuracion" description={active === "company" ? "Inteligencia artificial de la empresa: modo, claves propias, presupuesto, privacidad y consumo." : "Inteligencia artificial de la instancia: proveedores, presupuesto, privacidad y consumo."} />
        <CoreSettingsTabs />
        {denied ? (
          <InstanceScopeAlert owner={owner.owner} />
        ) : query.isError && !query.data ? (
          <ErrorState description={query.error?.message || "No se pudo cargar la configuración de IA."} onRetry={() => query.refetch()} />
        ) : !query.data ? (
          <div className="space-y-3"><Skeleton className="h-11 w-full rounded-md" /><Skeleton className="h-40 w-full rounded-md" /><Skeleton className="h-40 w-full rounded-md" /></div>
        ) : (
          <>
            {hasInstance && hasCompany && (
              <SegmentedControl layout="scroll" ariaLabel="Ámbito" value={active} onChange={(v) => { setScope(v); setView("simple"); }} variant="subtle" options={[{ value: "instance", label: "Instancia" }, { value: "company", label: "Esta empresa" }]} />
            )}
            {active === "company" && <AiCompanyMode data={query.data} token={token} onData={setData} />}
            <SegmentedControl layout="scroll"
              ariaLabel="Sección"
              value={section}
              onChange={setView}
              variant="subtle"
              options={[{ value: "simple", label: "Básico" }, ...(active === "instance" || customCompany ? [{ value: "advanced", label: "Avanzado" }] : []), { value: "usage", label: "Consumo" }]}
            />
            {section === "simple" && active === "instance" && <><AiSimpleSettings data={query.data} token={token} onData={setData} /><AiInstanceCompanies token={token} data={query.data} onData={setData} /></>}
            {section === "simple" && customCompany && <AiSimpleSettings data={query.data} token={token} onData={setData} api={companyApi} company />}
            {section === "advanced" && <AiAdvancedSettings data={query.data} token={token} onData={setData} api={active === "company" ? companyApi : undefined} company={active === "company"} />}
            {section === "usage" && (active === "company"
              ? <AiUsagePanel token={token} scope="company" load={(r, t) => runly.aiAdmin.company.usage(r, t)} />
              : <AiUsagePanel token={token} />)}
          </>
        )}
      </div>
    </div>
  );
}
