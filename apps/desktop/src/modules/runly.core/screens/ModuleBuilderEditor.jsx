// Module Builder — editor workspace. One draft ModuleDefinition (single state,
// single autosave, optimistic concurrency) shown through a fullscreen workspace:
// top bar, grouped navigation and one section at a time (?section=&item=).
// Nothing here compiles or installs anything directly — every mutating
// action calls module-builder-service.js through the SDK, which is the only
// place @runly/module-compiler and the RME3 lifecycle get invoked.
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader, ErrorState, Skeleton, Alert, AlertTitle, AlertDescription, Button, ConfirmDialog } from "@runly/ui";
import { Code2, Network } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../../../auth/AuthProvider";
import { runly } from "../../../lib/runly";
import { DraftConflictDialog } from "../components/builder/lifecycle/DraftConflictDialog";
import { draftConflictOf } from "../lib/draftConflict";
import { ExternalAiPromptDialog } from "../components/builder/ExternalAiPromptDialog";
import { DiagnosticsPanel } from "../components/builder/DiagnosticsPanel";
import { describeDiagnostic } from "../lib/builderDiagnostics";
import { PreviewSheet } from "../components/builder/PreviewSheet";
import { PublishDialog } from "../components/builder/PublishDialog";
import { DeveloperModeDialog } from "../components/builder/DeveloperModeDialog";
import { UploadModuleSheet } from "./UploadModuleSheet";
import { projectSummary } from "../lib/builderProjectSummary";
import { WorkspaceShell } from "../components/builder/workspace/WorkspaceShell";
import { WorkspaceTopBar } from "../components/builder/workspace/WorkspaceTopBar";
import { OverviewSection } from "../components/builder/workspace/OverviewSection";
import { useMediaQuery } from "../components/builder/workspace/useWorkspaceLayout";
import { removeEntity } from "../lib/builderHelpers";
import { parseWorkspaceLocation, sectionById, sectionCounts, workspaceSearch } from "../lib/builderWorkspaceNav";

// Each section loads when it is opened: the heavy editors (page designer, automation canvas) stay out of the first paint.
const named = (loader, name) => lazy(() => loader().then((module) => ({ default: module[name] })));
const GeneralTab = named(() => import("../components/builder/GeneralTab"), "GeneralTab");
const EntitiesTab = named(() => import("../components/builder/EntitiesTab"), "EntitiesTab");
const ViewsTab = named(() => import("../components/builder/ViewsTab"), "ViewsTab");
const PagesTab = named(() => import("../components/builder/pages/PagesTab"), "PagesTab");
const LifecycleTab = named(() => import("../components/builder/lifecycle/LifecycleTab"), "LifecycleTab");
const RELEASE_PANES = [{ value: "overview" }, { value: "revisions" }, { value: "plan" }, { value: "history" }, { value: "code" }];
const NavigationTab = named(() => import("../components/builder/NavigationTab"), "NavigationTab");
const PermissionsTab = named(() => import("../components/builder/PermissionsTab"), "PermissionsTab");
const PublicLinksTab = named(() => import("../components/builder/PublicLinksTab"), "PublicLinksTab");
const ConnectionsTab = named(() => import("../components/builder/ConnectionsTab"), "ConnectionsTab");
const AutomationsTab = named(() => import("../components/builder/AutomationsTab"), "AutomationsTab");
const DataDesigner = named(() => import("../components/builder/data/DataDesigner"), "DataDesigner");
const FormDesigner = named(() => import("../components/builder/forms/FormDesigner"), "FormDesigner");
const ListDesigner = named(() => import("../components/builder/lists/ListDesigner"), "ListDesigner");
const DataInspector = named(() => import("../components/builder/data/DataInspector"), "DataInspector");
const ActionsSection = named(() => import("../components/builder/workspace/ActionsSection"), "ActionsSection");

const AUTOSAVE_DELAY_MS = 1200;

export default function ModuleBuilderEditor() {
  // ModuleOutlet.jsx mounts every module screen behind a single catch-all
  // route (no literal :id segment ever reaches react-router), so the id must
  // be parsed out of the wildcard remainder — same pattern ContactsScreen.jsx
  // and every other dynamic-detail screen in this codebase already uses.
  const { "*": wildcard } = useParams();
  const id = wildcard?.match(/^module-builder\/([^/]+)$/)?.[1] ?? null;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { session, userProfile } = useAuth();
  const token = session?.access_token;
  // Uploading a code package is reserved to the platform owner (the API enforces it).
  const isPlatformOwner = Boolean(userProfile?.isPlatformOwner);

  const [definition, setDefinition] = useState(null);
  const location = useLocation();
  const { section, item } = parseWorkspaceLocation(location.search);
  // Sections are history entries: the browser back button walks them, and ?item= opens one entity/page.
  const goSection = (next, nextItem = null) => { if (next) navigate({ search: workspaceSearch(location.search, next, nextItem) }); };
  const [sectionsOpen, setSectionsOpen] = useState(false);
  // Data Designer: diagram (default on tablet/desktop) or the classic list; selection lives in ?item= (entity) + local state (field).
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [dataView, setDataViewState] = useState(() => {
    try { const saved = localStorage.getItem("runly.builder.data.view"); if (saved === "diagram" || saved === "list") return saved; } catch { /* default */ }
    return window.matchMedia?.("(max-width: 767px)").matches ? "list" : "diagram";
  });
  const setDataView = (next) => { setDataViewState(next); try { localStorage.setItem("runly.builder.data.view", next); } catch { /* not remembered */ } };
  const [selectedField, setSelectedField] = useState(null);
  const [dataCommand, setDataCommand] = useState(null);
  const [compactInspector, setCompactInspector] = useState(false);
  const [confirmEntity, setConfirmEntity] = useState(null);
  function selectData(entityKey, fieldKey, options = {}) {
    setSelectedField(entityKey ? fieldKey ?? null : null);
    navigate({ search: workspaceSearch(location.search, "data", entityKey ?? null) }, { replace: true });
    if (options.command) setDataCommand({ type: options.command, key: fieldKey, entity: entityKey, n: Date.now() });
    if (options.open && entityKey) setCompactInspector(true);
  }
  const [saveStatus, setSaveStatus] = useState("saved"); // saved | saving | error
  const [diagnostics, setDiagnostics] = useState(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [aiPromptOpen, setAiPromptOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [capabilities, setCapabilities] = useState(null);
  // Version of the server draft this editor last saw: sent with every save so a stale editor gets a conflict, not an overwrite.
  const draftVersionRef = useRef(null);
  const [conflict, setConflict] = useState(null);

  const projectQuery = useQuery({
    queryKey: ["module-builder-project", id, token],
    queryFn: () => runly.builder.getProject(id, token),
    enabled: Boolean(id) && Boolean(token),
  });
  const project = projectQuery.data?.data;

  useEffect(() => {
    if (project && definition === null) { setDefinition(project.definition); draftVersionRef.current = project.draftVersion ?? null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project]);

  useEffect(() => {
    runly.builder.getCapabilities(token).then((res) => setCapabilities(res.data)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const saveMutation = useMutation({
    // Name/description are also kept on the project row so lists and search
    // never show the creation-time values.
    mutationFn: (nextDefinition) => runly.builder.updateDefinition(id, {
      definition: nextDefinition,
      name: nextDefinition?.name?.trim() || undefined,
      description: nextDefinition?.description ?? undefined,
      expectedDraftVersion: draftVersionRef.current ?? undefined,
    }, token),
    onMutate: () => setSaveStatus("saving"),
    onSuccess: (res) => {
      if (Number.isInteger(res?.data?.draftVersion)) draftVersionRef.current = res.data.draftVersion;
      setSaveStatus("saved");
      queryClient.invalidateQueries({ queryKey: ["module-builder-project", id] });
    },
    onError: (error) => {
      setSaveStatus("error");
      const found = draftConflictOf(error);
      if (found) { setConflict(found); return; }
      toast.error(error.message ?? "No se pudo guardar el borrador.");
    },
  });

  const autosaveTimer = useRef(null);
  const lastSavedRef = useRef(null);
  useEffect(() => {
    if (definition === null) return;
    if (lastSavedRef.current === null) { lastSavedRef.current = definition; return; }
    if (JSON.stringify(lastSavedRef.current) === JSON.stringify(definition)) return;
    setSaveStatus("saving");
    clearTimeout(autosaveTimer.current);
    autosaveTimer.current = setTimeout(() => {
      lastSavedRef.current = definition;
      saveMutation.mutate(definition);
    }, AUTOSAVE_DELAY_MS);
    return () => clearTimeout(autosaveTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [definition]);

  // Preview and Publish both read the SERVER's persisted draft
  // (module-builder-service.js's previewProject/getPublishImpact/
  // publishProject all load project.definition from the DB) — but autosave
  // is debounced, so opening either right after an edit could act on the
  // pre-edit draft still sitting on the server. Flushing any pending save
  // first — and waiting for it — closes that race; the un-awaited version
  // of this (fire the mutation but don't block) is exactly what publishing
  // a stale draft looks like.
  async function flushPendingSave() {
    if (JSON.stringify(lastSavedRef.current) === JSON.stringify(definition)) return;
    clearTimeout(autosaveTimer.current);
    lastSavedRef.current = definition;
    await saveMutation.mutateAsync(definition);
  }

  // In-app navigation (the "Volver" button, tab switches) already flushes
  // via flushPendingSave(). A hard browser close/refresh during the ~1.2s
  // autosave debounce is the one path that can still lose an edit — this
  // can only warn, not guarantee a save (browsers block synchronous work in
  // beforeunload), so it's a mitigation, not a fix.
  useEffect(() => {
    function handleBeforeUnload(event) {
      if (JSON.stringify(lastSavedRef.current) === JSON.stringify(definition)) return;
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [definition]);

  const validateMutation = useMutation({
    mutationFn: () => runly.builder.validateProject(id, token),
    onSuccess: (res) => {
      setDiagnostics(res.data);
      if (res.data.valid) toast.success("El módulo es válido.");
      else toast.error(res.data.errors.length === 1 ? "Falta resolver 1 punto." : `Faltan resolver ${res.data.errors.length} puntos.`, { description: "Revisa la lista arriba de las pestañas." });
    },
    onError: (error) => toast.error(error.message ?? "No se pudo validar."),
  });

  // "Modo desarrollador": the module is extended as code (ZIP with custom
  // React screens). Converting freezes the project so a Builder publish can
  // never overwrite hand-written code; uploading a changed ZIP does it too.
  const [developerOpen, setDeveloperOpen] = useState(false);
  const [updateOpen, setUpdateOpen] = useState(false);
  const [reattachBlocked, setReattachBlocked] = useState(null);

  // Uploads and "Volver al modo visual" change the project on the server
  // (captured React screens, detached state). Reload the draft from there and
  // mark it as saved; otherwise the next autosave would overwrite it with the
  // stale local copy and drop the captured screens.
  async function reloadDefinitionFromServer() {
    const fresh = await projectQuery.refetch();
    const next = fresh.data?.data?.definition;
    if (next) {
      lastSavedRef.current = next;
      setDefinition(next);
    }
  }

  const reattachMutation = useMutation({
    mutationFn: (confirm) => runly.builder.reattachProject(id, { confirm }, token),
    onSuccess: async (result) => {
      setReattachBlocked(null);
      setDeveloperOpen(false);
      await reloadDefinitionFromServer();
      const kept = result?.data?.kept?.views ?? 0;
      toast.success("El módulo volvió al modo visual.", { description: kept ? `Se conservaron ${kept} pantalla(s) React.` : undefined });
    },
    onError: (error) => {
      const lost = error?.details?.details?.lost;
      if (error?.status === 409 && Array.isArray(lost)) setReattachBlocked({ lost, kept: error.details.details.kept });
      else toast.error(error?.message ?? "No se pudo volver al modo visual.");
    },
  });

  const installedMutation = useMutation({
    mutationFn: async () => {
      const blob = await runly.builder.installedPackage(id, token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${project?.moduleKey ?? "modulo"}-instalado.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    },
    onError: (error) => toast.error(error.message ?? "No se pudo descargar el respaldo."),
  });
  // Export and "convertir a modo desarrollador" both need a valid definition.
  // On a 422 explain the first problem in the toast and open its tab; with
  // several, "Ver todos" shows the full DiagnosticsPanel.
  function handleActionError(error, fallback) {
    const errors = error?.details?.error === "INVALID_MODULE_DEFINITION" ? error.details.details?.errors : null;
    if (!errors?.length) {
      toast.error(error?.message ?? fallback);
      return;
    }
    const first = describeDiagnostic(errors[0], definition);
    setDeveloperOpen(false);
    goSection(first.tab);
    toast.error(fallback, {
      description: errors.length > 1 ? `${first.text} Y ${errors.length - 1} punto(s) más.` : first.text,
      action: errors.length > 1
        ? { label: "Ver todos", onClick: () => setDiagnostics({ valid: false, errors, warnings: error.details.details.warnings ?? [] }) }
        : undefined,
    });
  }

  const detachMutation = useMutation({
    mutationFn: () => runly.builder.detachProject(id, token),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["module-builder-project", id] });
      toast.success("El módulo está en modo desarrollador. Descarga el ZIP para programarlo.");
    },
    onError: (error) => handleActionError(error, "No se pudo convertir a modo desarrollador."),
  });

  const exportMutation = useMutation({
    mutationFn: async () => {
      const blob = await runly.builder.exportPackage(id, token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${project?.moduleKey ?? "modulo"}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    },
    onError: (error) => handleActionError(error, "No se pudo exportar el ZIP."),
  });

  // Order matters: a settled-but-failed/empty query must win over the
  // "still loading" branch below. definition stays null forever whenever
  // project never resolves (the effect that hydrates it only runs on
  // success), so checking `definition === null` first would keep this stuck
  // on the skeleton forever instead of ever showing the real error.
  if (!projectQuery.isLoading && (projectQuery.isError || !project)) {
    return (
      <div className="p-6">
        <ErrorState title="No se encontró el proyecto" description={projectQuery.error?.message} />
      </div>
    );
  }

  if (projectQuery.isLoading || definition === null) {
    return (
      <div className="p-6 space-y-4">
        <Skeleton className="h-10 w-1/3" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  // Sections pass either an updater `(current) => next` or an already-computed next definition.
  const summary = projectSummary({ ...project, definition: definition ?? project.definition });
  const readOnly = Boolean(project.detachedAt);
  const current = sectionById(section);
  const counts = sectionCounts(definition);
  const issues = {};
  if (diagnostics && !diagnostics.valid) for (const error of diagnostics.errors) { const tab = describeDiagnostic(error, definition).tab; issues[tab] = (issues[tab] ?? 0) + 1; }

  function patchDefinition(next) {
    setDefinition((currentDefinition) => (typeof next === "function" ? next(currentDefinition) : next));
  }
  const fullBleed = (section === "data" && dataView === "diagram") || section === "forms" || section === "lists" || section === "pages" || section === "views" || section === "automations" || section === "actions";
  const dataInspector = fullBleed && section === "data" ? (
    <Suspense fallback={<Skeleton className="h-40 w-full" />}>
      <DataInspector definition={definition} onChange={patchDefinition} publishedDefinition={project.publishedDefinition} readOnly={readOnly}
        selection={{ entity: item, field: selectedField }} onSelect={selectData} command={dataCommand} onCommandHandled={() => setDataCommand(null)} onDeleteEntity={setConfirmEntity} />
    </Suspense>
  ) : null;
  const afterFlush = (fn) => () => flushPendingSave().then(fn);

  function renderSection() {
    switch (current.id) {
      case "overview":
        return <OverviewSection project={project} summary={summary} definition={definition} diagnostics={diagnostics} token={token} onGo={goSection} onValidate={afterFlush(() => validateMutation.mutate())} validating={validateMutation.isPending} />;
      case "general":
        return (
          <GeneralTab
            definition={definition}
            onChange={patchDefinition}
            capabilities={capabilities}
            readOnly={readOnly}
            editingMode={{
              published: summary.published,
              publishedVersion: project.publishedVersion,
              advanced: readOnly,
              onOpen: () => setDeveloperOpen(true),
              onDownload: afterFlush(() => exportMutation.mutate()),
              downloading: exportMutation.isPending,
            }}
          />
        );
      case "data":
        if (dataView === "diagram") {
          return <DataDesigner definition={definition} onChange={patchDefinition} readOnly={readOnly} selection={{ entity: item, field: selectedField }} onSelect={selectData} onShowList={() => setDataView("list")} />;
        }
        return <EntitiesTab definition={definition} onChange={patchDefinition} capabilities={capabilities} publishedDefinition={project.publishedDefinition} readOnly={readOnly} focusKey={item} />;
      case "forms":
        return <FormDesigner definition={definition} onChange={patchDefinition} readOnly={readOnly} entityKey={item} onSelectEntity={(key) => goSection("forms", key)} />;
      case "lists":
        return <ListDesigner definition={definition} onChange={patchDefinition} readOnly={readOnly} entityKey={item} onSelectEntity={(key) => goSection("lists", key)} capabilities={capabilities} />;
      case "views":
        return <ViewsTab definition={definition} onChange={patchDefinition} capabilities={capabilities} readOnly={readOnly} projectId={id} token={token} selectedKey={item} onSelectView={(key) => navigate({ search: workspaceSearch(location.search, "views", key) }, { replace: true })} />;
      case "pages":
        return <PagesTab definition={definition} onChange={patchDefinition} readOnly={readOnly} initialKey={item} onSelectPage={(key) => navigate({ search: workspaceSearch(location.search, "pages", key) }, { replace: true })} />;
      case "navigation":
        return <NavigationTab definition={definition} onChange={patchDefinition} capabilities={capabilities} readOnly={readOnly} />;
      case "actions":
        return <ActionsSection definition={definition} onChange={patchDefinition} readOnly={readOnly} onGo={goSection} selectedKey={item} onSelect={(key) => navigate({ search: workspaceSearch(location.search, "actions", key) }, { replace: true })} />;
      case "automations":
        return <AutomationsTab definition={definition} onChange={patchDefinition} readOnly={readOnly} published={summary.published} selectedKey={item} onSelect={(key) => navigate({ search: workspaceSearch(location.search, "automations", key) }, { replace: true })} />;
      case "connections":
        return <ConnectionsTab definition={definition} onChange={patchDefinition} readOnly={readOnly} />;
      case "permissions":
        return <PermissionsTab definition={definition} published={summary.published} />;
      case "public":
        return <PublicLinksTab definition={definition} onChange={patchDefinition} readOnly={readOnly} />;
      case "versions":
        return (
          <LifecycleTab project={project} token={token} readOnly={readOnly} flush={flushPendingSave} draftVersion={() => draftVersionRef.current}
            definition={definition} diagnostics={diagnostics} pane={RELEASE_PANES.some((entry) => entry.value === item) ? item : "overview"}
            onPane={(next) => navigate({ search: workspaceSearch(location.search, "versions", next === "overview" ? null : next) }, { replace: true })}
            onPublish={afterFlush(() => setPublishOpen(true))} onValidate={afterFlush(() => validateMutation.mutate())}
            onRestored={(res) => { draftVersionRef.current = res.draftVersion; lastSavedRef.current = res.definition; setDefinition(res.definition); }} />
        );
      default:
        return null;
    }
  }

  const topBar = (
    <WorkspaceTopBar
      summary={summary}
      saveStatus={saveStatus}
      detached={readOnly}
      validating={validateMutation.isPending}
      exporting={exportMutation.isPending}
      publishDisabled={readOnly}
      onBack={afterFlush(() => navigate("/app/m/runly.core/module-builder"))}
      onOpenSections={() => setSectionsOpen(true)}
      onPreview={afterFlush(() => setPreviewOpen(true))}
      onValidate={afterFlush(() => validateMutation.mutate())}
      onPublish={afterFlush(() => setPublishOpen(true))}
      onExport={afterFlush(() => exportMutation.mutate())}
      onAiPrompt={afterFlush(() => setAiPromptOpen(true))}
      onDeveloper={() => setDeveloperOpen(true)}
      onUpload={afterFlush(() => setUpdateOpen(true))}
    />
  );

  return (
    <>
      <WorkspaceShell
        topBar={topBar}
        section={current.id}
        onSelectSection={(id) => goSection(id)}
        counts={counts}
        issues={issues}
        navOpen={sectionsOpen}
        onNavOpenChange={setSectionsOpen}
        fullBleed={fullBleed}
        inspector={dataInspector}
        inspectorTitle={item ? "Propiedades de la entidad" : "Modelo de datos"}
        inspectorWide
        compactInspectorOpen={compactInspector}
        onCompactInspectorChange={setCompactInspector}
      >
        <div className={fullBleed ? "flex min-h-0 flex-1 flex-col" : "space-y-4"}>
          {readOnly && current.id !== "overview" && (
            <Alert>
              <Code2 className="h-4 w-4" />
              <AlertTitle>Modo desarrollador</AlertTitle>
              <AlertDescription>Este módulo se edita como código, así que el Builder ya no lo modifica ni lo publica. Abre «Modo desarrollador» desde el menú de la barra superior.</AlertDescription>
            </Alert>
          )}

          {diagnostics && !diagnostics.valid && (
            <DiagnosticsPanel diagnostics={diagnostics} definition={definition} onGoToTab={goSection} onDismiss={() => setDiagnostics(null)} />
          )}

          {!fullBleed && (
            <PageHeader compact eyebrow={current.groupLabel} title={current.label} description={current.hint}
              actions={current.id === "data" ? <Button type="button" size="sm" variant="outline" onClick={() => setDataView("diagram")}><Network className="h-4 w-4" />Ver diagrama</Button> : undefined} />
          )}

          <Suspense fallback={<div className="space-y-3 p-4"><Skeleton className="h-10 w-1/3" /><Skeleton className="h-64 w-full" /></div>}>
            {renderSection()}
          </Suspense>
        </div>
      </WorkspaceShell>

      <ConfirmDialog
        open={Boolean(confirmEntity)}
        onOpenChange={(open) => !open && setConfirmEntity(null)}
        title="Eliminar entidad"
        description={`Se eliminará "${confirmEntity?.label}", sus vistas y su acceso del menú del borrador. Las relaciones de otras entidades hacia ella deberán ajustarse antes de publicar.`}
        confirmLabel="Eliminar"
        onConfirm={() => { patchDefinition((d) => removeEntity(d, confirmEntity.key)); setConfirmEntity(null); selectData(null, null); }}
      />

      <DraftConflictDialog conflict={conflict} localDefinition={definition}
        onClose={() => setConflict(null)}
        onUseServer={() => { draftVersionRef.current = conflict.currentDraftVersion; lastSavedRef.current = conflict.serverDefinition; setDefinition(conflict.serverDefinition); setSaveStatus("saved"); setConflict(null); }}
        onKeepMine={() => { draftVersionRef.current = conflict.currentDraftVersion; setConflict(null); lastSavedRef.current = definition; saveMutation.mutate(definition); }}
        onDownloadMine={() => { const url = URL.createObjectURL(new Blob([JSON.stringify(definition, null, 2)], { type: "application/json" })); const a = document.createElement("a"); a.href = url; a.download = `${project.moduleKey}-mis-cambios.json`; a.click(); URL.revokeObjectURL(url); }} />

      <ExternalAiPromptDialog
        open={aiPromptOpen}
        onOpenChange={setAiPromptOpen}
        projectId={id}
        token={token}
        onDownload={() => exportMutation.mutate()}
        downloading={exportMutation.isPending}
      />

      <DeveloperModeDialog
        open={developerOpen}
        onOpenChange={(next) => {
          setDeveloperOpen(next);
          if (!next) setReattachBlocked(null);
        }}
        advanced={readOnly}
        onDownload={afterFlush(() => exportMutation.mutate())}
        downloading={exportMutation.isPending}
        converting={detachMutation.isPending}
        onConvert={afterFlush(() => detachMutation.mutate(undefined, { onSuccess: () => setDeveloperOpen(false) }))}
        onUpload={isPlatformOwner ? () => {
          setDeveloperOpen(false);
          flushPendingSave().then(() => setUpdateOpen(true));
        } : null}
        uploadReserved={!isPlatformOwner}
        onReattach={(confirm) => reattachMutation.mutate(confirm)}
        reattaching={reattachMutation.isPending}
        reattachBlocked={reattachBlocked}
        onDownloadInstalled={() => installedMutation.mutate()}
        downloadingInstalled={installedMutation.isPending}
      />

      <UploadModuleSheet
        open={updateOpen}
        onOpenChange={setUpdateOpen}
        fixedModuleKey={project.moduleKey}
        title={`Subir actualización de ${summary.name}`}
        onSuccess={reloadDefinitionFromServer}
      />

      <PreviewSheet open={previewOpen} onOpenChange={setPreviewOpen} projectId={id} token={token} definition={definition} />
      <PublishDialog
        open={publishOpen}
        onOpenChange={setPublishOpen}
        projectId={id}
        token={token}
        moduleKey={project.moduleKey}
        definition={definition}
        publishedDefinition={project.publishedDefinition}
        publishedVersion={project.publishedVersion}
        // The dialog already saved this version before publishing; marking it
        // as saved keeps autosave from re-saving (which would flip the project
        // back to DRAFT right after the publish).
        onVersionChange={(version) => setDefinition((currentDefinition) => {
          const next = { ...currentDefinition, version };
          lastSavedRef.current = next;
          return next;
        })}
        onPublished={() => {
          // Publishing assigns stable field ids on the server: reload the draft
          // so renames keep their data and autosave does not drop the ids.
          reloadDefinitionFromServer();
          queryClient.invalidateQueries({ queryKey: ["module-builder-project", id] });
          queryClient.invalidateQueries({ queryKey: ["modules"] });
          // The sidebar/menu and module screens read these, not ["modules"];
          // without them a freshly published module only appeared after a
          // full page reload. Same set ModuleCatalog invalidates on install.
          queryClient.invalidateQueries({ queryKey: ["runtime-modules"] });
          queryClient.invalidateQueries({ queryKey: ["blueprints"] });
        }}
      />
    </>
  );
}
