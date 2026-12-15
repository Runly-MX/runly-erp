// Header menu of an open Home conversation: rename and share (read-only link; whoever opens it continues in their own copy).
import { useState } from "react";
import { Copy, Link2Off, MoreHorizontal, Pencil, Share2 } from "lucide-react";
import { toast } from "sonner";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Input, TextField } from "@runly/ui";
import { useAuth } from "../../../auth/AuthProvider";
import { runly } from "../../../lib/runly";
import { useHomeConversations } from "./useHomeConversations";

export const shareUrl = (token) => `${window.location.origin}${window.location.pathname}?shared=${token}`;

function RenameDialog({ conv, onClose }) {
  const { update } = useHomeConversations({ enabled: false });
  const [title, setTitle] = useState(conv.title);
  const valid = title.trim().length > 0 && title.trim().length <= 80;
  async function save(e) {
    e.preventDefault();
    if (!valid) return;
    try { await update.mutateAsync({ id: conv.id, patch: { title: title.trim() } }); onClose(); } catch (err) { toast.error(err?.message ?? "No se pudo cambiar el nombre."); }
  }
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent size="md">
        <DialogHeader icon={Pencil}><DialogTitle>Cambiar nombre</DialogTitle><DialogDescription>El nombre de esta conversación.</DialogDescription></DialogHeader>
        <form id="conv-rename" onSubmit={save}><TextField label="Nombre" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} autoFocus /></form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
          <Button type="submit" form="conv-rename" disabled={!valid || update.isPending}>Guardar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ShareDialog({ conv, onClose }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const [link, setLink] = useState(null);
  const [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true);
    try { setLink(shareUrl((await runly.home.conversations.share(conv.id, token)).token)); } catch (err) { toast.error(err?.message ?? "No se pudo crear el enlace."); } finally { setBusy(false); }
  }
  async function revoke() {
    setBusy(true);
    try { await runly.home.conversations.unshare(conv.id, token); setLink(null); toast.success("Enlace desactivado."); } catch (err) { toast.error(err?.message ?? "No se pudo desactivar."); } finally { setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent size="md">
        <DialogHeader icon={Share2}>
          <DialogTitle>Compartir conversación</DialogTitle>
          <DialogDescription>Cualquier persona de tu empresa con el enlace puede leerla y continuar en su propia conversación. Solo ve el texto que sus permisos le permitan; las tarjetas y resultados no se comparten y tú sigues siendo la única persona que puede modificar esta.</DialogDescription>
        </DialogHeader>
        {link && <Input readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Enlace para compartir" />}
        <DialogFooter>
          {link ? (
            <>
              <Button type="button" variant="outline" disabled={busy} onClick={revoke}><Link2Off size={14} aria-hidden /> Dejar de compartir</Button>
              <Button type="button" onClick={() => navigator.clipboard.writeText(link).then(() => toast.success("Enlace copiado."), () => toast.error("No se pudo copiar."))}><Copy size={14} aria-hidden /> Copiar enlace</Button>
            </>
          ) : (
            <Button type="button" disabled={busy} onClick={create}>Crear enlace</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ConversationMenu({ conversation }) {
  const [dialog, setDialog] = useState(null);
  if (!conversation?.id) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className="shrink-0" aria-label="Opciones de la conversación"><MoreHorizontal size={16} aria-hidden /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setDialog("rename")}><Pencil size={14} aria-hidden /> Cambiar nombre</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog("share")}><Share2 size={14} aria-hidden /> Compartir</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === "rename" && <RenameDialog conv={conversation} onClose={() => setDialog(null)} />}
      {dialog === "share" && <ShareDialog conv={conversation} onClose={() => setDialog(null)} />}
    </>
  );
}
