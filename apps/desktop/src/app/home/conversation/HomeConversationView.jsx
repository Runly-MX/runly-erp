// A Home conversation on screen (Home 3 Block B): every turn stays, one after the other, like a chat, with the composer
// pinned at the bottom. Results use the full width (tables and charts are not squeezed into a bubble). Older messages
// load by page on demand; opening a long conversation reads its last page only and re-runs no query by itself.
import { Fragment, useEffect, useMemo } from "react";
import { motion } from "motion/react";
import { ArrowDown, ArrowLeft, CornerDownRight, CornerUpLeft, History, Loader2, MessageSquarePlus, Sparkles, X } from "lucide-react";
import { Button, ErrorState, Skeleton } from "@runly/ui";
import { DURATION, EASE } from "../../../lib/motion";
import { useStickToBottom } from "../../../lib/useStickToBottom";
import { HomeComposer } from "../HomeComposer";
import { HomeConversationContext } from "./context";
import { ConversationMenu } from "./ConversationMenu";
import { AssistantMessage, AttachmentsBlock, LiveAnswer, UserMessage } from "./HomeMessages";

// "Grafica de inventario" without a dimension: the choice is asked here and is not stored until a dimension is picked.
function DimensionAsk({ ask, source, onPick, onCancel }) {
  return (
    <div className="fluid-glass w-full rounded-[1.5rem] p-4 md:p-5">
      <p className="text-sm font-medium">¿Por qué quieres agruparlo?</p>
      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Agrupar por">
        {(source?.dimensions ?? []).map((d) => (
          <Button key={d.key} type="button" variant="outline" size="sm" className="rounded-full" onClick={() => onPick(d.key)}>{d.label}</Button>
        ))}
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>Cancelar</Button>
      </div>
      <p className="mt-2 text-xs text-[hsl(var(--muted-foreground))]">«{ask.text}»</p>
    </div>
  );
}

// A continuation that fits more than one earlier result ("solo Cisco" after a MirAI answer): the person picks which one.
function ContextAsk({ ask, onPick, onCancel }) {
  return (
    <div className="fluid-glass w-full rounded-[1.5rem] p-4 md:p-5">
      <p className="text-sm font-medium">¿Sobre qué resultado continúo?</p>
      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Continuar desde">
        {ask.options.map((o) => (
          <Button key={o.id ?? o.title} type="button" variant="outline" size="sm" className="max-w-full rounded-full" onClick={() => onPick(o)}><span className="truncate">{o.title}</span></Button>
        ))}
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>Cancelar</Button>
      </div>
      <p className="mt-2 text-xs text-[hsl(var(--muted-foreground))]">«{ask.text}»</p>
    </div>
  );
}

// CX3: what the next turn replies to: who wrote it, what kind of content, a short fragment; removable.
const AUTHOR = { user: "Tú", mirai: "MirAI", runly: "Runly" };
const KIND = { answer: "respuesta", result: "resultado", search: "búsqueda", text: "mensaje", mirai: "pregunta", query: "consulta" };
const PART = { text: "fragmento", row: "fila", group: "grupo", record: "registro" };
function ReplyChip({ reply, onClear }) {
  return (
    <div className="flex w-full items-center gap-2 rounded-2xl bg-[hsl(var(--foreground)/0.06)] px-3 py-1.5 text-xs" role="status">
      {reply.askMirai ? <Sparkles size={13} className="shrink-0" aria-hidden /> : <CornerUpLeft size={13} className="shrink-0" aria-hidden />}
      <span className="min-w-0 flex-1 truncate">
        <span className="font-medium">{reply.askMirai ? "Preguntar a MirAI sobre" : "Respondiendo a"} {AUTHOR[reply.author] ?? "mensaje"}</span>
        <span className="text-[hsl(var(--muted-foreground))]"> · {reply.part ? PART[reply.part.kind] : KIND[reply.kind] ?? "mensaje"}: «{reply.part?.text ?? reply.excerpt}»</span>
      </span>
      <button type="button" aria-label="Quitar la referencia" onClick={onClear} className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-[hsl(var(--foreground)/0.08)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"><X size={12} aria-hidden /></button>
    </div>
  );
}

export default function HomeConversationView({ conv, sources, isMobile, composer, continueFrom, onClearContinue, onContinueFrom, replyTo, onReply, onClearReply, onRegenerate, ask, askSource, onAskPick, onAskCancel, onMirai, onNew, onHome, onHistory, onDocumentJob }) {
  const pendingByKey = useMemo(() => new Map(conv.pending.map((p) => [p.clientKey, p])), [conv.pending]);
  // The export or report the person asked for in each query turn, for "Regenerar" on its answer.
  const intents = useMemo(() => new Map(conv.items.filter((m) => m.role === "user" && m.home?.kind === "query" && m.home.action && m.clientKey)
    .map((m) => [`${m.clientKey}:r`, { action: m.home.action, format: m.home.format }])), [conv.items]);
  // CX1/CX3: replies and regeneration reach every message through the context (only where the message supports them).
  const context = useMemo(() => ({ onDocumentJob, onReply, onRegenerate, miraiAvailable: Boolean(onMirai) }), [onDocumentJob, onReply, onRegenerate, onMirai]);

  // One scroll container: follows new content only while the reader is at the end; the person's own turn always
  // goes to the end; older pages keep the reading position.
  const { scrollerRef, contentRef, atBottom, toEnd, beforePrepend } = useStickToBottom({
    firstKey: conv.items[0]?.id, lastKey: conv.items.at(-1)?.id, forceKey: conv.pending.at(-1)?.clientKey,
  });
  useEffect(() => { if (ask) toEnd(); }, [ask, toEnd]);

  return (
    <HomeConversationContext.Provider value={context}>
      <section className="flex min-h-0 w-full flex-1 flex-col" aria-label="Conversación">
        <motion.header initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: DURATION.view, ease: EASE.out }} className="mx-auto flex w-full max-w-5xl shrink-0 items-center gap-2 px-3 pb-2 pt-3 md:px-6 md:pt-4">
          <Button type="button" variant="ghost" size="sm" className="shrink-0 gap-1.5" aria-label="Volver a Inicio" onClick={onHome}><ArrowLeft size={15} aria-hidden /> <span className="max-sm:sr-only">Inicio</span></Button>
          <Button type="button" variant="ghost" size="sm" className="shrink-0 gap-1.5" onClick={onHistory}><History size={15} aria-hidden /> <span className="max-sm:sr-only">Historial</span></Button>
          <h1 className="min-w-0 flex-1 truncate text-center text-sm font-medium text-[hsl(var(--muted-foreground))]">{conv.conversation?.title ?? "Nueva conversación"}</h1>
          <ConversationMenu conversation={conv.conversation} />
          <Button type="button" variant="ghost" size="sm" className="shrink-0 gap-1.5" onClick={onNew}><MessageSquarePlus size={15} aria-hidden /> <span className="max-sm:sr-only">Nueva</span></Button>
        </motion.header>

        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: DURATION.view, ease: EASE.out }} className="relative min-h-0 flex-1">
        <div ref={scrollerRef} data-home-scroller className="h-full overflow-y-auto overflow-x-hidden overscroll-contain [overflow-anchor:none]">
        <div ref={contentRef} className="mx-auto w-full max-w-5xl space-y-5 px-3 pb-4 pt-2 md:px-6" aria-live="polite">
          {conv.hasOlder && (
            <div className="flex justify-center">
              <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={conv.loadingOlder} onClick={() => { beforePrepend(); conv.loadOlder(); }}>
                {conv.loadingOlder && <Loader2 size={14} className="animate-spin" aria-hidden />} Ver mensajes anteriores
              </Button>
            </div>
          )}
          {conv.loading && <div className="space-y-4" aria-busy="true"><Skeleton className="ml-auto h-10 w-56" /><Skeleton className="h-40 w-full" /></div>}
          {conv.error && (
            <ErrorState
              title={conv.error.status === 404 ? "Esta conversación no está disponible" : "No se pudo abrir la conversación"}
              description={conv.error.status === 404 ? "Se eliminó, es de otra empresa o no es tuya." : conv.error.message}
              showReport={false}
              onRetry={conv.error.status === 404 ? undefined : () => window.location.reload()}
            />
          )}
          {conv.items.map((m) => (
            <Fragment key={m.id}>
              <span id={`hm-${m.id}`} className="block scroll-mt-24" aria-hidden />
              {m.role === "user" ? (
                <>
                  <UserMessage message={m} pending={pendingByKey.get(m.clientKey)} onRetry={() => conv.retry(m.clientKey)} onCancel={() => conv.cancel(m.clientKey)} />
                  {m.home?.kind === "attachments" && !m.pending && <AttachmentsBlock message={m} conversationId={conv.conversation?.id} />}
                  {m.home?.kind === "mirai" && ["sending", "stopped"].includes(pendingByKey.get(m.clientKey)?.status) && (
                    <LiveAnswer pending={pendingByKey.get(m.clientKey)} onStop={() => conv.stop(m.clientKey)} onRetry={() => conv.retry(m.clientKey)} onDiscard={() => conv.cancel(m.clientKey)} />
                  )}
                </>
              ) : (
                <AssistantMessage message={m} sources={sources} onSend={conv.send} onContinueFrom={onContinueFrom} onMirai={onMirai} intent={intents.get(m.clientKey)} conversationId={conv.conversation?.id} />
              )}
            </Fragment>
          ))}
          {ask && (ask.kind === "context"
            ? <ContextAsk ask={ask} onPick={onAskPick} onCancel={onAskCancel} />
            : <DimensionAsk ask={ask} source={askSource} onPick={onAskPick} onCancel={onAskCancel} />)}
        </div>
        </div>
        {!atBottom && (
          <button type="button" onClick={() => toEnd(true)} className="fluid-glass absolute bottom-3 left-1/2 z-10 flex h-9 -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-[hsl(var(--foreground))] shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50">
            <ArrowDown size={14} aria-hidden /> Ir al final
          </button>
        )}
        </motion.div>

        {(continueFrom || replyTo || !isMobile) && (
          <footer className="mx-auto flex w-full max-w-2xl shrink-0 flex-col gap-2 px-3 pb-4 pt-2 md:px-0 md:pb-10">
            {replyTo && <ReplyChip reply={replyTo} onClear={onClearReply} />}
            {continueFrom && !replyTo?.plan && (
              <div className="flex w-full items-center gap-2 rounded-full bg-(--brand-primary)/10 px-3 py-1.5 text-xs">
                <CornerDownRight size={13} aria-hidden /> <span className="min-w-0 flex-1 truncate">Continuando desde: {continueFrom.title}</span>
                <button type="button" aria-label="Seguir desde la última consulta" onClick={onClearContinue} className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full hover:bg-[hsl(var(--foreground)/0.08)]"><X size={12} aria-hidden /></button>
              </div>
            )}
            {!isMobile && (
              <div className="w-full">
                <HomeComposer variant="hero" opensUp focusOnMount {...composer} />
              </div>
            )}
          </footer>
        )}
      </section>
    </HomeConversationContext.Provider>
  );
}
