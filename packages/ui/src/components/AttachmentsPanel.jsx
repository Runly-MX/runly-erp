import { useEffect, useMemo, useRef, useState } from "react";
import { LayoutGrid, List, Upload } from "lucide-react";
import { LoadingState } from "./LoadingState.jsx";
import { Alert, AlertDescription, AlertTitle } from "./Alert.jsx";
import { Input } from "./Input.jsx";
import { AdvancedFileViewer } from "./AdvancedFileViewer.jsx";
import { useAttachmentsController } from "../hooks/useAttachmentsController.js";
import { PendingCard, isImageItem, isMediaItem } from "./attachments/file-cards.jsx";
import { AssociatedFilesList } from "./attachments/media-grid.jsx";
import { coverTexts, moveItem, reorderPayload } from "../lib/attachment-order.js";

function normalizePlacement(value) {
  const placement = String(value ?? "embedded")
    .trim()
    .toLowerCase();
  return placement === "aside" ? "aside" : "embedded";
}

export function AttachmentsPanel({
  apiBaseUrl,
  token,
  companyId = null,
  recordId,
  config,
  context = "detail",
  disabled = false,
  readOnly = false,
  showHeading = true,
  showViewToggle = false,
  defaultViewMode = "grid",
  className = "",
  onError,
  onChange,
  onPendingChange,
  onControllerReady,
  canRemoveItem = () => true,
  // false: a viewing screen may add, reorder and pick the cover, but not delete.
  allowRemove = true,
  // false: do not accept files dropped anywhere on the window.
  windowDrop = true,
  prefetchedData,
}) {
  const controller = useAttachmentsController({
    apiBaseUrl,
    token,
    companyId,
    recordId,
    config,
    context,
    disabled,
    readOnly,
    onError,
    onChange,
    onPendingChange,
    prefetchedData,
  });

  const [documentType, setDocumentType] = useState("");
  const [documentLabel, setDocumentLabel] = useState("");
  const [removingId, setRemovingId] = useState(null);
  const [openingId, setOpeningId] = useState(null);
  const [downloadingId, setDownloadingId] = useState(null);
  const [openingPendingId, setOpeningPendingId] = useState(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [thumbUrlsByAssetId, setThumbUrlsByAssetId] = useState({});
  const [viewerIndex, setViewerIndex] = useState(0);
  const [localView, setLocalView] = useState(defaultViewMode);
  const fileInputRef = useRef(null);
  const rootRef = useRef(null);
  const dropzonePlacement = normalizePlacement(config?.placement);

  useEffect(() => {
    if (typeof onControllerReady !== "function") return undefined;
    onControllerReady(controller);
    return () => onControllerReady(null);
  }, [controller, onControllerReady]);

  const heading = useMemo(
    () => String(config?.label ?? "Documentos"),
    [config?.label],
  );
  const showTypeInput = Boolean(config?.metadataInputs?.showDocumentTypeInput);
  const showLabelInput = Boolean(config?.metadataInputs?.showLabelInput);
  const showMetadataInputs = showTypeInput || showLabelInput;

  const hasRecord = Boolean(recordId);
  const canChooseFiles =
    controller.canUpload &&
    !disabled &&
    !readOnly &&
    (context !== "detail" || hasRecord);
  // addPath is optional (see useAttachmentsController): when absent, the
  // upload itself is the "add" operation, so only removePath is required.
  const canManageAssociations = hasRecord && Boolean(config?.removePath);

  const viewerFiles = useMemo(
    () =>
      controller.associatedItems.map((item) => {
        const preResolved = item.fileAssetId
          ? (thumbUrlsByAssetId[item.fileAssetId] ?? null)
          : null;
        return {
          ...item,
          id: item.fileAssetId ?? item.id,
          originalName: item.fileName ?? "Archivo",
          // preResolved is the low-res "card" variant: fine for the viewer's
          // filmstrip, never for the main image, which resolves full size.
          signedUrl: item.signedUrl ?? null,
          thumbnailUrl: preResolved,
        };
      }),
    [controller.associatedItems, thumbUrlsByAssetId],
  );

  // Thumbnails use the small "card" variant (resized by the storage image
  // proxy) so the grid loads fast; the full-resolution file is only fetched
  // when the viewer opens it. Requests run in parallel, once per asset.
  const requestedThumbIdsRef = useRef(new Set());
  useEffect(() => {
    let cancelled = false;
    const missingIds = controller.associatedItems
      .filter(isImageItem)
      .map((item) => item.fileAssetId)
      .filter((id) => id && !requestedThumbIdsRef.current.has(id));
    if (missingIds.length === 0) return () => {};
    for (const id of missingIds) requestedThumbIdsRef.current.add(id);

    Promise.all(
      missingIds.map(async (assetId) => {
        try {
          const url = await controller.resolveSignedUrl(assetId, { variant: "card" });
          return [assetId, url];
        } catch {
          // Ignore thumbnail resolution failures; the tile shows an icon.
          return [assetId, null];
        }
      }),
    ).then((entries) => {
      if (cancelled) {
        for (const id of missingIds) requestedThumbIdsRef.current.delete(id);
        return;
      }
      // Failed lookups are stored as null so the tile stops spinning.
      setThumbUrlsByAssetId((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
    });

    return () => {
      cancelled = true;
    };
  }, [controller.associatedItems, controller.resolveSignedUrl]);

  // No resized copy (photo too large for the image proxy): the original, once.
  const originalTriedRef = useRef(new Set());
  const handleThumbError = async ({ fileAssetId }) => {
    const first = !originalTriedRef.current.has(fileAssetId);
    originalTriedRef.current.add(fileAssetId);
    const url = first ? await controller.resolveSignedUrl(fileAssetId).catch(() => null) : null;
    setThumbUrlsByAssetId((prev) => ({ ...prev, [fileAssetId]: url }));
  };

  const handleFilesPicked = async (filesLike) => {
    await controller.queueFiles(filesLike, {
      documentType: documentType.trim(),
      label: documentLabel.trim(),
    });
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  // Keep a stable ref so the window effect never needs to re-register on render
  const handleFilesPickedRef = useRef(handleFilesPicked);
  handleFilesPickedRef.current = handleFilesPicked;

  // Window-level drag detection — shows overlay when dragging anywhere on screen
  useEffect(() => {
    if (!canChooseFiles || !windowDrop) return;
    let counter = 0;
    // A panel in a hidden tab stays mounted but must not take drops.
    const isHidden = () => Boolean(rootRef.current?.closest("[hidden]"));

    function onDragEnter(e) {
      if (!e.dataTransfer?.types?.includes("Files") || isHidden()) return;
      counter++;
      setIsDragOver(true);
    }
    function onDragLeave() {
      counter = Math.max(0, counter - 1);
      if (counter === 0) setIsDragOver(false);
    }
    function onDrop(e) {
      if (isHidden()) return;
      e.preventDefault();
      counter = 0;
      setIsDragOver(false);
      const files = e.dataTransfer?.files;
      if (files?.length) handleFilesPickedRef.current(files);
    }
    function onDragOver(e) {
      e.preventDefault();
    }

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("dragover", onDragOver);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("dragover", onDragOver);
    };
  }, [canChooseFiles, windowDrop]);

  const handleRemoveAssociated = async (item) => {
    setRemovingId(item.id);
    await controller.removeAssociated(item);
    setRemovingId(null);
  };

  const handleOpenAssociated = async (item) => {
    setOpeningId(item.id);
    const index = controller.associatedItems.findIndex(
      (entry) => entry.id === item.id,
    );
    if (index >= 0) setViewerIndex(index);
    await controller.openAssociated(item);
    setOpeningId(null);
  };

  const handleDownloadAssociated = async (item) => {
    setDownloadingId(item.id);
    await controller.downloadAssociated(item);
    setDownloadingId(null);
  };

  const handleOpenPending = async (item) => {
    setOpeningPendingId(item.id);
    await controller.openPending(item);
    setOpeningPendingId(null);
  };

  const [announcement, setAnnouncement] = useState("");
  const handleMovePhoto = async (item, to) => {
    const photos = controller.associatedItems.filter(
      (entry) => isMediaItem(entry) && !entry.linked && entry.associationId,
    );
    const from = photos.findIndex((entry) => entry.id === item.id);
    if (from < 0 || from === to) return;
    setAnnouncement(`Foto movida a la posición ${to + 1} de ${photos.length}`);
    const result = await controller.reorderItems(reorderPayload(moveItem(photos, from, to)));
    if (!result.ok) setAnnouncement("");
  };

  const wrapperClass =
    dropzonePlacement === "aside"
      ? "rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4"
      : "";

  return (
    <div ref={rootRef} className={`${wrapperClass} ${className}`.trim()}>
      {isDragOver && canChooseFiles && (
        <div className="pointer-events-none fixed inset-0 z-50 flex flex-col items-center justify-center">
          <div className="absolute inset-4 rounded-3xl border-2 border-dashed border-[var(--brand-primary)]/50 bg-[var(--brand-primary)]/8 backdrop-blur-sm" />
          <div className="relative flex flex-col items-center gap-3">
            <span className="flex h-20 w-20 items-center justify-center rounded-3xl border border-[var(--brand-primary)]/30 bg-[var(--brand-primary)]/15">
              <Upload className="h-10 w-10 text-[var(--brand-primary)]" />
            </span>
            <p className="text-base font-semibold text-[var(--brand-primary)]">
              Suelta para adjuntar
            </p>
            <p className="text-sm text-[var(--brand-primary)]/70">{heading}</p>
          </div>
        </div>
      )}

      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="space-y-0.5">
            {showHeading && (
              <h4 className="text-sm font-semibold text-[hsl(var(--foreground))]">
                {heading}
              </h4>
            )}
          </div>
          {showViewToggle && controller.associatedItems.length > 0 && (
            <div className="flex items-center gap-0.5 rounded-lg border border-[hsl(var(--border))] p-0.5">
              <button
                type="button"
                onClick={() => setLocalView("list")}
                className={`flex h-6 w-6 items-center justify-center rounded-md transition-colors ${localView === "list" ? "bg-[hsl(var(--muted))] text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"}`}
                title="Vista de lista"
              >
                <List className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setLocalView("grid")}
                className={`flex h-6 w-6 items-center justify-center rounded-md transition-colors ${localView === "grid" ? "bg-[hsl(var(--muted))] text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"}`}
                title="Vista de cuadricula"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
          {!hasRecord && context !== "detail" && (
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              Los archivos se guardarán después de crear el registro.
            </p>
          )}

        {!canManageAssociations && context === "detail" && (
          <Alert variant="warning">
            <AlertTitle>Documentos</AlertTitle>
            <AlertDescription>
              Este registro no tiene un identificador válido para gestionar
              documentos.
            </AlertDescription>
          </Alert>
        )}

        {canChooseFiles && (
          <div className="space-y-2">
            {showMetadataInputs && (
              <div className="grid gap-2 md:grid-cols-2">
                {showTypeInput && (
                  <Input
                    type="text"
                    value={documentType}
                    onChange={(e) => setDocumentType(e.target.value)}
                    placeholder="Tipo de documento"
                    disabled={disabled || readOnly}
                  />
                )}
                {showLabelInput && (
                  <Input
                    type="text"
                    value={documentLabel}
                    onChange={(e) => setDocumentLabel(e.target.value)}
                    placeholder="Etiqueta"
                    disabled={disabled || readOnly}
                  />
                )}
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              multiple={controller.allowMultiple}
              className="sr-only"
              onChange={(e) => handleFilesPicked(e.target.files)}
            />

            {context === "detail" ? (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={disabled || readOnly}
                aria-label="Seleccionar archivos adjuntos"
                className="flex h-14 w-full cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-[hsl(var(--border))] px-3 text-sm transition-colors hover:border-[var(--brand-primary)]/50 hover:bg-[var(--brand-primary)]/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none"
              >
                <Upload className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden="true" />
                <span className="font-medium text-[hsl(var(--foreground))]">Agregar archivos</span>
                <span className="truncate text-xs text-[hsl(var(--muted-foreground))]">Arrastra aquí o haz clic</span>
              </button>
            ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={disabled || readOnly}
              aria-label="Seleccionar archivos adjuntos"
              className="group w-full cursor-pointer rounded-xl border border-dashed border-[hsl(var(--border))] bg-transparent p-5 transition-colors hover:border-[var(--brand-primary)]/50 hover:bg-[var(--brand-primary)]/5 disabled:pointer-events-none disabled:opacity-50"
            >
              <div className="pointer-events-none flex flex-col items-center gap-2">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] transition-colors group-hover:bg-[var(--brand-primary)]/10 group-hover:text-[var(--brand-primary)]">
                  <Upload className="h-4 w-4" />
                </span>
                <span className="space-y-0.5 text-center">
                  <span className="block text-sm font-medium text-[hsl(var(--foreground))]">
                    Agregar documentos
                  </span>
                  <span className="block text-xs text-[hsl(var(--muted-foreground))]">
                    Arrastra aquí o haz clic para seleccionar
                  </span>
                </span>
              </div>
            </button>
            )}
          </div>
        )}

        {controller.error && (
          <Alert variant="destructive">
            <AlertTitle>Error</AlertTitle>
            <AlertDescription>{controller.error}</AlertDescription>
          </Alert>
        )}

        {controller.notice && (
          <Alert variant="default">
            <AlertTitle>Información</AlertTitle>
            <AlertDescription>{controller.notice}</AlertDescription>
          </Alert>
        )}

        {controller.pendingItems.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">
              Archivos pendientes
            </p>
            <div className="space-y-1.5">
              {controller.pendingItems.map((item) => (
                <PendingCard
                  key={item.id}
                  item={item}
                  hasRecord={hasRecord}
                  onOpen={handleOpenPending}
                  onRetry={controller.retryPending}
                  onRemove={controller.removePending}
                  busy={openingPendingId === item.id}
                />
              ))}
            </div>
          </div>
        )}

        <p className="sr-only" aria-live="polite">{announcement}</p>

        {controller.loading && controller.associatedItems.length === 0 && (
          <LoadingState
            variant="inline"
            size="sm"
            message="Cargando documentos..."
          />
        )}

        {controller.associatedItems.length > 0 && (
          <AssociatedFilesList
            items={controller.associatedItems}
            localView={localView}
            thumbUrlsByAssetId={thumbUrlsByAssetId}
            onOpen={handleOpenAssociated}
            onDownload={handleDownloadAssociated}
            onRemove={handleRemoveAssociated}
            openingId={openingId}
            downloadingId={downloadingId}
            removingId={removingId}
            canWrite={controller.canWrite}
            canRemoveItem={(item) => allowRemove && !item.linked && canRemoveItem(item)}
            large={context === "detail"}
            canReorder={controller.canReorder}
            coverEnabled={Boolean(config?.coverPath)}
            canSetCover={controller.canManageCover}
            coverTextsValue={coverTexts(config?.coverLabel)}
            onSetCover={controller.setCover}
            onMove={handleMovePhoto}
            onThumbError={handleThumbError}
          />
        )}
      </div>

      <AdvancedFileViewer
        open={Boolean(controller.viewerItem)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) controller.closeViewer();
        }}
        files={viewerFiles}
        activeIndex={viewerIndex}
        onIndexChange={(nextIndex) => {
          const target = controller.associatedItems[nextIndex];
          if (!target) return;
          handleOpenAssociated(target);
        }}
        onResolveSignedUrl={async (item) => {
          if (item?.signedUrl) return item.signedUrl;
          if (!item?.fileAssetId) return null;
          return controller.resolveSignedUrl(item.fileAssetId);
        }}
        // Medium copy first (the original only on zoom); for HEIC/HEIF/TIFF it is the display copy, the only one that shows.
        onResolveImageVariant={(item, variant) => (item?.fileAssetId ? controller.resolveSignedUrl(item.fileAssetId, { variant }).catch(() => null) : null)}
      />
    </div>
  );
}
