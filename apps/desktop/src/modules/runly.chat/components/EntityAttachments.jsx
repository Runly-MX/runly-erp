// Images and documents really linked to a record, under its card in Home and MirAI. Loaded on demand from the
// authorized endpoint (nothing is sent to the AI); thumbnails are the small lazy variant, the existing files viewer
// opens the gallery (zoom, OCR, download), and nothing renders when the record has no files.
import { Suspense, lazy, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Eye } from "lucide-react";
import { MediaThumb, cn, createUrlBatcher, formatBytes } from "@runly/ui";
import { toast } from "sonner";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { runly } from "../../../lib/runly";
import { FileTypeIcon, fileTypeStyle } from "../../../components/FileTypeIcon";

const FilesContentViewer = lazy(() => import("../../runly.files/components/FilesContentViewer").then((m) => ({ default: m.FilesContentViewer })));
const MAX_THUMBS = 4;
const MAX_DOCS = 4;
const SUPPORTED = ["inventory_item", "contact", "hr_employee", "vehicle", "purchase_order", "purchase_invoice"];

export function useEntityAttachments(entityType, recordId) {
  const { session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  return useQuery({
    queryKey: ["entity-attachments", activeCompanyId, entityType, recordId],
    queryFn: async () => (await runly.chat.entityAttachments(entityType, recordId, token))?.data ?? [],
    enabled: Boolean(token && recordId && SUPPORTED.includes(entityType)),
    staleTime: 60_000,
    retry: false,
  });
}

// `viewing`/`onViewing` let the card's main photo open the same gallery; without them the state is local.
export function EntityAttachments({ entityType, recordId, className, viewing: viewingProp, onViewing }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const { data: files = [] } = useEntityAttachments(entityType, recordId);
  const [localViewing, setLocalViewing] = useState(-1);
  const viewing = viewingProp ?? localViewing;
  const setViewing = onViewing ?? setLocalViewing;
  const [allDocs, setAllDocs] = useState(false);
  const [allImages, setAllImages] = useState(false);
  const thumbResolver = useMemo(() => createUrlBatcher(async (ids, variant) => (await runly.files.batchSignedUrls(ids, token, { variant }).catch(() => null))?.data ?? {}), [token, activeCompanyId]);
  const images = files.filter((f) => f.isImage);
  const docs = files.filter((f) => !f.isImage);
  if (!files.length) return null;
  const indexOf = (f) => files.findIndex((x) => x.id === f.id);
  const download = async (f) => {
    const url = (await runly.files.getSignedUrl(f.id, token).catch(() => null))?.data?.signedUrl;
    if (!url) { toast.error("No se pudo descargar el archivo."); return; }
    // Storage answers a signed URL with `download=` as an attachment, so the file is saved instead of opened.
    const a = document.createElement("a");
    a.href = `${url}${url.includes("?") ? "&" : "?"}download=${encodeURIComponent(f.originalName)}`;
    a.download = f.originalName; a.rel = "noopener noreferrer";
    a.click();
  };
  const shownImages = allImages ? images : images.slice(0, MAX_THUMBS);
  const shownDocs = allDocs ? docs : docs.slice(0, MAX_DOCS);

  return (
    <section aria-label="Archivos del registro" className={cn("space-y-3", className)}>
      {images.length > 0 && (
        <div>
          <p className="mb-1.5 text-xs font-medium text-[hsl(var(--muted-foreground))]">Imágenes ({images.length})</p>
          <ul className="flex flex-wrap gap-2">
            {shownImages.map((f) => (
              <li key={f.id}>
                <button type="button" onClick={() => setViewing(indexOf(f))} aria-label={`Ver ${f.originalName}`} className="block h-16 w-16 cursor-pointer overflow-hidden rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50">
                  <MediaThumb item={{ fileAssetId: f.id, mimeType: f.mimeType, contentRevision: f.contentRevision }} resolveSignedUrl={thumbResolver} variant="tile" className="h-16 w-16" />
                </button>
              </li>
            ))}
            {!allImages && images.length > MAX_THUMBS && (
              <li><button type="button" onClick={() => setAllImages(true)} className="flex h-16 w-16 cursor-pointer items-center justify-center rounded-lg bg-[hsl(var(--muted)/0.6)] text-xs font-medium hover:bg-[hsl(var(--muted))]">Ver todas +{images.length - MAX_THUMBS}</button></li>
            )}
          </ul>
        </div>
      )}
      {docs.length > 0 && (
        <div>
          <p className="mb-1.5 text-xs font-medium text-[hsl(var(--muted-foreground))]">Archivos ({docs.length})</p>
          <ul className="divide-y divide-[hsl(var(--border))] rounded-2xl bg-[hsl(var(--muted)/0.4)]">
            {shownDocs.map((f) => (
              <li key={f.id} className="flex min-w-0 items-center gap-3 px-3 py-2">
                <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", fileTypeStyle(f.mimeType, f.originalName).tile)}><FileTypeIcon mimeType={f.mimeType} name={f.originalName} size={16} /></span>
                <button type="button" onClick={() => setViewing(indexOf(f))} className="min-w-0 flex-1 cursor-pointer text-left outline-none">
                  <span className="block truncate text-sm font-medium">{f.originalName}</span>
                  <span className="block truncate text-xs text-[hsl(var(--muted-foreground))]">{[formatBytes(f.sizeBytes), f.createdAt && new Date(f.createdAt).toLocaleDateString("es-MX", { dateStyle: "medium" })].filter(Boolean).join(" · ")}</span>
                </button>
                <button type="button" aria-label={`Vista previa de ${f.originalName}`} title="Vista previa" onClick={() => setViewing(indexOf(f))} className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--foreground)/0.07)]"><Eye size={15} aria-hidden /></button>
                <button type="button" aria-label={`Descargar ${f.originalName}`} title="Descargar" onClick={() => download(f)} className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--foreground)/0.07)]"><Download size={15} aria-hidden /></button>
              </li>
            ))}
          </ul>
          {!allDocs && docs.length > MAX_DOCS && (
            <button type="button" onClick={() => setAllDocs(true)} className="mt-1.5 cursor-pointer px-1 text-xs font-medium text-(--brand-primary) hover:underline">Ver todos ({docs.length})</button>
          )}
        </div>
      )}
      {viewing >= 0 && (
        <Suspense fallback={null}>
          <FilesContentViewer
            key={`${session?.user?.id}|${activeCompanyId}`}
            open
            onOpenChange={(o) => { if (!o) setViewing(-1); }}
            files={files}
            activeIndex={viewing}
            onIndexChange={setViewing}
            onResolveSignedUrl={async (f) => (await runly.files.getSignedUrl(f.id, token).catch(() => null))?.data?.signedUrl ?? null}
            onResolveImageVariant={async (f, variant) => (await runly.files.getSignedUrl(f.id, token, { variant }).catch(() => null))?.data?.signedUrl ?? null}
          />
        </Suspense>
      )}
    </section>
  );
}
