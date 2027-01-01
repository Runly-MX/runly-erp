// Hero glue for RunlyDetail's opt-in presentation layer: loads the record's
// photos and composes RecordHero. Kept out of RunlyDetail.jsx (file budget).
import { useCallback, useEffect, useRef, useState } from "react";
import * as LucideIcons from "lucide-react";
import { photoEntries } from "../components/attachments/PhotoMenu.jsx";
import { Button } from "../components/Button.jsx";
import { StatusPill } from "../components/StatusPill.jsx";
import { AdvancedFileViewer } from "../components/AdvancedFileViewer.jsx";
import { RecordGallery } from "./RecordGallery.jsx";
import { RecordHero } from "./RecordHero.jsx";
import { buildKeyFacts, replacePathTokens } from "./detail-presentation.js";
import { statusColor } from "./record-summary.js";
import { STATUS_LABELS } from "./detail-values.jsx";
import { buildApiHeaders } from "../lib/apiHeaders.js";
import { coverTexts, galleryDrop, orderPhotos } from "../lib/attachment-order.js";
import { toast } from "sonner";

function joinUrl(baseUrl, apiPath) {
  const base = String(baseUrl ?? "")
    .trim()
    .replace(/\/+$/, "");
  const path = String(apiPath ?? "").trim();
  if (!path) return base;
  if (!path.startsWith("/")) return `${base}/${path}`;
  return `${base}${path}`;
}

function parseJsonSafe(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function extractArrayPayload(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];
  if (Array.isArray(payload.data)) return payload.data;
  if (payload.data && typeof payload.data === "object") {
    return extractArrayPayload(payload.data);
  }
  return [];
}

// `pathTemplate` lets RME3 modules resolve through their own module-scoped
// route (`/<slug>/<entities>/files/:id/signed-url`) instead of /files.
// `variant` ("thumb" | "card" | "preview" | ...): resized copy served by the
// storage image proxy; omitted, the original file.
export async function fetchSignedUrl(apiBaseUrl, token, fileAssetId, companyId = null, pathTemplate = "/files/:id/signed-url", variant = null) {
  if (!fileAssetId) return null;
  const base = String(pathTemplate ?? "/files/:id/signed-url").replace(":id", encodeURIComponent(fileAssetId));
  const path = variant ? `${base}${base.includes("?") ? "&" : "?"}variant=${encodeURIComponent(variant)}` : base;
  try {
    const res = await fetch(
      joinUrl(apiBaseUrl, path),
      { headers: buildApiHeaders(token, companyId) },
    );
    if (!res.ok) return null;
    const payload = parseJsonSafe(await res.text());
    return payload?.data?.signedUrl ?? payload?.data?.url ?? null;
  } catch {
    return null;
  }
}

// A user account's avatar is not a company-scoped file entity (see
// files-service.js's ALLOWED_FILE_ENTITY_TYPES), so it can't be resolved
// through fetchSignedUrl even when you know its FileAsset id — it needs
// this dedicated, permission-gated-by-user-id route instead.
// `variant` ("thumb" | "card" | "full"); omitted, the API serves "full".
export async function fetchUserAvatarSignedUrl(apiBaseUrl, token, userId, companyId = null, variant = null) {
  if (!userId) return null;
  const query = variant ? `?variant=${encodeURIComponent(variant)}` : "";
  try {
    const res = await fetch(
      joinUrl(apiBaseUrl, `/identity/users/${encodeURIComponent(userId)}/avatar/signed-url${query}`),
      { headers: buildApiHeaders(token, companyId) },
    );
    if (!res.ok) return null;
    const payload = parseJsonSafe(await res.text());
    return payload?.data?.signedUrl ?? null;
  } catch {
    return null;
  }
}

// Every file attached to a record, in list order; null when the list fails.
async function fetchRecordFiles(apiBaseUrl, token, docsPath, recordId, companyId = null) {
  if (!docsPath || !recordId) return null;
  try {
    const path = replacePathTokens(docsPath, { id: recordId });
    const res = await fetch(joinUrl(apiBaseUrl, path), { headers: buildApiHeaders(token, companyId) });
    if (!res.ok) return null;
    return extractArrayPayload(parseJsonSafe(await res.text())).map((item) => ({
      id: item.id ?? item.fileAssetId ?? item.file_asset_id,
      // A /files row is the asset itself: no association column.
      fileAssetId: item.fileAssetId ?? item.file_asset_id ?? (item.mimeType ? item.id : undefined),
      originalName: item?.fileAsset?.originalName ?? item?.file_asset?.originalName ?? item?.originalName ?? item?.label ?? "Imagen",
      mimeType: item?.fileAsset?.mimeType ?? item?.file_asset?.mimeType ?? item?.mimeType ?? "",
      sizeBytes: item?.fileAsset?.sizeBytes ?? item?.file_asset?.sizeBytes ?? null,
      isCover: item?.isCover === true || item?.is_cover === true,
      sortOrder: item?.sortOrder ?? item?.sort_order ?? null,
    }));
  } catch {
    return null;
  }
}

const imagesOf = (files) =>
  (files ?? []).filter((file) => file.fileAssetId && String(file.mimeType).toLowerCase().startsWith("image/"));

// Every image attached to a record, shaped for AdvancedFileViewer.
export async function fetchImageFiles(apiBaseUrl, token, docsPath, recordId, companyId = null) {
  return imagesOf(await fetchRecordFiles(apiBaseUrl, token, docsPath, recordId, companyId));
}

export async function fetchFirstImageAssetId(apiBaseUrl, token, docsPath, recordId, companyId = null) {
  // Prefer the attachment explicitly marked as cover (AttachmentsPanel's
  // star action); fall back to the first image if none is marked yet.
  const images = await fetchImageFiles(apiBaseUrl, token, docsPath, recordId, companyId);
  return (images.find((file) => file.isCover) ?? images[0])?.fileAssetId ?? null;
}

export function initialsFromName(name) {
  const full = String(name ?? "").trim();
  if (!full) return "--";
  const words = full.split(/\s+/).filter(Boolean);
  const a = words[0]?.charAt(0) ?? "";
  const b = words.length > 1 ? (words[1]?.charAt(0) ?? "") : "";
  return `${a}${b}`.toUpperCase() || "--";
}

function HeroStatus({ heroModel }) {
  const { statusValue, statusMap, statusOptions } = heroModel;
  if (statusValue === null || statusValue === undefined || statusValue === "") return null;
  const key = String(statusValue);
  if (statusMap) {
    const positive = key === "true" || key === "active";
    return <StatusPill label={statusMap[key] ?? key} color={positive ? "#059669" : "#dc2626"} />;
  }
  const column = { options: statusOptions ?? [] };
  const option = column.options.find((o) => String(o?.value) === key);
  return <StatusPill label={option?.label ?? STATUS_LABELS[key.toLowerCase()] ?? key} color={statusColor(column, key)} />;
}

// Loads the record's photos (or the user avatar) for RecordHero.
// `renderValue` is injected by RunlyDetail so the two files share one formatter.
export function HeroContainer({
  heroModel,
  kpiItems,
  data,
  apiBaseUrl,
  token,
  companyId = null,
  actions,
  renderValue,
  copyOnDoubleClick = false,
  alerts = [],
  filters = null,
  onFilterByValue = null,
  onFill = null,
  onAddPhotos = null,
  reloadKey = 0,
  onFileCount = null,
  // The attachments config of the gallery's own list, when the person may edit.
  coverConfig = null,
}) {
  const { imageAssetId, imageDocsPath, avatarUserId } = heroModel;
  const recordId = data?.id ?? null;
  const signedUrlPath = heroModel.signedUrlPath ?? undefined;
  const [loaded, setLoaded] = useState({ recordId: undefined, files: [] });
  const [selected, setSelected] = useState({ recordId: null, index: 0 });
  const [urls, setUrls] = useState({});
  const [avatarUrl, setAvatarUrl] = useState(null);
  const [viewer, setViewer] = useState(null);
  const requested = useRef(new Set());
  const [changes, setChanges] = useState(0);
  useEffect(() => {
    const onChanged = () => setChanges((value) => value + 1);
    window.addEventListener("runly:files-changed", onChanged);
    return () => window.removeEventListener("runly:files-changed", onChanged);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const files = await fetchRecordFiles(apiBaseUrl, token, imageDocsPath, recordId, companyId);
      if (cancelled) return;
      setLoaded({ recordId, files: orderPhotos(imagesOf(files), imageAssetId) });
      if (files) onFileCount?.(files.length);
    })();
    return () => {
      cancelled = true;
    };
    // onFileCount is the host's setter, recreated each render: not a reason to reload.
  }, [apiBaseUrl, token, companyId, imageDocsPath, imageAssetId, recordId, reloadKey, changes]);

  const loading = Boolean(imageDocsPath || imageAssetId) && loaded.recordId !== recordId;
  const files = loaded.recordId === recordId ? loaded.files : [];
  const index = selected.recordId === recordId && selected.index < files.length ? selected.index : 0;
  const select = (next) => setSelected({ recordId, index: next });
  const shownFile = files[index];
  const coverId = (files.find((file) => file.isCover) ?? files.find((file) => file.fileAssetId === imageAssetId))?.id ?? null;
  const texts = coverTexts(coverConfig?.coverLabel);
  const patch = async (template, docId, body, fallback) => {
    const path = replacePathTokens(template, { id: recordId }).replace(":docId", encodeURIComponent(docId ?? ""));
    const res = await fetch(joinUrl(apiBaseUrl, path), {
      method: "PATCH",
      headers: buildApiHeaders(token, companyId, body ? { "Content-Type": "application/json" } : {}),
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => null);
    if (res?.ok) return true;
    toast.error(parseJsonSafe(await res?.text())?.error ?? fallback);
    return false;
  };
  const saveCover = (file) => patch(coverConfig.coverPath, file.id, null, "No se pudo actualizar la portada.");
  // The files tab and this gallery reload from the server.
  const announceChange = () => window.dispatchEvent(new Event("runly:files-changed"));
  const setCover = async (target) => {
    if (!(await saveCover(target))) return;
    setLoaded({ recordId, files: orderPhotos(files.map((file) => ({ ...file, isCover: file.id === target.id })), imageAssetId) });
    select(0);
    announceChange();
  };
  const canCover = (file) => Boolean(coverConfig?.coverPath && file && !file.external && file.id !== coverId);
  // Shown at once; put back if the server refuses.
  const reorder = async (from, to) => {
    const drop = galleryDrop(files, from, to, Boolean(coverConfig.coverPath));
    if (!drop) return;
    setLoaded({ recordId, files: drop.files });
    select(Math.max(0, drop.files.findIndex((file) => file.id === shownFile?.id)));
    const saved =
      (!drop.cover || (await saveCover(drop.cover))) &&
      (await patch(coverConfig.reorderPath, null, { items: drop.order }, "No se pudo guardar el orden de las fotos."));
    if (!saved) {
      setLoaded((current) => (current.recordId === recordId ? { recordId, files } : current));
      select(index);
    }
    // Also after a failure: the cover may have been saved without the order.
    announceChange();
  };
  const onReorder = coverConfig?.reorderPath ? reorder : null;
  const menuFor = (file, position) => {
    const skip = files[0]?.external ? 1 : 0;
    return photoEntries({
      onOpen: () => setViewer(position),
      coverLabel: texts.action,
      onSetCover: canCover(file) ? () => setCover(file) : null,
      index: position - skip,
      count: files.length - skip,
      onMove: onReorder && !file.external ? (to) => onReorder(position, to + skip) : null,
    });
  };
  // No own photo: fall back to the linked user's avatar.
  const showAvatar = !loading && files.length === 0 && Boolean(avatarUserId);

  // Progressive: the small "card" variant first, then "preview" once it has
  // loaded; the original only loads in the viewer.
  useEffect(() => {
    const load = async (assetId, variant) => {
      const key = `${assetId}:${variant}`;
      if (requested.current.has(key)) return;
      requested.current.add(key);
      const url = await fetchSignedUrl(apiBaseUrl, token, assetId, companyId, signedUrlPath, variant === "original" ? undefined : variant);
      if (!url) return;
      const publish = () => setUrls((prev) => ({ ...prev, [key]: url }));
      if (variant === "card") {
        publish();
        return;
      }
      const img = new Image();
      img.onload = publish;
      // No resized copy (e.g. a photo too large for the image proxy): use the original.
      if (variant === "preview") img.onerror = () => load(assetId, "original");
      img.src = url;
    };
    for (const file of files.slice(0, 5)) load(file.fileAssetId, "card");
    const current = files[index];
    if (current) {
      load(current.fileAssetId, "card");
      load(current.fileAssetId, "preview");
    }
  }, [files, index, apiBaseUrl, token, companyId, signedUrlPath]);

  useEffect(() => {
    let cancelled = false;
    setAvatarUrl(null);
    if (!showAvatar) return undefined;
    (async () => {
      const cardUrl = await fetchUserAvatarSignedUrl(apiBaseUrl, token, avatarUserId, companyId, "card");
      if (cancelled || !cardUrl) return;
      setAvatarUrl(cardUrl);
      const fullUrl = await fetchUserAvatarSignedUrl(apiBaseUrl, token, avatarUserId, companyId, "full");
      if (cancelled || !fullUrl) return;
      const img = new Image();
      img.onload = () => {
        if (!cancelled) setAvatarUrl(fullUrl);
      };
      img.src = fullUrl;
    })();
    return () => {
      cancelled = true;
    };
  }, [showAvatar, avatarUserId, apiBaseUrl, token, companyId]);

  const resolveViewerUrl = useCallback(
    (file) =>
      file?.avatarUserId
        ? fetchUserAvatarSignedUrl(apiBaseUrl, token, file.avatarUserId, companyId, "full")
        : fetchSignedUrl(apiBaseUrl, token, file?.fileAssetId, companyId, signedUrlPath),
    [apiBaseUrl, token, companyId, signedUrlPath],
  );

  // Person records and a lone image field get a square photo; attached photos a gallery.
  const square = Boolean(avatarUserId && !files.length) || Boolean(!imageDocsPath && imageAssetId);
  let layout = "empty";
  if (square) layout = "square";
  else if (files.length || loading) layout = "gallery";

  const title = heroModel.title;
  const urlOf = (file) => (file ? (urls[`${file.fileAssetId}:preview`] ?? urls[`${file.fileAssetId}:original`] ?? urls[`${file.fileAssetId}:card`] ?? null) : null);
  const Icon = LucideIcons[heroModel.fallbackIcon] ?? LucideIcons.FileText;

  let media;
  if (layout === "gallery") {
    media = (
      <RecordGallery
        title={title}
        files={files}
        index={index}
        loading={loading}
        mainUrl={urlOf(files[index])}
        thumbUrls={Object.fromEntries(files.slice(0, 5).map((file) => [file.fileAssetId, urls[`${file.fileAssetId}:card`]]))}
        onSelect={select}
        onOpen={setViewer}
        onAddPhotos={onAddPhotos}
        onSetCover={canCover(shownFile) ? () => setCover(shownFile) : null}
        coverAction={texts.action}
        coverPill={texts.pill}
        coverId={coverId}
        onReorder={onReorder}
        menuFor={menuFor}
        onImageError={async (file, variant) => {
          // No resized copy: the original, once.
          const key = `${file.fileAssetId}:${variant}`;
          const fallback = `${key}:fallback`;
          const first = !requested.current.has(fallback);
          requested.current.add(fallback);
          const url = first ? await fetchSignedUrl(apiBaseUrl, token, file.fileAssetId, companyId, signedUrlPath) : null;
          setUrls((prev) => ({ ...prev, [key]: url }));
        }}
      />
    );
  } else if (layout === "square") {
    const squareUrl = files.length ? urlOf(files[index]) : avatarUrl;
    media = (
      <button
        type="button"
        disabled={!squareUrl}
        onClick={() => setViewer(0)}
        aria-label={`Ampliar foto de ${title || "este registro"}`}
        className="flex h-[180px] w-[180px] items-center justify-center overflow-hidden rounded-md bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] enabled:cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
      >
        {squareUrl ? (
          <img src={squareUrl} alt={`Foto 1 de ${title || "este registro"}`} className="h-full w-full object-cover" />
        ) : (
          <Icon size={56} aria-hidden="true" />
        )}
      </button>
    );
  } else {
    media = (
      <div className="min-w-0 space-y-2">
        <div
          className="media-placeholder flex aspect-square items-center justify-center rounded-xl @3xl:aspect-auto @3xl:h-[180px]"
        >
          <Icon className="h-2/5 max-h-16 w-2/5 max-w-16" strokeWidth={1.25} aria-hidden="true" />
        </div>
        {onAddPhotos ? (
          <Button type="button" variant="outline" size="sm" className="w-full gap-2 px-1" onClick={onAddPhotos} aria-label="Agregar fotos">
            <LucideIcons.ImagePlus className="h-4 w-4" aria-hidden="true" />
            <span className="@xl:hidden">Fotos</span>
            <span className="hidden @xl:inline">Agregar fotos</span>
          </Button>
        ) : null}
      </div>
    );
  }

  const viewerFiles = files.length
    ? files
    : [{ id: `user-avatar-${avatarUserId}`, avatarUserId, originalName: title || "Imagen", mimeType: "image/*" }];

  return (
    <>
      <RecordHero
        layout={layout}
        media={media}
        title={title}
        status={<HeroStatus heroModel={heroModel} />}
        subtitle={heroModel.subtitle}
        actions={actions}
        facts={buildKeyFacts(heroModel, kpiItems, data, alerts.flatMap((alert) => alert.covers ?? []))}
        filters={filters}
        onFilterByValue={onFilterByValue}
        alerts={alerts}
        data={data}
        renderValue={renderValue}
        copyOnDoubleClick={copyOnDoubleClick}
        onFill={onFill}
      />
      {viewer !== null ? (
        <AdvancedFileViewer
          open
          onOpenChange={(open) => !open && setViewer(null)}
          files={viewerFiles}
          activeIndex={viewer}
          onIndexChange={setViewer}
          onResolveSignedUrl={resolveViewerUrl}
          onResolveImageVariant={(file, variant) =>
            file?.fileAssetId ? fetchSignedUrl(apiBaseUrl, token, file.fileAssetId, companyId, signedUrlPath, variant).catch(() => null) : null
          }
        />
      ) : null}
    </>
  );
}
