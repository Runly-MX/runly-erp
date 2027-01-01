import { useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AuditTrail,
  AttachmentsPanel,
  Button,
  ConfirmDialog,
  ErrorState,
  PageHeader,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  NotFoundState,
} from "@runly/ui";
import { toast } from "sonner";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { runly } from "../../../lib/runly";
import { useMiraiRecordContext } from "../../runly.chat/lib/miraiPageContext";
import { getApiUrl } from "../../../lib/runtimeConfig.js";
import {
  ContactAvatarTitle,
  ContactHeaderActions,
  ContactHeaderMeta,
  ContactKpiStrip,
} from "../components/detail/ContactHeroCard";
import { ContactPeopleTab, ContactSummaryTab } from "../components/detail/ContactSummaryTab";
import { ContactActivityTab } from "../components/detail/ContactActivityTab";
import { CONTACT_ATTACHMENTS_CONFIG } from "../lib/attachments";
import { CONTACT_ACTIVITY_FIELD_LABELS } from "../lib/activity-field-labels.js";
import { ConnectionSections } from "../../../shell/connections/ConnectionSections.jsx";
import { RecordScreenSplit } from "../../../components/RecordScreenSplit.jsx";
import { buildContactsBlueprint } from "../lib/contacts-list-blueprint.js";

const LIST_PATH = "/app/m/runly.contacts/contacts";
const TABS = ["resumen", "actividad", "personas", "archivos", "historial"];
const LIST_BLUEPRINT = buildContactsBlueprint();


function useContactId() {
  const { "*": wildcard } = useParams();
  return useMemo(() => {
    const segs = String(wildcard ?? "").replace(/^\/+/, "").split("/").filter(Boolean);
    return segs[0] === "contacts" ? segs[1] ?? null : null;
  }, [wildcard]);
}

function DetailSkeleton() {
  return (
    <div className="space-y-5 p-4 md:p-6">
      <Skeleton className="h-8 w-40" />
      <Skeleton className="h-56 w-full rounded-2xl" />
      <Skeleton className="h-10 w-full max-w-lg" />
      <div className="grid gap-5 xl:grid-cols-3">
        <Skeleton className="h-72 rounded-2xl xl:col-span-2" />
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    </div>
  );
}

export default function ContactDetailScreen() {
  const contactId = useContactId();
  const [listSignal, setListSignal] = useState(0);
  return (
    <RecordScreenSplit blueprint={LIST_BLUEPRINT} storageKey="contacts" listPath={LIST_PATH} activeId={contactId} refreshSignal={listSignal}>
      {(showListAction) => (
        <ContactRecord key={contactId} contactId={contactId} showListAction={showListAction} onChanged={() => setListSignal((n) => n + 1)} />
      )}
    </RecordScreenSplit>
  );
}

function ContactRecord({ contactId, showListAction, onChanged }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const { session, userProfile } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const permissions = userProfile?.permissions ?? [];
  const hasPermission = (key) => Boolean(userProfile?.isAdmin || permissions.includes(key));
  const canRead = hasPermission("contacts.contacts.read");
  const canUpdate = hasPermission("contacts.contacts.update");
  const canDelete = hasPermission("contacts.contacts.delete");
  const canReadFiles = hasPermission("files.assets.read");

  const tabParam = searchParams.get("tab");
  const tab = TABS.includes(tabParam) ? tabParam : "resumen";

  const profileKey = ["contact-profile", contactId, activeCompanyId];
  const profileQuery = useQuery({
    queryKey: profileKey,
    queryFn: () => runly.contacts.getProfile(contactId, token),
    enabled: Boolean(token && contactId && canRead),
    retry: false,
  });
  const activityQuery = useQuery({
    queryKey: ["contact-activity", contactId, activeCompanyId],
    queryFn: () => runly.contacts.getActivity(contactId, { limit: 100 }, token),
    enabled: Boolean(token && contactId && canRead),
  });
  const contact = profileQuery.data?.data ?? null;

  useMiraiRecordContext({
    recordType: "contact",
    recordId: contact?.id,
    label: contact?.name,
  });

  // Deactivates; permanent deletion lives in Contactos > Desactivados.
  const deleteMutation = useMutation({
    mutationFn: () => runly.contacts.setEnabled(contactId, false, token),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["contacts"] });
      onChanged();
      toast.success("Contacto desactivado", { description: "Puedes reactivarlo o eliminarlo definitivamente en Desactivados." });
      navigate(LIST_PATH);
    },
    onError: (err) => toast.error(err?.message || "No se pudo desactivar el contacto"),
  });

  function setTab(next) {
    const params = new URLSearchParams(searchParams);
    if (next === "resumen") params.delete("tab");
    else params.set("tab", next);
    setSearchParams(params, { replace: true });
  }

  const backToList = () => navigate(LIST_PATH);
  const header = <PageHeader eyebrow="Runly Contacts" title="Contacto" onBack={backToList} backLabel="Contactos" />;

  if (!canRead) {
    return (
      <div className="min-h-dvh space-y-6 p-4 md:p-6">
        {header}
        <ErrorState title="No tienes permisos para ver los contactos." />
      </div>
    );
  }
  if (profileQuery.isLoading) return <DetailSkeleton />;
  if (!contact) {
    return (
      <div className="min-h-dvh space-y-6 p-4 md:p-6">
        {header}
        <NotFoundState title="Este contacto no existe" description="Puede que se haya eliminado o que pertenezca a otra empresa." back={{ label: "Ver contactos", onClick: () => navigate(LIST_PATH) }} home={{ label: "Ir al inicio", onClick: () => navigate("/app/home") }} />
      </div>
    );
  }

  const tabCounts = {
    personas: contact.persons?.length || null,
    archivos: activityQuery.data?.data?.summary?.find((s) => s.key === "files")?.count || null,
    actividad: activityQuery.data?.data?.items?.length || null,
  };
  const tabLabels = {
    resumen: "Resumen",
    actividad: "Actividad",
    personas: "Personas",
    archivos: "Archivos",
    historial: "Historial",
  };
  const visibleTabs = TABS.filter(
    (key) => (key !== "archivos" || canReadFiles) && (key !== "personas" || contact.type !== "person"),
  );

  return (
    <div className="min-h-dvh space-y-5 px-4 pb-6 md:px-6">
      <PageHeader
        compact
        onBack={backToList}
        backLabel="Contactos"
        eyebrow="Contacto"
        title={<ContactAvatarTitle contact={contact} />}
        description={<ContactHeaderMeta contact={contact} />}
        actions={(
          <div className="flex flex-wrap items-center gap-2">
            {showListAction && (
              <Button variant="outline" onClick={showListAction.onClick}>
                {showListAction.icon}
                {showListAction.label}
              </Button>
            )}
            <ContactHeaderActions
              canUpdate={canUpdate}
              canDelete={canDelete}
              onEdit={() => navigate(`${LIST_PATH}/${contactId}/edit`)}
              onDelete={() => setConfirmDelete(true)}
            />
          </div>
        )}
        className="pb-0 pt-5"
      />
      <ContactKpiStrip activity={activityQuery.data?.data} />

      <Tabs value={tab} onValueChange={setTab}>
        <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
          <TabsList className="w-max">
            {visibleTabs.map((key) => (
              <TabsTrigger key={key} value={key}>
                {tabLabels[key]}
                {tabCounts[key] ? (
                  <span className="ml-1.5 rounded-full bg-[hsl(var(--muted))] px-1.5 text-[11px] tabular-nums">
                    {tabCounts[key]}
                  </span>
                ) : null}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <TabsContent value="resumen" className="mt-5">
          <div className="space-y-5">
            <ContactSummaryTab contact={contact} onEdit={canUpdate ? () => navigate(`${LIST_PATH}/${contactId}/edit`) : undefined} />
            <ConnectionSections targetType="contact" targetId={contact.id} />
          </div>
        </TabsContent>
        <TabsContent value="actividad" className="mt-5">
          <ContactActivityTab
            activity={activityQuery.data?.data}
            isLoading={activityQuery.isLoading}
            isError={activityQuery.isError}
          />
        </TabsContent>
        <TabsContent value="personas" className="mt-5">
          <ContactPeopleTab contact={contact} />
        </TabsContent>
        {canReadFiles && (
          <TabsContent value="archivos" className="mt-5">
            <AttachmentsPanel
              apiBaseUrl={getApiUrl()}
              token={token}
              companyId={activeCompanyId}
              recordId={contact.id}
              config={CONTACT_ATTACHMENTS_CONFIG}
              context="detail"
              readOnly
              showHeading={false}
              showViewToggle
              defaultViewMode="grid"
              onError={(message) => message && toast.error(message)}
            />
          </TabsContent>
        )}
        <TabsContent value="historial" className="mt-5">
          <AuditTrail
            apiBaseUrl={getApiUrl()}
            token={token}
            companyId={activeCompanyId}
            entityType="Contact"
            entityId={contact.id}
            limit={15}
            emptyMessage="Sin cambios registrados para este contacto."
            changeLabels={CONTACT_ACTIVITY_FIELD_LABELS}
          />
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Desactivar contacto"
        description="Dejará de mostrarse en la lista; sus datos se conservan. Podrás reactivarlo o eliminarlo definitivamente en Contactos > Desactivados."
        detail={contact.name}
        confirmLabel="Desactivar"
        onConfirm={() => deleteMutation.mutate()}
        loading={deleteMutation.isPending}
      />
    </div>
  );
}
