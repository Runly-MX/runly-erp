// A record chosen in the Home input, shown in place like an answer: photo or icon, title,
// status, every detail one click away from the clipboard, and a button to open the full
// record. Same permission-aware preview the Chat cards use; loaded on demand.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { motion } from "motion/react";
import { toast } from "sonner";
import { ArrowLeft, Copy, ExternalLink } from "lucide-react";
import { Button, ErrorState, Skeleton } from "@runly/ui";
import { useAuth } from "../../auth/AuthProvider";
import { runly } from "../../lib/runly";
import { fadeRise } from "../../lib/motion";
import { EntityTypeTile } from "../../modules/runly.chat/components/EntityTypeTile";
import { EntityAttachments, useEntityAttachments } from "../../modules/runly.chat/components/EntityAttachments";
import { EntityStatusChip } from "../../modules/runly.chat/components/EntityPreviewContent";
import { ENTITY_TYPE_BY_VALUE } from "../../modules/runly.chat/lib/entityReferenceTypes";

function copy(value, label) {
  navigator.clipboard?.writeText(String(value)).then(() => toast.success(`${label} copiado.`), () => toast.error("No se pudo copiar."));
}

export default function HomeRecordWorkspace({ work, onClose }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const { entityType, recordId } = work;
  const query = useQuery({
    queryKey: ["chat-entity-preview", entityType, recordId],
    queryFn: async () => (await runly.chat.previewEntity(entityType, recordId, token))?.data ?? null,
    enabled: Boolean(token),
    staleTime: 60_000,
    retry: false,
  });
  const data = query.data;
  const [viewing, setViewing] = useState(-1);
  const files = useEntityAttachments(entityType, recordId).data ?? [];
  const firstImage = files.findIndex((f) => f.isImage);
  const images = files.filter((f) => f.isImage).length;
  // The record's own photo wins; otherwise its first real image attachment stands in for the generic icon.
  const declared = data?.photoFileId ?? data?.avatarFileId ?? data?.coverImageFileId ?? null;
  const mainId = declared ?? files[firstImage]?.id ?? null;
  const mainIndex = Math.max(0, files.findIndex((f) => f.id === mainId));
  const label = ENTITY_TYPE_BY_VALUE[entityType]?.label ?? "Registro";

  return (
    <motion.section initial="hidden" animate="show" variants={fadeRise} aria-label={`${label}: ${data?.title ?? work.title ?? ""}`} className="fluid-glass fluid-glass-strong mx-auto w-full max-w-2xl overflow-hidden rounded-[1.75rem]">
      <header className="flex items-center gap-2 px-3 py-2.5">
        <Button type="button" variant="ghost" size="sm" className="gap-1.5" aria-label="Volver a Inicio" onClick={onClose}><ArrowLeft size={15} aria-hidden /> Inicio</Button>
        <span className="min-w-0 flex-1 truncate text-center text-xs font-medium text-[hsl(var(--muted-foreground))]">{label}</span>
        {(data?.url ?? work.target)
          ? <Button asChild size="sm" className="gap-1.5"><Link to={data?.url ?? work.target}><ExternalLink size={14} aria-hidden /> Abrir</Link></Button>
          : <Button type="button" size="sm" className="gap-1.5" disabled><ExternalLink size={14} aria-hidden /> Abrir</Button>}
      </header>
      <div className="space-y-4 px-5 pb-5 pt-1">
        {query.isLoading && (
          <div className="flex items-center gap-4"><Skeleton className="h-20 w-20 rounded-xl" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-1/3" /></div></div>
        )}
        {query.isError && (
          <ErrorState className="py-6" title="No se puede mostrar aquí" description="Ábrelo completo para verlo." showReport={false} onRetry={() => query.refetch()} />
        )}
        {data && (
          <>
            <div className="flex items-start gap-4">
              {mainId && files.length ? (
                <button type="button" onClick={() => setViewing(mainIndex)} aria-label="Ver fotografías" className="relative shrink-0 cursor-pointer rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50">
                  <EntityTypeTile reference={declared ? data : { ...data, coverImageFileId: mainId }} size={80} />
                  {images > 1 && <span className="absolute bottom-1 right-1 rounded-full bg-black/60 px-1.5 text-[10px] font-medium text-white">{images}</span>}
                </button>
              ) : <EntityTypeTile reference={data} size={80} />}
              <div className="min-w-0 flex-1">
                <h2 className="break-words text-lg font-semibold leading-snug text-[hsl(var(--foreground))]">{data.title}</h2>
                {data.subtitle && <p className="break-words text-sm text-[hsl(var(--muted-foreground))]">{data.subtitle}</p>}
                <div className="mt-2"><EntityStatusChip reference={data} /></div>
              </div>
              <Button type="button" variant="ghost" size="icon" aria-label="Copiar título" title="Copiar título" onClick={() => copy(data.title, "Título")}><Copy size={15} aria-hidden /></Button>
            </div>
            {data.details?.length > 0 && (
              <dl className="divide-y divide-[hsl(var(--border))] rounded-2xl bg-[hsl(var(--muted)/0.4)]">
                {data.details.map((row) => (
                  <div key={row.label} className="flex items-center gap-3 px-3.5 py-2.5">
                    <dt className="w-36 shrink-0 text-xs text-[hsl(var(--muted-foreground))]">{row.label}</dt>
                    <dd className="min-w-0 flex-1 break-words text-sm font-medium">{row.value}</dd>
                    <button type="button" aria-label={`Copiar ${row.label}`} title={`Copiar ${row.label}`} onClick={() => copy(row.value, row.label)} className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-[hsl(var(--muted-foreground))] outline-none hover:bg-[hsl(var(--foreground)/0.07)] hover:text-[hsl(var(--foreground))] focus-visible:ring-2 focus-visible:ring-(--brand-primary)/45"><Copy size={14} aria-hidden /></button>
                  </div>
                ))}
              </dl>
            )}
            <EntityAttachments entityType={entityType} recordId={recordId} viewing={viewing} onViewing={setViewing} />
          </>
        )}
      </div>
    </motion.section>
  );
}
