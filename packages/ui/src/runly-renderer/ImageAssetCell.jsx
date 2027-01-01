import { useCallback, useEffect, useRef, useState } from "react";
import * as LucideIcons from "lucide-react";
import { AdvancedFileViewer } from "../components/AdvancedFileViewer.jsx";
import { buildApiHeaders } from "../lib/apiHeaders.js";
import { cachedUrl, useInView } from "../lib/lazy-media.js";
import { fetchImageFiles, fetchUserAvatarSignedUrl, initialsFromName } from "./runly-detail-hero.jsx";

function joinUrl(baseUrl, apiPath) {
  const base = String(baseUrl ?? "").trim().replace(/\/+$/, "");
  const path = String(apiPath ?? "").trim();
  if (!path.startsWith("/")) return `${base}/${path}`;
  return `${base}${path}`;
}

// Generic "image column" cell for RunlyTable's `type: "image-asset"` columns.
// `column.field` holds a fileAssetId (NOT a ready-to-use URL — unlike the
// existing plain `type: "image"`). Resolves a signed thumbnail URL via the
// shared /files/:id/signed-url endpoint, and on click opens AdvancedFileViewer.
// If `column.imagesApiPath` is set (a path template with an :id token for the
// row's id), clicking fetches that record's full file list first so the viewer
// can navigate next/prev across all of the record's files; otherwise it opens
// with just this one image.
// Optional `column.avatarUserField`: when the row has no own file (`value`),
// falls back to that row field (a linked user id) via the dedicated
// /identity/users/:id/avatar/signed-url route — a user avatar isn't a
// company-scoped file entity the generic route above can resolve.
// Optional `column.avatarLabelField`: row field used to render initials
// instead of a generic icon when there's no photo at all.
// `variant`: "thumb" (table cell, default), "avatar" (list rows, 48px) or
// "cover" (full-width card cover). Without a photo: tinted placeholder.
const VARIANT_CLS = {
  thumb: "h-11 w-11 rounded-lg",
  avatar: "h-12 w-12 shrink-0 rounded-lg",
  cover: "aspect-4/3 w-full",
};

export function ImageAssetCell({ value, row, token, apiBaseUrl, companyId, column, variant = "thumb", icon = null }) {
  // `icon`: lucide name (schema.card.icon) shown instead of the generic picture.
  const PlaceholderIcon = (icon && LucideIcons[icon]) || LucideIcons.ImageIcon;
  const fileAssetId = value ? String(value) : null;
  const revision = row?.[column?.revisionField] ?? row?.contentRevision ?? row?.updatedAt ?? '';
  const resolveThumbnail = column?.resolveThumbnail;
  const avatarUserId =
    !fileAssetId && column?.avatarUserField
      ? (row?.[column.avatarUserField] ? String(row[column.avatarUserField]) : null)
      : null;
  const [thumbUrl, setThumbUrl] = useState(null);
  const [thumbLoading, setThumbLoading] = useState(false);
  // Covers first show a tiny blurred version, then swap in the sharper one.
  const [lowRes, setLowRes] = useState(false);
  const [imageReady, setImageReady] = useState(false);
  const failedFor = useRef(null);
  const [viewRef, inView] = useInView();
  const [open, setOpen] = useState(false);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [viewerFiles, setViewerFiles] = useState([]);
  const [activeIndex, setActiveIndex] = useState(0);

  const resolveSignedUrl = useCallback(
    async (assetId, size = null) => {
      if (!assetId) return null;
      const base = String(column?.signedUrlPath ?? "/files/:id/signed-url").replace(":id", encodeURIComponent(assetId));
      const path = size ? `${base}${base.includes("?") ? "&" : "?"}variant=${encodeURIComponent(size)}` : base;
      const load = async () => {
        if (size && resolveThumbnail) return resolveThumbnail(assetId, size);
        try {
          const res = await fetch(joinUrl(apiBaseUrl, path), {
            headers: buildApiHeaders(token, companyId),
          });
          if (!res.ok) return null;
          const json = await res.json();
          return json?.data?.signedUrl ?? json?.data?.url ?? null;
        } catch {
          return null;
        }
      };
      // The full-size viewer URL is not cached: it is only fetched on demand.
      return size ? cachedUrl(`${token ?? ''}|${companyId ?? ""}|${revision}|${apiBaseUrl}|${path}`, load, resolveThumbnail) : load();
    },
    [apiBaseUrl, token, companyId, column?.signedUrlPath, revision, resolveThumbnail],
  );

  useEffect(() => {
    let cancelled = false;
    if (!fileAssetId && !avatarUserId) {
      setThumbUrl(null);
      return () => {
        cancelled = true;
      };
    }
    if (!inView) return () => {
      cancelled = true;
    };
    setThumbLoading(true);
    setImageReady(false);
    // Cells/rows get the 96px "card" variant, card covers the medium
    // "preview" (after a tiny blurred "thumb"); the original only loads when
    // the viewer opens.
    const done = (url) => {
      if (cancelled) return;
      setThumbUrl(url);
      setThumbLoading(false);
    };
    if (fileAssetId && variant === "cover") {
      let sharp = false;
      setLowRes(true);
      resolveSignedUrl(fileAssetId, "thumb").then((low) => {
        if (cancelled || sharp || !low) return;
        done(low);
      });
      resolveSignedUrl(fileAssetId, "preview").then((url) => {
        if (cancelled) return;
        sharp = true;
        setLowRes(false);
        done(url);
      });
    } else {
      const resolve = fileAssetId
        ? resolveSignedUrl(fileAssetId, "card")
        : fetchUserAvatarSignedUrl(apiBaseUrl, token, avatarUserId, companyId, "thumb");
      resolve.then(done);
    }
    return () => {
      cancelled = true;
    };
  }, [fileAssetId, avatarUserId, resolveSignedUrl, apiBaseUrl, token, companyId, variant, inView]);

  const handleOpen = useCallback(async () => {
    if (viewerLoading) return;
    if (!fileAssetId) {
      if (!avatarUserId) return;
      setViewerFiles([{ id: `user-avatar-${avatarUserId}`, avatarUserId, originalName: "Foto de perfil", mimeType: "image/*" }]);
      setActiveIndex(0);
      setOpen(true);
      return;
    }
    setViewerLoading(true);
    try {
      if (column?.imagesApiPath && row?.id) {
        const files = await fetchImageFiles(apiBaseUrl, token, column.imagesApiPath, row.id, companyId);
        const idx = files.findIndex((f) => f.fileAssetId === fileAssetId);
        setViewerFiles(files.length > 0 ? files : [{ id: fileAssetId, fileAssetId, originalName: "Imagen", mimeType: "image/*" }]);
        setActiveIndex(idx >= 0 ? idx : 0);
      } else {
        setViewerFiles([{ id: fileAssetId, fileAssetId, originalName: "Imagen", mimeType: "image/*" }]);
        setActiveIndex(0);
      }
      setOpen(true);
    } finally {
      setViewerLoading(false);
    }
  }, [viewerLoading, fileAssetId, avatarUserId, column?.imagesApiPath, row?.id, apiBaseUrl, token, companyId]);

  // Stable, so a table re-render while the viewer is open doesn't re-sign (and re-download) the image.
  const resolveViewerUrl = useCallback(
    (item) =>
      item?.avatarUserId
        ? fetchUserAvatarSignedUrl(apiBaseUrl, token, item.avatarUserId, companyId, "full")
        : resolveSignedUrl(item?.fileAssetId),
    [apiBaseUrl, token, companyId, resolveSignedUrl],
  );
  // Avatars return null and keep showing their full-size photo.
  const resolveViewerVariant = useCallback(
    (item, variant) => (item?.fileAssetId ? resolveSignedUrl(item.fileAssetId, variant) : null),
    [resolveSignedUrl],
  );

  const avatarLabel = column?.avatarLabelField ? row?.[column.avatarLabelField] : null;

  // An own FileAsset opens its files; an avatar fallback opens the
  // full-resolution avatar through the dedicated signed-url route.
  const clickable = Boolean(fileAssetId || (avatarUserId && thumbUrl));

  return (
    <>
      <button
        ref={viewRef}
        type="button"
        onClick={handleOpen}
        disabled={!clickable}
        aria-busy={viewerLoading || undefined}
        className={`relative inline-flex items-center justify-center overflow-hidden after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-inset after:ring-black/[0.06] dark:after:ring-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] ${thumbUrl || thumbLoading ? "bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]" : "media-placeholder"} ${VARIANT_CLS[variant] ?? VARIANT_CLS.thumb}`}
        aria-label={clickable ? "Ver imagen" : "Sin imagen"}
      >
        {thumbLoading ? (
          <span className="skeleton absolute! inset-0" aria-hidden="true" />
        ) : viewerLoading ? (
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
        ) : thumbUrl ? (
          <img
            src={thumbUrl}
            alt=""
            loading="lazy"
            decoding="async"
            onLoad={() => setImageReady(true)}
            onError={() => {
              // shortcut: no resized copy (photo too large for the image proxy), so the
              // full original loads once; drop it when uploads store their own thumbnail.
              const first = failedFor.current !== fileAssetId;
              failedFor.current = fileAssetId;
              setLowRes(false);
              if (first && fileAssetId) resolveSignedUrl(fileAssetId).then(setThumbUrl);
              else setThumbUrl(null);
            }}
            className={`h-full w-full object-cover transition duration-300 ${imageReady ? "opacity-100" : "opacity-0"} ${lowRes ? "scale-105 blur-md" : ""}`}
          />
        ) : avatarLabel ? (
          <span className="text-[11px] font-semibold">{initialsFromName(avatarLabel)}</span>
        ) : (
          <PlaceholderIcon className={variant === "cover" ? "h-16 w-16 opacity-80" : "h-5 w-5"} strokeWidth={variant === "cover" ? 1.1 : 1.75} aria-hidden="true" />
        )}
      </button>

      {open && <AdvancedFileViewer
        open={open}
        onOpenChange={setOpen}
        files={viewerFiles}
        activeIndex={activeIndex}
        onIndexChange={setActiveIndex}
        onResolveSignedUrl={resolveViewerUrl}
        onResolveImageVariant={resolveViewerVariant}
      />}
    </>
  );
}
