import { lazy, Suspense, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ErrorState, PageHeader, Skeleton } from "@runly/ui";
import {AiSectionNavigation} from '../components/ai/AiSectionNavigation.jsx';
import '../components/ai/ai-administration.css';
import { useAuth } from "../../../auth/AuthProvider.jsx";
import { runly } from "../../../lib/runly.js";
import { CoreScopeTabs, CoreSettingsTabs } from "../components/CoreSettingsTabs.jsx";
import { InstanceScopeAlert } from "../components/PlatformOwnerCard.jsx";
import { usePlatformOwner } from "../lib/usePlatformOwner.js";
import { AiSimpleSettings } from "../components/ai/AiSimpleSettings.jsx";
import { AiAdvancedSettings } from "../components/ai/AiAdvancedSettings.jsx";
import { AiUsagePanel } from "../components/ai/AiUsagePanel.jsx";
import { AiCompanyMode } from "../components/ai/AiCompanyMode.jsx";
import { AiCapabilitiesPanel } from "../components/ai/AiCapabilitiesPanel.jsx";
import { AiInstanceCompanies } from "../components/ai/AiInstanceCompanies.jsx";
import {useActiveCompany} from '../../../company/ActiveCompanyProvider.jsx';
import {guardNavigation} from '../../../lib/navigation-guard.js';
const AiOverview=lazy(()=>import('../components/ai/AiOperations.jsx').then(m=>({default:m.AiOverview})));
const AiActivity=lazy(()=>import('../components/ai/AiOperations.jsx').then(m=>({default:m.AiActivity})));
const AiRoutingSimulator=lazy(()=>import('../components/ai/AiOperations.jsx').then(m=>({default:m.AiRoutingSimulator})));

export const AI_ADMIN_KEY = ["ai-admin"];
export const AI_COMPANY_KEY = ["ai-company"];

// Adapter so the shared admin components talk to the active company's endpoints (the company is the session's).
const companyApi = {
  save: (settings, token, revision) => runly.aiAdmin.company.save("custom", settings, token,revision),
  preview:runly.aiAdmin.company.preview,
  saveKey: runly.aiAdmin.company.saveKey, removeKey: runly.aiAdmin.company.removeKey, toggleKey: runly.aiAdmin.company.toggleKey, test: runly.aiAdmin.company.test,
};

// MirAI 2.0 Block D + D-MT: AI administration. Instance scope (platform owner / single-company admin) and company
// scope (the active company's own mode, keys, budget and usage). A person who can only administer their company
// goes straight to it; nobody sees a selector for companies they do not administer.
export default function AiSettingsScreen() {
  const { session } = useAuth();
  const {activeCompanyId}=useActiveCompany();
  const token = session?.access_token;
  const owner = usePlatformOwner();
  const [view, setView] = useState("overview");
  const [scope, setScope] = useState(null);
  const qc = useQueryClient();
  const instanceQuery = useQuery({
    queryKey: [...AI_ADMIN_KEY,session?.user?.id,activeCompanyId],
    queryFn: () => runly.aiAdmin.get(token),
    enabled: Boolean(token && !owner.isLoading && !owner.readOnly),
    staleTime:0,gcTime:0,retry:false,
  });
  // The company view answers 403 to whoever lacks core.ai.company.manage: then there is no company scope for them.
  const companyQuery = useQuery({
    queryKey: [...AI_COMPANY_KEY,session?.user?.id,activeCompanyId],
    queryFn: () => runly.aiAdmin.company.get(token),
    enabled: Boolean(token && !owner.isLoading),
    retry: false,
    staleTime:0,gcTime:0,
  });
  const hasInstance = !owner.readOnly && Boolean(instanceQuery.data);
  const hasCompany = Boolean(companyQuery.data);
  const active = scope ?? (hasInstance ? "instance" : "company");
  const query = active === "company" ? companyQuery : instanceQuery;
  const setData = (data) => qc.setQueryData([...(active === "company" ? AI_COMPANY_KEY : AI_ADMIN_KEY),session?.user?.id,activeCompanyId], data);
  const denied = owner.readOnly && !hasCompany && !companyQuery.isLoading;
  const customCompany = active === "company" && query.data?.mode === "custom";
  const section = view === "advanced" && !(active === "instance" || customCompany) ? "simple" : view;

  return (
    <div className="ai-administration flex flex-col min-h-full">
      <div className="flex-1 min-w-0 p-3 md:p-6 space-y-6 max-w-6xl mx-auto w-full">
        <PageHeader eyebrow="Runly Core" title="Configuración" description={active === "company" ? "Inteligencia artificial de la empresa: modo, claves propias, presupuesto, privacidad y consumo." : "Inteligencia artificial de la instancia: proveedores, presupuesto, privacidad y consumo."} />
        <CoreSettingsTabs />
        {denied ? (
          <InstanceScopeAlert owner={owner.owner} />
        ) : query.isError ? (
          <ErrorState description={query.error?.message || "No se pudo cargar la configuración de IA."} onRetry={() => query.refetch()} />
        ) : !query.data ? (
          <div className="space-y-3"><Skeleton className="h-11 w-full rounded-md" /><Skeleton className="h-40 w-full rounded-md" /><Skeleton className="h-40 w-full rounded-md" /></div>
        ) : (
          <>
            {hasInstance && hasCompany && (
              <CoreScopeTabs value={active} onChange={(v) => guardNavigation(()=>{ setScope(v); setView("overview"); })} />
            )}
            {active === "company" && <AiCompanyMode data={query.data} token={token} onData={setData} />}
            <AiSectionNavigation identityKey={`${active}-${session?.user?.id}-${activeCompanyId}`}
              value={section}
              onChange={v=>guardNavigation(()=>setView(v))}
              options={[{value:'overview',label:'Resumen'},{ value: "simple", label: "Proveedores" }, ...(active === "instance" || customCompany ? [{ value: "advanced", label: "Modelos y enrutamiento" }] : []), { value: "capabilities", label: "Capacidades" },{ value: "usage", label: "Presupuesto" },{value:'activity',label:'Actividad'},{value:'diagnostic',label:'Diagnóstico'}]}
            />
            <Suspense fallback={<Skeleton className="h-64 w-full"/>}>
            {section==='overview'&&<AiOverview data={query.data}/>}
            {section==='activity'&&<AiActivity key={`${active}-${activeCompanyId}`} tasks={query.data.diagnostics?.tasks} scopeKey={[active,session?.user?.id,activeCompanyId]} api={active==='company'?runly.aiAdmin.company:runly.aiAdmin} token={token}/>}
            {section==='diagnostic'&&<AiRoutingSimulator key={`${active}-${activeCompanyId}`} data={query.data} api={active==='company'?runly.aiAdmin.company:runly.aiAdmin} token={token}/>}
            {section === "simple" && active === "instance" && <><AiSimpleSettings data={query.data} token={token} onData={setData} /><AiInstanceCompanies token={token} data={query.data} onData={setData} /></>}
            {section === "simple" && customCompany && <AiSimpleSettings data={query.data} token={token} onData={setData} api={companyApi} company />}
            {section === "advanced" && <AiAdvancedSettings data={query.data} token={token} onData={setData} api={active === "company" ? companyApi : undefined} company={active === "company"} />}
            {section === "capabilities" && <AiCapabilitiesPanel key={`${active}-${activeCompanyId}`} token={token} company={active === "company"} scopeKey={[active, session?.user?.id, activeCompanyId]} />}
            {section === "usage" && (active === "company"
              ? <AiUsagePanel token={token} scope="company" scopeKey={[session?.user?.id,activeCompanyId]} load={(r, t) => runly.aiAdmin.company.usage(r, t)} />
              : <AiUsagePanel token={token} scopeKey={[session?.user?.id,activeCompanyId]} />)}
            </Suspense>
          </>
        )}
      </div>
    </div>
  );
}
