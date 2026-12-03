// MirAI inside the Home (H4). Not a second assistant: it is the same MiraiSidebarThread
// the side panel uses (messages, proposal cards with confirmation, attachments,
// "Detener"), on one of the person's own MirAI conversations. The thread is also made
// the panel's active one, so "Abrir en el panel" continues it from any module.
import { motion } from "motion/react";
import { ArrowLeft, PanelRightOpen, Sparkles } from "lucide-react";
import { MiraiSidebarThread } from "../../modules/runly.chat/components/MiraiSidebarThread";
import { openMiraiSidebar } from "../../modules/runly.chat/lib/miraiPageContext";
import { fadeRise } from "../../lib/motion";

export function HomeMiraiConversation({ conversation, onClose, onSent }) {
  return (
    <motion.section
      initial="hidden"
      animate="show"
      variants={fadeRise}
      aria-label="Conversación con MirAI"
      className="fluid-glass fluid-glass-strong mx-auto flex h-[calc(var(--shell-viewport-height,100dvh)-10.5rem)] w-full max-w-3xl flex-col overflow-hidden rounded-[1.75rem] md:h-[calc(var(--shell-viewport-height,100dvh)-12.5rem)]"
    >
      <header className="flex shrink-0 items-center gap-2 px-3 py-2.5">
        <button
          type="button"
          onClick={onClose}
          className="flex h-10 cursor-pointer items-center gap-1.5 rounded-full px-3 text-sm font-medium text-[hsl(var(--muted-foreground))] outline-none transition-colors hover:bg-[hsl(var(--foreground)/0.06)] hover:text-[hsl(var(--foreground))] focus-visible:ring-2 focus-visible:ring-(--brand-primary)/45"
        >
          <ArrowLeft size={16} aria-hidden /> Inicio
        </button>
        <span className="flex min-w-0 flex-1 items-center justify-center gap-1.5 text-sm font-semibold text-[hsl(var(--foreground))]">
          <Sparkles size={15} aria-hidden className="text-(--fluid-tint)" /> MirAI
        </span>
        <button
          type="button"
          onClick={() => openMiraiSidebar()}
          title="Continuar en el panel lateral"
          className="flex h-10 cursor-pointer items-center gap-1.5 rounded-full px-3 text-sm text-[hsl(var(--muted-foreground))] outline-none transition-colors hover:bg-[hsl(var(--foreground)/0.06)] hover:text-[hsl(var(--foreground))] focus-visible:ring-2 focus-visible:ring-(--brand-primary)/45"
        >
          <PanelRightOpen size={16} aria-hidden /> <span className="max-sm:sr-only">Abrir en el panel</span>
        </button>
      </header>
      <MiraiSidebarThread key={conversation.id} conversationId={conversation.id} autoSend={conversation.text} onSent={onSent} />
    </motion.section>
  );
}
