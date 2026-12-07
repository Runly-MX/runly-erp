// A Home conversation on screen (Home 3 Block B): every turn stays, one after the other, like a chat, with the composer
// pinned at the bottom. Results use the full width (tables and charts are not squeezed into a bubble). Older messages
// load by page on demand; opening a long conversation reads its last page only and re-runs no query by itself.
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { ArrowLeft, CornerDownRight, History, Loader2, MessageSquarePlus, X } from "lucide-react";
import { Button, ErrorState, Skeleton, cn } from "@runly/ui";
import { HomeComposer } from "../HomeComposer";
import { HomeConversationContext } from "./context";
import { AssistantMessage, AttachmentsBlock, UserMessage } from "./HomeMessages";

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

export default function HomeConversationView({ conv, sources, isMobile, composer, continueFrom, onClearContinue, onContinueFrom, ask, askSource, onAskPick, onAskCancel, onMirai, onNew, onHome, onHistory, onDocumentJob }) {
  const endRef = useRef(null);
  const count = conv.items.length;
  const firstLoad = useRef(true);
  const pendingByKey = useMemo(() => new Map(conv.pending.map((p) => [p.clientKey, p])), [conv.pending]);
  // The export or report the person asked for in each query turn, for "Regenerar" on its answer.
  const intents = useMemo(() => new Map(conv.items.filter((m) => m.role === "user" && m.home?.kind === "query" && m.home.action && m.clientKey)
    .map((m) => [`${m.clientKey}:r`, { action: m.home.action, format: m.home.format }])), [conv.items]);
  const context = useMemo(() => ({ onDocumentJob }), [onDocumentJob]);

  // New turns (and the first page) bring the end into view; loading older pages keeps the reading position.
  const lastId = conv.items[count - 1]?.id;
  useLayoutEffect(() => {
    if (!count) return;
    endRef.current?.scrollIntoView({ block: "end", behavior: firstLoad.current ? "auto" : "smooth" });
    firstLoad.current = false;
  }, [lastId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (ask) endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" }); }, [ask]);

  return (
    <HomeConversationContext.Provider value={context}>
      <section className={cn("mx-auto flex w-full max-w-5xl flex-col px-3 pt-4 md:px-6 md:pt-6", isMobile ? "pb-44" : "min-h-[calc(var(--shell-viewport-height,100dvh)-5rem)] pb-4")} aria-label="Conversación">
        <header className="mb-4 flex items-center gap-2">
          <Button type="button" variant="ghost" size="sm" className="shrink-0 gap-1.5" aria-label="Volver a Inicio" onClick={onHome}><ArrowLeft size={15} aria-hidden /> <span className="max-sm:sr-only">Inicio</span></Button>
          <Button type="button" variant="ghost" size="sm" className="shrink-0 gap-1.5" onClick={onHistory}><History size={15} aria-hidden /> <span className="max-sm:sr-only">Historial</span></Button>
          <h1 className="min-w-0 flex-1 truncate text-center text-sm font-medium text-[hsl(var(--muted-foreground))]">{conv.conversation?.title ?? "Nueva conversación"}</h1>
          <Button type="button" variant="ghost" size="sm" className="shrink-0 gap-1.5" onClick={onNew}><MessageSquarePlus size={15} aria-hidden /> <span className="max-sm:sr-only">Nueva</span></Button>
        </header>

        <div className="min-h-0 flex-1 space-y-5" aria-live="polite">
          {conv.hasOlder && (
            <div className="flex justify-center">
              <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={conv.loadingOlder} onClick={() => conv.loadOlder()}>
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
              {m.role === "user" ? (
                <>
                  <UserMessage message={m} pending={pendingByKey.get(m.clientKey)} onRetry={() => conv.retry(m.clientKey)} onCancel={() => conv.cancel(m.clientKey)} />
                  {m.home?.kind === "attachments" && !m.pending && <AttachmentsBlock message={m} />}
                </>
              ) : (
                <AssistantMessage message={m} sources={sources} onSend={conv.send} onContinueFrom={onContinueFrom} onMirai={onMirai} intent={intents.get(m.clientKey)} />
              )}
            </Fragment>
          ))}
          {ask && (ask.kind === "context"
            ? <ContextAsk ask={ask} onPick={onAskPick} onCancel={onAskCancel} />
            : <DimensionAsk ask={ask} source={askSource} onPick={onAskPick} onCancel={onAskCancel} />)}
          <div ref={endRef} aria-hidden className="h-px" />
        </div>

        {continueFrom && (
          <div className={cn("mx-auto mt-4 flex w-full max-w-2xl items-center gap-2 rounded-full bg-(--brand-primary)/10 px-3 py-1.5 text-xs", isMobile && "mb-2")}>
            <CornerDownRight size={13} aria-hidden /> <span className="min-w-0 flex-1 truncate">Continuando desde: {continueFrom.title}</span>
            <button type="button" aria-label="Seguir desde la última consulta" onClick={onClearContinue} className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full hover:bg-[hsl(var(--foreground)/0.08)]"><X size={12} aria-hidden /></button>
          </div>
        )}
        {!isMobile && (
          <div className="sticky bottom-4 z-20 mx-auto mt-4 w-full max-w-2xl">
            <HomeComposer variant="hero" opensUp {...composer} />
          </div>
        )}
      </section>
    </HomeConversationContext.Provider>
  );
}
