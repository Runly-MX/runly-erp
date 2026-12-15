// Opened from ?shared=<token>: read-only text of a shared conversation; "Continuar" copies it into the reader's own conversation.
import { useQuery } from "@tanstack/react-query";
import { Share2 } from "lucide-react";
import { toast } from "sonner";
import { useState } from "react";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, ErrorState, Skeleton, cn } from "@runly/ui";
import { useAuth } from "../../../auth/AuthProvider";
import { runly } from "../../../lib/runly";

export default function SharedConversationDialog({ token, onClose, onContinued }) {
  const { session } = useAuth();
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ["home-shared", token], queryFn: () => runly.home.conversations.shared(token, session?.access_token), enabled: Boolean(session?.access_token), retry: false });
  async function proceed() {
    setBusy(true);
    try { onContinued(await runly.home.conversations.continueShared(token, session?.access_token)); } catch (err) { toast.error(err?.message ?? "No se pudo continuar."); setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent size="lg">
        <DialogHeader icon={Share2}>
          <DialogTitle>{q.data?.title ?? "Conversación compartida"}</DialogTitle>
          <DialogDescription>Solo lectura. Al continuar se crea tu propia conversación con este texto.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[50vh] space-y-2 overflow-y-auto">
          {q.isLoading && <Skeleton className="h-24 w-full" />}
          {q.error && <ErrorState title="Enlace no disponible" description="Se dejó de compartir, no existe o es de otra empresa." showReport={false} />}
          {q.data?.items.map((m) => (
            <div key={m.id} className={cn("max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm", m.role === "user" ? "ml-auto bg-(--brand-primary)/15" : "bg-[hsl(var(--foreground)/0.06)]")}>{m.body}</div>
          ))}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cerrar</Button>
          <Button type="button" disabled={!q.data?.items.length || busy} onClick={proceed}>Continuar en mi conversación</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
