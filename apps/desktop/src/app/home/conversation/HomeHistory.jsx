// History of the person's Home conversations: new chat, search by title, pinned first, sections by day, rename, pin,
// archive / restore and delete (confirmed). Deleted ones wait 30 days in "Eliminadas" (restore or delete permanently).
// Titles come from the first words of the conversation, never from a model.
import { useMemo, useState } from "react";
import { Archive, ArchiveRestore, Loader2, MessageSquarePlus, MoreHorizontal, Pencil, Pin, PinOff, RotateCcw, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  Button, ConfirmDialog, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, EmptyState, ErrorState, Input, SegmentedControl, Skeleton, TextField, cn,
} from "@runly/ui";
import { groupByDate } from "./turns";
import { useHomeConversations } from "./useHomeConversations";

function RenameDialog({ conv, onClose, onSave, saving }) {
  const [title, setTitle] = useState(conv.title);
  const valid = title.trim().length > 0 && title.trim().length <= 80;
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent size="md">
        <DialogHeader icon={Pencil}>
          <DialogTitle>Cambiar nombre</DialogTitle>
          <DialogDescription>Solo tú ves tus conversaciones de Inicio.</DialogDescription>
        </DialogHeader>
        <form id="home-rename" onSubmit={(e) => { e.preventDefault(); if (valid) onSave(title.trim()); }}>
          <TextField label="Nombre" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} autoFocus />
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
          <Button type="submit" form="home-rename" disabled={!valid || saving}>Guardar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const purgeDate = (iso) => (iso ? new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short" }) : "");

function Row({ conv, active, onOpen, onAction }) {
  const deleted = conv.status === "deleted";
  return (
    <li className="group/row relative">
      <button
        type="button"
        disabled={deleted}
        onClick={() => onOpen(conv.id)}
        aria-current={active || undefined}
        className={cn("flex w-full cursor-pointer flex-col rounded-md py-2 pl-3 pr-9 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50", active ? "bg-(--brand-primary)/12" : "hover:bg-[hsl(var(--foreground)/0.05)]")}
      >
        <span className="flex items-center gap-1.5 truncate text-sm font-medium">{conv.pinned && <Pin size={12} className="shrink-0 text-[hsl(var(--muted-foreground))]" aria-label="Fijada" />}<span className="truncate">{conv.title}</span></span>
        {deleted
          ? <span className="truncate text-xs text-[hsl(var(--muted-foreground))]">Se eliminará definitivamente el {purgeDate(conv.purgeAt)}</span>
          : conv.preview && <span className="truncate text-xs text-[hsl(var(--muted-foreground))]">{conv.preview}</span>}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`Opciones de ${conv.title}`} className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-[hsl(var(--muted-foreground))] outline-none hover:bg-[hsl(var(--foreground)/0.08)] focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50">
            <MoreHorizontal size={15} aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          {deleted ? (
            <>
              <DropdownMenuItem onSelect={() => onAction("restore", conv)}><RotateCcw size={14} aria-hidden /> Restaurar</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => onAction("purge", conv)} className="text-[hsl(var(--destructive))]"><Trash2 size={14} aria-hidden /> Eliminar definitivamente</DropdownMenuItem>
            </>
          ) : (<>
          <DropdownMenuItem onSelect={() => onAction("rename", conv)}><Pencil size={14} aria-hidden /> Cambiar nombre</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onAction("pin", conv)}>{conv.pinned ? <><PinOff size={14} aria-hidden /> Desfijar</> : <><Pin size={14} aria-hidden /> Fijar</>}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onAction("archive", conv)}>{conv.status === "archived" ? <><ArchiveRestore size={14} aria-hidden /> Restaurar</> : <><Archive size={14} aria-hidden /> Archivar</>}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onAction("delete", conv)} className="text-[hsl(var(--destructive))]"><Trash2 size={14} aria-hidden /> Eliminar</DropdownMenuItem>
          </>)}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

export function HomeHistory({ activeId, onOpen, onNew, onDeleted, className }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("active");
  const [renaming, setRenaming] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const list = useHomeConversations({ q, status });
  const sections = useMemo(() => groupByDate(list.items), [list.items]);

  async function act(kind, conv) {
    if (kind === "rename") return setRenaming(conv);
    if (kind === "delete") return setDeleting({ ...conv, permanent: false });
    if (kind === "purge") return setDeleting({ ...conv, permanent: true });
    if (kind === "restore") {
      try {
        await list.restore.mutateAsync(conv.id);
        toast.success("Conversación restaurada.");
      } catch (err) {
        toast.error(err?.message ?? "No se pudo restaurar.");
      }
      return undefined;
    }
    const patch = kind === "pin" ? { pinned: !conv.pinned } : { archived: conv.status !== "archived" };
    try {
      await list.update.mutateAsync({ id: conv.id, patch });
      if (kind === "archive") toast.success(patch.archived ? "Conversación archivada." : "Conversación restaurada.");
    } catch (err) {
      toast.error(err?.message ?? "No se pudo actualizar.");
    }
    return undefined;
  }

  const empty = !list.loading && !list.error && !list.pinned.length && !list.items.length;
  return (
    <nav aria-label="Historial de conversaciones" className={cn("flex h-full min-h-0 flex-col gap-3", className)}>
      <Button type="button" className="w-full justify-start gap-2" onClick={onNew}><MessageSquarePlus size={16} aria-hidden /> Nueva conversación</Button>
      <div className="relative">
        <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por título..." aria-label="Buscar conversaciones" className="h-9 pl-9" autoComplete="off" />
      </div>
      <SegmentedControl size="sm" ariaLabel="Conversaciones" value={status} onChange={setStatus} options={[{ value: "active", label: "Recientes" }, { value: "archived", label: "Archivadas" }, { value: "deleted", label: "Eliminadas" }]} />
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        {list.loading && <div className="space-y-2" aria-busy="true">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-11 w-full" />)}</div>}
        {list.error && <ErrorState className="py-4" title="No se pudo cargar el historial" description={list.error.message} showReport={false} onRetry={() => list.refetch()} />}
        {empty && (
          <EmptyState
            icon={status === "archived" ? Archive : status === "deleted" ? Trash2 : MessageSquarePlus}
            title={q.trim() ? "Sin resultados" : status === "archived" ? "Nada archivado" : status === "deleted" ? "Nada eliminado" : "Aún no hay conversaciones"}
            description={q.trim() ? "Ningún título coincide." : status === "archived" ? "Lo que archives aparecerá aquí." : status === "deleted" ? "Lo que elimines se conserva aquí 30 días." : "Escribe una consulta en Inicio para empezar."}
          />
        )}
        {list.pinned.length > 0 && (
          <section className="mb-3">
            <h3 className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">Fijadas</h3>
            <ul>{list.pinned.map((c) => <Row key={c.id} conv={c} active={c.id === activeId} onOpen={onOpen} onAction={act} />)}</ul>
          </section>
        )}
        {sections.map((s) => (
          <section key={s.label} className="mb-3">
            <h3 className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">{s.label}</h3>
            <ul>{s.items.map((c) => <Row key={c.id} conv={c} active={c.id === activeId} onOpen={onOpen} onAction={act} />)}</ul>
          </section>
        ))}
        {list.hasMore && (
          <Button type="button" variant="ghost" size="sm" className="w-full gap-1.5" disabled={list.loadingMore} onClick={() => list.loadMore()}>
            {list.loadingMore && <Loader2 size={14} className="animate-spin" aria-hidden />} Ver más
          </Button>
        )}
      </div>
      {renaming && (
        <RenameDialog
          conv={renaming}
          saving={list.update.isPending}
          onClose={() => setRenaming(null)}
          onSave={async (title) => {
            try {
              await list.update.mutateAsync({ id: renaming.id, patch: { title } });
              setRenaming(null);
            } catch (err) {
              toast.error(err?.message ?? "No se pudo cambiar el nombre.");
            }
          }}
        />
      )}
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(v) => { if (!v) setDeleting(null); }}
        title={deleting?.permanent ? "Eliminar definitivamente" : "Eliminar conversación"}
        description={deleting?.permanent
          ? "Se borran sus mensajes y su memoria ahora mismo. No se puede deshacer."
          : "Desaparece de tu historial, su memoria se borra y deja de usarse como contexto. Podrás restaurarla desde Eliminadas durante 30 días."}
        detail={deleting?.title}
        confirmLabel={deleting?.permanent ? "Eliminar definitivamente" : "Eliminar"}
        loading={list.remove.isPending}
        onConfirm={async () => {
          const id = deleting.id;
          try {
            await list.remove.mutateAsync({ id, permanent: deleting.permanent });
            setDeleting(null);
            onDeleted?.(id);
          } catch (err) {
            toast.error(err?.message ?? "No se pudo eliminar.");
          }
        }}
      />
    </nav>
  );
}
