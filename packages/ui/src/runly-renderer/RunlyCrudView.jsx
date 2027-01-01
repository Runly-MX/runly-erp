import { useRuntimeFetch } from '../lib/module-runtime/RuntimeAdapters.jsx';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { resolveRecordLabel } from "./record-label.js";
import { withDetailFieldTypes, withSelectColumnOptions } from "./table-select-columns.js";
import { ArrowLeft, Share2 } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "../components/Alert.jsx";
import { Button } from "../components/Button.jsx";
import { DetailActionBar } from "../components/DetailActionBar.jsx";
import { PageHeader } from "../components/PageHeader.jsx";
import { RecordHeader } from "../components/RecordHeader.jsx";
import { RecordShareDialog } from "../components/RecordShareDialog.jsx";
import { recordShareUrl } from "../lib/record-share.js";
import { DetailSkeleton, FormSkeleton } from "../components/Skeleton.jsx";
import { ConfirmDialog } from "../components/ConfirmDialog.jsx";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../components/Sheet.jsx";
import { RunlyDetail } from "./RunlyDetail.jsx";
import { RunlyForm } from "./RunlyForm.jsx";
import { RunlyTable } from "./RunlyTable.jsx";
import {
  shouldUsePageMode,
  resolveAccentColor,
  resolveFormMode,
} from "./renderer-adapters.js";
import { buildApiHeaders } from "../lib/apiHeaders.js";
import { getApiPath, isActionVisible, joinUrl, replacePathTokens, resolveIdFromRow } from "./crud-view-utils.js";
import { RecordSplitView } from "./RecordSplitView.jsx";
import { RecordListPane } from "./RecordListPane.jsx";

const MODES = new Set(["list", "create", "detail", "edit"]);

export const RunlyCrudView = forwardRef(function RunlyCrudView({
  tableBlueprint,
  // TABLE for the list beside the record, when it is not `tableBlueprint`.
  listBlueprint = null,
  formBlueprint,
  detailBlueprint,
  fields,
  token,
  companyId = null,
  apiBaseUrl,
  componentRegistry = null,
  suppressToolbarCreate = false,
  // Show the create action inside the empty state even when the toolbar one is hidden.
  showEmptyCreate = false,
  initialMode = "list",
  recordId = null,
  module = null,
  blueprints = null,
  resolveBlueprintByKey = null,
  onNavigate,
  onCreateSuccess,
  onEditSuccess,
  onDeleteSuccess,
  // Bumped by the caller after a mutation this view doesn't own itself (e.g.
  // a custom create Sheet outside RunlyCrudView's built-in form) to force the
  // table to refetch — the table has no react-query cache to invalidate.
  refreshSignal: externalRefreshSignal = 0,
  // Host-provided detail actions: [{ key, label, onClick(record) }] (e.g. the
  // "Compartir" public-links action added by BlueprintCrudScreen).
  extraDetailActions = [],
  // Declarative module actions on the list: per-row menu items and selection (bulk) actions.
  extraRowActions = null,
  bulkActions = undefined,
  // Page-mode create / detail / edit use the sticky RecordHeader (breadcrumb,
  // title and actions). false keeps the plain compact PageHeader.
  recordHeader = true,
  // (id) => URL of a record: real links in the list and the "Compartir" link.
  recordHref = null,
  // (record) => node with the record's links without an account, or null.
  shareContent = null,
  // (record) => { summary, activity, related } nodes for the record tabs.
  detailExtras = null,
  // Wide screens show the list beside the record (needs recordHref and an onNavigate that follows the URL).
  splitView = true,
}, ref) {
  const runtimeFetch = useRuntimeFetch();
  const tableApiPath = getApiPath(tableBlueprint);
  const resolvedInitialMode = MODES.has(initialMode) ? initialMode : "list";
  const accentColor = resolveAccentColor(module, tableBlueprint);

  const currentFormBlueprint = formBlueprint ?? tableBlueprint;
  const currentDetailBlueprint = useMemo(
    () => (detailBlueprint ? withDetailFieldTypes(detailBlueprint, formBlueprint) : tableBlueprint),
    [detailBlueprint, formBlueprint, tableBlueprint],
  );
  // Record titles from name keys / declared title field / first text field —
  // never the record id (record-label.js).
  const tableWithSelects = useMemo(() => withSelectColumnOptions(tableBlueprint, formBlueprint), [tableBlueprint, formBlueprint]);
  const resolveRowLabel = (row) => resolveRecordLabel(row, [currentDetailBlueprint, currentFormBlueprint, tableBlueprint]);
  const formMode = useMemo(
    () => resolveFormMode(currentFormBlueprint?.schema),
    [currentFormBlueprint],
  );

  const pageMode = useMemo(
    () =>
      formMode === "page"
        ? true
        : formMode === "sheet"
          ? false
          : shouldUsePageMode(currentFormBlueprint?.schema, fields),
    [currentFormBlueprint, fields, formMode],
  );

  const [mode, setMode] = useState(resolvedInitialMode);
  const [activeRecordId, setActiveRecordId] = useState(recordId ?? null);
  const [recordData, setRecordData] = useState(null);
  const [loadingRecord, setLoadingRecord] = useState(false);
  const [recordError, setRecordError] = useState("");
  const [headerActionLoadingKey, setHeaderActionLoadingKey] = useState("");
  const [refreshSignal, setRefreshSignal] = useState(0);

  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [pendingDeleteRow, setPendingDeleteRow] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const shouldOpenSheet =
    !pageMode && (mode === "create" || mode === "detail" || mode === "edit");
  const showPageContent =
    mode === "create" || mode === "detail" || mode === "edit";

  useEffect(() => {
    setMode(resolvedInitialMode);
  }, [resolvedInitialMode]);

  useEffect(() => {
    setActiveRecordId(recordId ?? null);
  }, [recordId]);

  const onNavigateRef = useRef(onNavigate);
  useEffect(() => {
    onNavigateRef.current = onNavigate;
  });

  useEffect(() => {
    onNavigateRef.current?.({ mode, recordId: activeRecordId ?? null });
  }, [activeRecordId, mode]);

  // Only the latest read wins when records are switched quickly.
  const fetchSeqRef = useRef(0);
  const fetchRecord = useCallback(
    async (nextRecordId, { silent = false } = {}) => {
      if (!tableApiPath || !nextRecordId) return;
      const seq = ++fetchSeqRef.current;
      if (!silent) setLoadingRecord(true);
      setRecordError("");
      try {
        const endpoint = `${joinUrl(apiBaseUrl, tableApiPath)}/${encodeURIComponent(String(nextRecordId))}`;
        const response = await runtimeFetch(endpoint, {
          method: "GET",
          headers: buildApiHeaders(token, companyId),
        });
        if (!response.ok) {
          const text = await response.text();
          let message = "No se pudo cargar el registro.";
          try {
            const parsed = text ? JSON.parse(text) : null;
            if (parsed?.error) message = parsed.error;
          } catch {
            if (text) message = text;
          }
          throw new Error(message);
        }
        const payload = await response.json();
        if (seq !== fetchSeqRef.current) return;
        setRecordData(payload?.data ?? null);
      } catch (err) {
        // A failed background refresh keeps what is on screen.
        if (!silent && seq === fetchSeqRef.current) {
          setRecordData(null);
          setRecordError(
            err instanceof Error ? err.message : "No se pudo cargar el registro.",
          );
        }
      } finally {
        if (seq === fetchSeqRef.current) setLoadingRecord(false);
      }
    },
    [runtimeFetch, apiBaseUrl, tableApiPath, token, companyId],
  );

  // External refresh (e.g. a realtime push): re-read an open detail quietly.
  useEffect(() => {
    if (!externalRefreshSignal) return;
    if (mode === "detail" && activeRecordId) fetchRecord(activeRecordId, { silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalRefreshSignal]);

  useEffect(() => {
    if ((mode === "detail" || mode === "edit") && activeRecordId) {
      fetchRecord(activeRecordId);
      return;
    }
    setRecordData(null);
    setRecordError("");
    setLoadingRecord(false);
  }, [activeRecordId, fetchRecord, mode]);

  const goToList = () => {
    setMode("list");
    setRecordError("");
    setLoadingRecord(false);
  };

  const openCreate = () => {
    if (!currentFormBlueprint) return;
    setMode("create");
  };

  const openDetail = (row) => {
    const nextId = resolveIdFromRow(row);
    if (!nextId) return;
    // In sheet (non-page) mode, delegate to the parent navigator immediately so
    // the route transition begins before this component re-renders. This prevents
    // the sheet from flashing open for one frame before the navigation lands.
    if (!pageMode && onNavigateRef.current) {
      onNavigateRef.current({ mode: "detail", recordId: nextId });
      return;
    }
    setActiveRecordId(nextId);
    setMode("detail");
  };

  const openEdit = (row) => {
    const nextId = resolveIdFromRow(row);
    if (!nextId) return;
    // Same early-navigate pattern as openDetail.
    if (!pageMode && onNavigateRef.current) {
      onNavigateRef.current({ mode: "edit", recordId: nextId });
      return;
    }
    setActiveRecordId(nextId);
    setMode("edit");
  };

  // Expose imperative API so parent shells can trigger navigation without URL changes.
  useImperativeHandle(ref, () => ({
    openCreate() {
      if (!currentFormBlueprint) return;
      setMode("create");
      setActiveRecordId(null);
      setRecordData(null);
    },
    openDetail(id) {
      if (!id) return;
      setActiveRecordId(id);
      setMode("detail");
    },
    openEdit(id) {
      if (!id) return;
      setActiveRecordId(id);
      setMode("edit");
    },
    goToList() {
      goToList();
    },
  }), [currentFormBlueprint]);

  const requestDelete = (row) => {
    setPendingDeleteRow(row);
    setDeleteConfirmOpen(true);
  };

  // Soft-delete entities (rows carry `enabled`, e.g. Builder modules) only
  // expose PATCH /:id/enabled; there is no DELETE route for them.
  const pendingIsSoftDelete = Boolean(pendingDeleteRow) && Object.prototype.hasOwnProperty.call(pendingDeleteRow, "enabled");

  const confirmDelete = async () => {
    const id = resolveIdFromRow(pendingDeleteRow);
    if (!id || !tableApiPath) return;
    setDeleting(true);
    try {
      const endpoint = `${joinUrl(apiBaseUrl, tableApiPath)}/${encodeURIComponent(String(id))}`;
      const response = pendingIsSoftDelete
        ? await runtimeFetch(`${endpoint}/enabled`, {
            method: "PATCH",
            headers: { ...buildApiHeaders(token, companyId), "Content-Type": "application/json" },
            body: JSON.stringify({ enabled: false }),
          })
        : await runtimeFetch(endpoint, {
            method: "DELETE",
            headers: buildApiHeaders(token, companyId),
          });
      if (!response.ok) {
        const text = await response.text();
        let message = "No se pudo eliminar el registro.";
        try {
          const parsed = text ? JSON.parse(text) : null;
          if (parsed?.error) message = parsed.error;
        } catch {
          if (text) message = text;
        }
        throw new Error(message);
      }
      setDeleteConfirmOpen(false);
      setPendingDeleteRow(null);
      setRefreshSignal((c) => c + 1);
      onDeleteSuccess?.();
    } catch (err) {
      setRecordError(
        err instanceof Error ? err.message : "No se pudo eliminar el registro.",
      );
      setDeleteConfirmOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  const handleFormSuccess = (result) => {
    const wasCreate = mode === "create";
    goToList();
    setActiveRecordId(null);
    setRefreshSignal((c) => c + 1);
    if (wasCreate) onCreateSuccess?.(result);
    else onEditSuccess?.(result);
  };

  const detailHeaderActions = useMemo(() => {
    const actions = currentDetailBlueprint?.schema?.headerActions;
    return Array.isArray(actions) ? actions : [];
  }, [currentDetailBlueprint]);

  const executeHeaderAction = useCallback(
    async (action) => {
      if (!action || !recordData) return;
      const recordId = resolveIdFromRow(recordData);
      if (!recordId) return;
      const actionKey = String(action.key ?? action.label ?? "action");
      const method = String(action.method ?? "POST").toUpperCase();
      const endpointPath = replacePathTokens(action.pathTemplate ?? "", { id: recordId });
      if (!endpointPath) return;

      setHeaderActionLoadingKey(actionKey);
      setRecordError("");
      try {
        const response = await runtimeFetch(joinUrl(apiBaseUrl, endpointPath), {
          method,
          headers: buildApiHeaders(token, companyId),
        });
        if (!response.ok) {
          const text = await response.text();
          let message = "No se pudo ejecutar la accion.";
          try {
            const parsed = text ? JSON.parse(text) : null;
            if (parsed?.error) message = parsed.error;
          } catch {
            if (text) message = text;
          }
          throw new Error(message);
        }

        if (action.download === true) {
          const blob = await response.blob();
          const objectUrl = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = objectUrl;
          link.download = String(action.downloadFileName ?? `${recordId}.pdf`);
          document.body.appendChild(link);
          link.click();
          link.remove();
          URL.revokeObjectURL(objectUrl);
        }

        if (action.refreshAfter !== false) {
          await fetchRecord(recordId);
          setRefreshSignal((count) => count + 1);
        }
      } catch (error) {
        setRecordError(
          error instanceof Error ? error.message : "No se pudo ejecutar la accion.",
        );
      } finally {
        setHeaderActionLoadingKey("");
      }
    },
    [runtimeFetch, apiBaseUrl, fetchRecord, recordData, token, companyId],
  );

  const collectionLabel = tableBlueprint?.schema?.title ?? tableBlueprint?.title ?? null;
  const moduleLabel = module?.name ?? module?.manifest?.name ?? null;
  const headerCrumbs = (current) => [
    ...(moduleLabel ? [{ label: moduleLabel }] : []),
    ...(collectionLabel ? [{ label: collectionLabel, onClick: goToList }] : [{ label: "Lista", onClick: goToList }]),
    ...(current ? [{ label: current }] : []),
  ];

  const renderRecordLoadingOrError = () => {
    if (loadingRecord) {
      return mode === "detail" ? <DetailSkeleton kpis={0} mainCards={2} asideCards={1} /> : <FormSkeleton />;
    }
    if (recordError) {
      return (
        <Alert variant="destructive">
          <AlertTitle>Error</AlertTitle>
          <AlertDescription>{recordError}</AlertDescription>
        </Alert>
      );
    }
    return null;
  };

  if (!tableApiPath) {
    return (
      <Alert variant="warning">
        <AlertTitle>Vista sin configuración</AlertTitle>
        <AlertDescription>
          La vista de tabla no tiene <code>schema.apiPath</code>. No se puede
          renderizar el CRUD.
        </AlertDescription>
      </Alert>
    );
  }

  // "Compartir" for the views without a RecordHeader share action.
  const publicShare = recordData ? (shareContent?.(recordData) ?? null) : null;
  const canShare =
    Boolean(recordData) &&
    (pageMode || Boolean(recordHref) || Boolean(publicShare)) &&
    !extraDetailActions.some((action) => action.key === "share" && (!action.isVisible || action.isVisible(recordData)));
  const shareUrl = () => {
    const href = recordHref ? recordHref(activeRecordId) : pageMode ? window.location.href : null;
    return recordShareUrl(href, window.location.origin);
  };
  const deleteLabel = pendingDeleteRow ? (resolveRowLabel(pendingDeleteRow) ?? "este registro") : "";

  return (
    <div className="space-y-4">
      {/* Page mode: show form/detail directly in page, hide table */}
      {pageMode && showPageContent ? (
        <div className="space-y-4">
          {mode === "create" && currentFormBlueprint && (
            <>
              {recordHeader ? (
                <RecordHeader
                  crumbs={headerCrumbs("Nuevo")}
                  title={
                    currentFormBlueprint?.schema?.title ??
                    currentFormBlueprint?.title ??
                    tableBlueprint?.schema?.actions?.[0]?.label ??
                    "Nuevo registro"
                  }
                  actions={[
                    { key: "cancel", label: "Cancelar", onClick: goToList },
                    { key: "save", label: "Guardar", type: "submit", form: "runly-crud-form" },
                  ]}
                />
              ) : (
                <PageHeader
                  compact
                  title={
                    currentFormBlueprint?.schema?.title ??
                    currentFormBlueprint?.title ??
                    tableBlueprint?.schema?.actions?.[0]?.label ??
                    "Nuevo registro"
                  }
                  actions={
                    <div className="flex flex-wrap items-center gap-2">
                      <Button variant="outline" size="sm" onClick={goToList}>
                        Cancelar
                      </Button>
                      <Button type="submit" form="runly-crud-form" size="sm">
                        Guardar
                      </Button>
                    </div>
                  }
                />
              )}
              <RunlyForm
                id="runly-crud-form"
                blueprint={currentFormBlueprint}
                fields={fields}
                initialData={{}}
                mode="create"
                token={token}
                companyId={companyId}
                apiBaseUrl={apiBaseUrl}
                blueprints={blueprints}
                resolveBlueprintByKey={resolveBlueprintByKey}
                onSuccess={handleFormSuccess}
                onCancel={goToList}
              />
            </>
          )}

          {mode === "detail" && currentDetailBlueprint && (
            <RecordSplitView
              enabled={splitView && recordHeader && Boolean(recordHref) && Boolean(onNavigate)}
              storageKey={module?.key ?? tableApiPath.split("/")[1] ?? "records"}
              pane={(onHide) => (
                <RecordListPane
                  blueprint={listBlueprint ?? tableWithSelects}
                  token={token}
                  companyId={companyId}
                  apiBaseUrl={apiBaseUrl}
                  activeId={activeRecordId}
                  recordHref={recordHref}
                  // Replace: Back returns to the list, not to the previous record.
                  onSelect={(id) => onNavigateRef.current?.({ mode: "detail", recordId: id, replace: true })}
                  onHide={onHide}
                  refreshSignal={refreshSignal + externalRefreshSignal}
                />
              )}
            >
            {(showListAction) => {
            const heroEnabled = Boolean(currentDetailBlueprint?.schema?.hero);
            const detailActions = (
              <DetailActionBar
                primary={
                  currentFormBlueprint
                    ? { label: "Editar", onClick: () => setMode("edit") }
                    : null
                }
                secondary={[
                  {
                    label: "Volver",
                    icon: <ArrowLeft className="h-4 w-4" />,
                    onClick: goToList,
                  },
                  ...(canShare
                    ? [{ label: "Compartir", icon: <Share2 className="h-4 w-4" />, onClick: () => setShareOpen(true) }]
                    : []),
                  ...extraDetailActions.filter((action) => !action.isVisible || action.isVisible(recordData)).map((action) => ({
                    label: action.label,
                    icon: action.icon,
                    onClick: () => action.onClick(recordData),
                  })),
                  ...detailHeaderActions
                    .filter((action) => isActionVisible(action, recordData))
                    .map((action) => {
                      const actionKey = String(action.key ?? action.label ?? "action");
                      return {
                        label: action.label ?? "Accion",
                        onClick: () => executeHeaderAction(action),
                        loading: headerActionLoadingKey === actionKey,
                        destructive: action.variant === "destructive",
                      };
                    }),
                ]}
              />
            );
            const detailTitle =
              (recordData ? resolveRowLabel(recordData) : null)
                ?? (currentDetailBlueprint?.schema?.title ?? currentDetailBlueprint?.title ?? "Detalle");
            const recordActions = [
              ...(showListAction ? [showListAction] : []),
              ...(currentFormBlueprint
                ? [{ key: "edit", label: "Editar", variant: "default", onClick: () => setMode("edit") }]
                : []),
              { key: "back", label: "Volver", icon: <ArrowLeft className="h-4 w-4" />, placement: "collapse", onClick: goToList },
              ...extraDetailActions.filter((action) => !action.isVisible || action.isVisible(recordData)).map((action) => ({
                key: action.key ?? action.label,
                label: action.label,
                icon: action.icon,
                placement: "menu",
                onClick: () => action.onClick(recordData),
              })),
              ...detailHeaderActions
                .filter((action) => isActionVisible(action, recordData))
                .map((action) => {
                  const actionKey = String(action.key ?? action.label ?? "action");
                  return {
                    key: actionKey,
                    label: action.label ?? "Accion",
                    placement: "menu",
                    loading: headerActionLoadingKey === actionKey,
                    destructive: action.variant === "destructive",
                    onClick: () => executeHeaderAction(action),
                  };
                }),
            ];
            return (
              <>
                {recordHeader ? (
                  <RecordHeader
                    crumbs={headerCrumbs(detailTitle)}
                    title={detailTitle}
                    subtitle={heroEnabled ? null : (currentDetailBlueprint?.schema?.title ?? currentDetailBlueprint?.title ?? null)}
                    actions={recordActions}
                    titleOnScroll={heroEnabled}
                    share={recordData ? {
                      title: detailTitle,
                      url: recordHref ? recordHref(activeRecordId) : undefined,
                      content: publicShare,
                    } : undefined}
                  />
                ) : null}
                {!recordHeader && !heroEnabled && (
                  <PageHeader
                    compact
                    eyebrow={
                      currentDetailBlueprint?.schema?.title ??
                      currentDetailBlueprint?.title ??
                      null
                    }
                    title={
                      (recordData ? resolveRowLabel(recordData) : null)
                        ?? (currentDetailBlueprint?.schema?.title ??
                          currentDetailBlueprint?.title ??
                          "Detalle")
                    }
                    actions={detailActions}
                  />
                )}
                {renderRecordLoadingOrError() ??
                  (recordData && (
                    <RunlyDetail
                      blueprint={currentDetailBlueprint}
                      fields={fields}
                      data={recordData}
                      accentColor={accentColor}
                      token={token}
                companyId={companyId}
                      apiBaseUrl={apiBaseUrl}
                      componentRegistry={componentRegistry}
                      onBack={heroEnabled && !recordHeader ? goToList : undefined}
                      heroActions={heroEnabled ? (recordHeader ? false : detailActions) : undefined}
                      onFill={currentFormBlueprint ? () => setMode("edit") : undefined}
                      extras={detailExtras?.(recordData)}
                    />
                  ))}
              </>
            );
            }}
            </RecordSplitView>
          )}

          {mode === "edit" && currentFormBlueprint && (
            <>
              {recordHeader ? (
                <RecordHeader
                  crumbs={headerCrumbs((recordData ? resolveRowLabel(recordData) : null) ?? "Editar")}
                  title={(recordData ? resolveRowLabel(recordData) : null) ?? "Editar registro"}
                  subtitle="Editar"
                  actions={[
                    { key: "cancel", label: "Cancelar", onClick: goToList },
                    { key: "save", label: "Guardar cambios", type: "submit", form: "runly-crud-form" },
                  ]}
                />
              ) : (
                <PageHeader
                  compact
                  eyebrow={
                    currentFormBlueprint?.schema?.title ??
                    currentFormBlueprint?.title ??
                    null
                  }
                  title={(recordData ? resolveRowLabel(recordData) : null) ?? "Editar registro"}
                  actions={
                    <div className="flex flex-wrap items-center gap-2">
                      <Button variant="outline" size="sm" onClick={goToList}>
                        Cancelar
                      </Button>
                      <Button type="submit" form="runly-crud-form" size="sm">
                        Guardar cambios
                      </Button>
                    </div>
                  }
                />
              )}
              {renderRecordLoadingOrError() ??
                (recordData && (
                  <RunlyForm
                    id="runly-crud-form"
                    blueprint={currentFormBlueprint}
                    fields={fields}
                    initialData={recordData}
                    mode="edit"
                    token={token}
                companyId={companyId}
                    apiBaseUrl={apiBaseUrl}
                    blueprints={blueprints}
                    resolveBlueprintByKey={resolveBlueprintByKey}
                    onSuccess={handleFormSuccess}
                    onCancel={goToList}
                  />
                ))}
            </>
          )}
        </div>
      ) : (
        /* Normal mode: table always visible, sheet for create/detail/edit */
        <>
          <RunlyTable
            key={tableBlueprint?.key ?? tableApiPath}
            blueprint={tableWithSelects}
            token={token}
                companyId={companyId}
            apiBaseUrl={apiBaseUrl}
            componentRegistry={componentRegistry}
            accentColor={accentColor}
            onCreate={
              !suppressToolbarCreate && currentFormBlueprint
                ? openCreate
                : undefined
            }
            onEmptyCreate={showEmptyCreate && currentFormBlueprint ? openCreate : undefined}
            onView={currentDetailBlueprint ? openDetail : undefined}
            rowHref={recordHref ? (row) => {
              const id = resolveIdFromRow(row);
              return id ? recordHref(id) : null;
            } : null}
            onEdit={currentFormBlueprint ? openEdit : undefined}
            onDelete={requestDelete}
            extraRowActions={extraRowActions}
            {...(bulkActions ? { bulkActions } : {})}
            refreshSignal={refreshSignal + externalRefreshSignal}
          />

          <Sheet
            open={shouldOpenSheet}
            onOpenChange={(open) => {
              if (!open && !pageMode) goToList();
            }}
          >
            <SheetContent side="right" className="w-full sm:max-w-2xl flex flex-col">
              {mode === "create" && currentFormBlueprint && (
                <>
                  <SheetHeader className="shrink-0">
                    <SheetTitle>
                      {currentFormBlueprint?.title
                        ?? tableBlueprint?.schema?.actions?.[0]?.label
                        ?? "Nuevo registro"}
                    </SheetTitle>
                    <SheetDescription>
                      Completa la información y guarda los cambios.
                    </SheetDescription>
                  </SheetHeader>
                  <div className="md:flex-1 md:min-h-0 md:overflow-y-auto pr-1">
                    <RunlyForm
                      blueprint={currentFormBlueprint}
                      fields={fields}
                      initialData={{}}
                      mode="create"
                      token={token}
                companyId={companyId}
                      apiBaseUrl={apiBaseUrl}
                      blueprints={blueprints}
                      resolveBlueprintByKey={resolveBlueprintByKey}
                      onSuccess={handleFormSuccess}
                      onCancel={goToList}
                    />
                  </div>
                </>
              )}

              {mode === "detail" && currentDetailBlueprint && (
                <>
                  <SheetHeader className="shrink-0">
                    <SheetTitle>
                      {resolveRowLabel(recordData)
                        ?? currentDetailBlueprint?.title
                        ?? "Detalle"}
                    </SheetTitle>
                    <SheetDescription>
                      Información del registro seleccionado.
                    </SheetDescription>
                  </SheetHeader>
                  {(extraDetailActions.length > 0 && recordData) || canShare ? (
                    <div className="flex shrink-0 flex-wrap gap-2">
                      {canShare ? (
                        <Button variant="outline" size="sm" onClick={() => setShareOpen(true)}>
                          <Share2 className="h-4 w-4" />
                          Compartir
                        </Button>
                      ) : null}
                      {extraDetailActions.filter((action) => !action.isVisible || action.isVisible(recordData)).map((action) => (
                        <Button key={action.key ?? action.label} variant="outline" size="sm" onClick={() => action.onClick(recordData)}>
                          {action.icon}
                          {action.label}
                        </Button>
                      ))}
                    </div>
                  ) : null}
                  <div className="md:flex-1 md:min-h-0 md:overflow-y-auto pr-1">
                    {renderRecordLoadingOrError() ??
                      (recordData && (
                        <RunlyDetail
                          blueprint={currentDetailBlueprint}
                          fields={fields}
                          data={recordData}
                          accentColor={accentColor}
                          token={token}
                companyId={companyId}
                          apiBaseUrl={apiBaseUrl}
                          onFill={currentFormBlueprint ? () => setMode("edit") : undefined}
                          extras={detailExtras?.(recordData)}
                          onEdit={
                            currentFormBlueprint
                              ? () => setMode("edit")
                              : undefined
                          }
                        />
                      ))}
                  </div>
                </>
              )}

              {mode === "edit" && currentFormBlueprint && (
                <>
                  <SheetHeader className="shrink-0">
                    <SheetTitle>
                      {resolveRowLabel(recordData)
                        ? `Editar: ${resolveRowLabel(recordData)}`
                        : (currentFormBlueprint?.title ?? "Editar registro")}
                    </SheetTitle>
                    <SheetDescription>
                      Actualiza la información del registro.
                    </SheetDescription>
                  </SheetHeader>
                  <div className="md:flex-1 md:min-h-0 md:overflow-y-auto pr-1">
                    {renderRecordLoadingOrError() ??
                      (recordData && (
                        <RunlyForm
                          blueprint={currentFormBlueprint}
                          fields={fields}
                          initialData={recordData}
                          mode="edit"
                          token={token}
                companyId={companyId}
                          apiBaseUrl={apiBaseUrl}
                          blueprints={blueprints}
                          resolveBlueprintByKey={resolveBlueprintByKey}
                          onSuccess={handleFormSuccess}
                          onCancel={goToList}
                        />
                      ))}
                  </div>
                </>
              )}
            </SheetContent>
          </Sheet>
        </>
      )}

      {shareOpen && canShare ? (
        <RecordShareDialog
          open
          onOpenChange={setShareOpen}
          title={resolveRowLabel(recordData) ?? currentDetailBlueprint?.title ?? "Registro"}
          url={shareUrl()}
        >
          {publicShare}
        </RecordShareDialog>
      ) : null}

      <ConfirmDialog
        open={deleteConfirmOpen}
        onOpenChange={setDeleteConfirmOpen}
        title={pendingIsSoftDelete ? "Desactivar registro" : "Eliminar registro"}
        description={pendingIsSoftDelete
          ? "Dejará de mostrarse en la lista; sus datos se conservan. ¿Deseas continuar?"
          : "Esta acción no se puede deshacer. ¿Deseas continuar?"}
        detail={deleteLabel || undefined}
        confirmLabel={pendingIsSoftDelete ? "Desactivar" : "Eliminar"}
        cancelLabel="Cancelar"
        loading={deleting}
        onConfirm={confirmDelete}
      />
    </div>
  );
});
