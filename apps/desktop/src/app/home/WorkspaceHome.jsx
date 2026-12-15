// Home 2.0 (Intelligent Workspace): one screen, three views (Inicio, Mi espacio,
// Aplicaciones). One view is mounted at a time: the outgoing one fades for 90 ms,
// then the next slides in (never both on screen), so widgets never load on Inicio. The view lives in
// ?view= (links, back/forward) and is remembered in "app.view".
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {homeConversationForCompany,scopeHomeConversation} from './conversation/company-scope.js';
import { Link, useSearchParams } from "react-router-dom";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { Briefcase, History, Search } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Input, Sheet, SheetContent, SheetDescription, SheetTitle, cn, useIsMobile } from "@runly/ui";
import { useAuth } from "../../auth/AuthProvider";
import { useRuntimeModules } from "../useRuntimeModules";
import { useActiveCompany } from "../../company/ActiveCompanyProvider";
import { useModuleLauncher } from "../../hooks/useModuleLauncher";
import { useAppViewPrefs } from "../../hooks/useAppViewPrefs";
import { useMiraiStatus } from "../../modules/runly.chat/hooks/useMirAI";
import { toast } from "sonner";
import { filterModulesByQuery } from "../../lib/recentModules";
import { isTypingTarget, resolveHomeView } from "../../lib/homeViews";
import { admitFiles, pastedFiles } from "../../lib/universal/query/attachments";
import { viewSlide } from "../../lib/motion";
import { continueQuery, describePlan, directQuery, sourceOfPlan } from "../../lib/universal/query/grammar";
import { runly } from "../../lib/runly";
import { ENTITY_TYPE_BY_VALUE } from "../../modules/runly.chat/lib/entityReferenceTypes";
import { useHomeConversation } from "./conversation/useHomeConversation";
import { attachedFileOf, continuationChoices } from "./conversation/turns";
import { rememberFiles } from "./conversation/tabFiles";
import { liveImagesOf } from "./conversation/miraiImages";
import { useShellLayoutStore } from "../../stores/shellLayout";
import { HomeComposer } from "./HomeComposer";
import { HomeWidgetsSection } from "./HomeWidgetsSection";
import { HomeAppCatalog } from "./HomeAppCatalog";
import { HOME_TABS, HomeViewTabs } from "./HomeViewTabs";
import { HomeInicioView, HomePrefsMenu } from "./HomeInicioView";
import "./home-fluid.css";

// Home 3: the conversation and its history load only when used; the Inicio stays as light as in Home 2.x.
// CX13: fetched while the Home is idle (and when the composer is first used), so the first question never waits for the
// chunk: it used to unmount the Inicio and show an empty skeleton until the download finished.
let loadedConversationView = null;
const SharedConversationDialog = lazy(() => import("./conversation/SharedConversationDialog"));
const HISTORY_PREF = "runly.home.history";
// Open by default on desktop (like a chat app); the person's choice is kept.
const readHistoryPref = () => { try { return localStorage.getItem(HISTORY_PREF) !== "0"; } catch { return true; } };
const loadConversationView = () => import("./conversation/HomeConversationView").then((m) => { loadedConversationView = m.default; return m; });
const loadHistory = () => import("./conversation/HomeHistory").then((m) => ({ default: m.HomeHistory }));
const HomeConversationView = lazy(loadConversationView);
const HomeHistory = lazy(loadHistory);
let preloaded = false;
export function preloadConversation() {
  if (preloaded) return;
  preloaded = true;
  loadConversationView().catch(() => { preloaded = false; });
  loadHistory().catch(() => {});
}

// Opens the history: a floating glass button, the same family as the preferences menu.
export function HistoryButton({ onClick, open = false, className }) {
  return (
    <button
      type="button"
      aria-label={open ? "Ocultar historial" : "Historial de conversaciones"}
      aria-expanded={open}
      title="Historial"
      onClick={onClick}
      className={`fluid-glass flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-[hsl(var(--muted-foreground))] outline-none transition-transform duration-150 hover:text-[hsl(var(--foreground))] focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50 active:scale-[0.95] ${className ?? ""}`}
    >
      <History size={16} aria-hidden />
    </button>
  );
}

// Glass tier, decided once: very low-end devices get the same shapes with an opaque
// tint (no backdrop blur). Browsers without these hints keep the full tier.
const FLUID_TIER =
  typeof navigator !== "undefined" && ((navigator.deviceMemory ?? 8) < 4 || (navigator.hardwareConcurrency ?? 8) < 4) ? "lite" : "full";

function ViewHeader({ title, subtitle, children }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-[-0.02em] text-[hsl(var(--foreground))] md:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">{subtitle}</p>}
      </div>
      {children}
    </header>
  );
}

function SpaceView({ modulesByKey }) {
  return (
    <section className="mx-auto w-full max-w-7xl space-y-6 px-4 pb-10 pt-6 md:px-8 md:pt-8">
      <ViewHeader title="Mi espacio" subtitle="Tus resúmenes y pendientes, en el orden que elijas." />
      <HomeWidgetsSection
        modulesByKey={modulesByKey}
        where="Mi espacio"
        reserveSpace
        toolbarStart={
          <Button asChild variant="outline" size="sm" className="gap-1.5">
            <Link to="/app/work"><Briefcase size={14} aria-hidden /> Mi trabajo</Link>
          </Button>
        }
      />
    </section>
  );
}

function AppsView({ modules, loading, launcher }) {
  const [query, setQuery] = useState("");
  const results = useMemo(() => (query.trim() ? filterModulesByQuery(modules, query) : null), [modules, query]);
  return (
    <section className="mx-auto w-full max-w-7xl space-y-7 px-4 pb-10 pt-6 md:px-8 md:pt-8">
      <ViewHeader title="Aplicaciones" subtitle={loading ? null : `${modules.length} disponibles para ti`}>
        <div className="relative w-full sm:w-72">
          <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
              else if (e.key === "Enter" && results?.length) {
                e.preventDefault();
                launcher.launch(results[0]);
              }
            }}
            placeholder="Filtrar aplicaciones..."
            aria-label="Filtrar aplicaciones"
            autoComplete="off"
            className="h-10 pl-9"
          />
        </div>
      </ViewHeader>
      <HomeAppCatalog modules={modules} loading={loading} results={results} query={query} onClearQuery={() => setQuery("")} launcher={launcher} />
    </section>
  );
}

// Phones: the dock is screen-owned bottom chrome. It tells the shell how tall it
// is (floating launchers stay above it), that it carries MirAI (no edge tab), and
// when its results take the screen (launchers step aside).
// No bar: a transparent sticky layer where the content keeps scrolling underneath
// and melts into a soft edge (.fluid-edge), with two floating capsules on top
// (composer, view switcher). Only the capsules take touches. Being sticky and last
// in the flow, it also leaves the end-of-scroll room the content needs.
function MobileDock({ view, onChangeView, onSearchMode, onMiraiSend, conversing, onQuery, queryPlan, onAttach, attachments, onRemoveAttachment, onRecord, onSearch, lastSearch }) {
  const ref = useRef(null);
  const { setBottomReserve, setFloatingSuspended, setMiraiInScreen } = useShellLayoutStore.getState();
  const { data: mirai } = useMiraiStatus();
  const miraiInDock = view === "inicio" && Boolean(mirai?.available) && mirai?.forbidden !== true;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => setBottomReserve(Math.round(el.offsetHeight));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
      setBottomReserve(0);
    };
  }, [setBottomReserve]);

  useEffect(() => {
    setMiraiInScreen(miraiInDock);
    return () => setMiraiInScreen(false);
  }, [miraiInDock, setMiraiInScreen]);
  useEffect(() => () => setFloatingSuspended(false), [setFloatingSuspended]);
  // The Inicio already offers Chat (Mis mensajes, with its unread count) and MirAI (the dock), so the floating chat
  // bubble steps aside there; a conversation's own composer at the bottom asks the same.
  useEffect(() => {
    if (!conversing && view !== "inicio") return undefined;
    setFloatingSuspended(true);
    return () => setFloatingSuspended(false);
  }, [conversing, view, setFloatingSuspended]);

  return (
    <div ref={ref} className="safe-bottom pointer-events-none sticky bottom-0 z-30 flex flex-col items-center gap-2.5 px-3 pt-2">
      <div aria-hidden className="fluid-edge" />
      {/* During a MirAI conversation the thread has its own composer; the dock keeps only the views. */}
      {view === "inicio" && !conversing && (
        <HomeComposer variant="dock" onActiveChange={onSearchMode} onOpenChange={setFloatingSuspended} onMiraiSend={onMiraiSend} onQuery={onQuery} onAttach={onAttach} attachments={attachments} onRemoveAttachment={onRemoveAttachment} onRecord={onRecord} queryPlan={queryPlan} onSearch={onSearch} lastSearch={lastSearch} className="pointer-events-auto relative w-full max-w-[34rem]" />
      )}
      <HomeViewTabs view={view} onChange={onChangeView} bar className="pointer-events-auto mb-1.5" />
    </div>
  );
}

export function WorkspaceHome() {
  const [params, setParams] = useSearchParams();
  const { homeView, setHomeView, setHomeLayout } = useAppViewPrefs();
  const view = resolveHomeView(params.get("view"), homeView);
  const isMobile = useIsMobile();
  const { availableModules, isLoading } = useRuntimeModules();
  const launcher = useModuleLauncher(availableModules);
  const modulesByKey = useMemo(() => new Map(availableModules.map((m) => [m.key, m])), [availableModules]);
  const [searchMode, setSearchModeState] = useState(false);
  const setSearchMode = useCallback((on) => { if (on) preloadConversation(); setSearchModeState(on); }, []);
  useEffect(() => {
    const id = window.requestIdleCallback ? window.requestIdleCallback(preloadConversation, { timeout: 4000 }) : window.setTimeout(preloadConversation, 1500);
    return () => (window.cancelIdleCallback ? window.cancelIdleCallback(id) : window.clearTimeout(id));
  }, []);
  const [direction, setDirection] = useState(1);
  // Home 3 Block C: MirAI answers inside the same Home conversation (a MirAI turn), never in a separate thread.
  // A conversation belongs to one company: switching company closes it so nothing of the previous one stays on screen.
  const { activeCompanyId } = useActiveCompany();
  const mirai = null;
  // Home 3 conversation: its id lives in ?c= (links, reload, back/forward). Every query, record, file and recognition
  // is a turn of it; a new one is created by its first turn (no empty conversations).
  const convId = homeConversationForCompany(params,activeCompanyId);
  const openConversation = useCallback((id, { replace = false } = {}) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    if (id) {next.set("c", id);next.set('homeCompany',activeCompanyId);} else {next.delete("c");next.delete('homeCompany');}
    next.delete("view");
    return next;
  }, { replace }), [setParams,activeCompanyId]);
  const conversation = useHomeConversation(convId, { onCreated: openConversation });
  // Once the chunk is in memory the view renders without a Suspense gap; it is picked only while no conversation is
  // mounted (changing the component type mid-conversation would remount it).
  const conversationViewRef = useRef(HomeConversationView);
  const wasConversing = useRef(false);
  if (!wasConversing.current && loadedConversationView) conversationViewRef.current = loadedConversationView;
  const ConversationView = conversationViewRef.current;
  // Ephemeral, never stored: a chart asked for without a dimension ({ q, text }), the result an ambiguous continuation
  // applies to ({ kind: 'context', text, options }), and "Continuar desde aquí" ({ plan, title }).
  // Both are stamped with their company, like the MirAI conversation.
  const [ownedAsk, setAsk] = useState(null);
  const ask = ownedAsk?.companyId === activeCompanyId ? ownedAsk : null;
  const [ownedContinue, setContinueFrom] = useState(null);
  const continueFrom = ownedContinue?.companyId === activeCompanyId ? ownedContinue : null;
  // CX3: the message (or part of it) the next turn replies to, in this company and conversation only. A reply to a
  // Runly result also continues from its plan, so "solo Dell" refines it without a model.
  const [ownedReply, setReplyTo] = useState(null);
  const replyTo = ownedReply?.companyId === activeCompanyId && ownedReply?.conversationId === convId ? ownedReply : null;
  const basePlan = continueFrom?.plan ?? conversation.activePlan;
  const conversing = Boolean(convId) || conversation.items.length > 0 || Boolean(ask);
  const fullHeight = conversing && view === "inicio";
  useEffect(() => { wasConversing.current = conversing; }, [conversing]);
  const [historySheet, setHistorySheet] = useState(false);
  const [historyPinned, setHistoryPinned] = useState(readHistoryPref);
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const { data: sources } = useQuery({
    queryKey: ["home-query-sources", activeCompanyId],
    queryFn: ({ signal }) => runly.home.sources(session?.access_token, signal),
    enabled: Boolean(session?.access_token && activeCompanyId && conversing),
    staleTime: 5 * 60_000,
    select: (d) => d?.sources ?? [],
  });
  const resetConversationState = () => {
    conversation.reset();
    setAsk(null);
    setContinueFrom(null);
    setReplyTo(null);
  };
  const miraiCompany = useRef(activeCompanyId);
  useEffect(() => {
    if (miraiCompany.current !== activeCompanyId || params.get('homeCompany')&&params.get('homeCompany')!==activeCompanyId) {
      miraiCompany.current = activeCompanyId;
      resetConversationState();
      // A conversation belongs to its company: the other company never opens it (the API would refuse it anyway).
    }
    const scoped=scopeHomeConversation(params,activeCompanyId);
    if(scoped.toString()!==params.toString())setParams(scoped,{replace:true});
  }, [activeCompanyId,params]); // eslint-disable-line react-hooks/exhaustive-deps
  const { data: miraiStatus } = useMiraiStatus();
  const miraiAvailable = Boolean(miraiStatus?.available) && miraiStatus?.forbidden !== true;
  const stamp = (value) => ({ ...value, companyId: activeCompanyId });
  // The turn carries the reference by id; the quote on screen (replyView) stays in the browser.
  function withReply(turn) {
    if (!replyTo) return turn;
    setReplyTo(null);
    return { ...turn, replyTo: { messageId: replyTo.messageId, ...(replyTo.part ? { part: replyTo.part } : {}) }, replyView: replyTo };
  }
  function replyToMessage(view) {
    setReplyTo(stamp({ ...view, conversationId: convId }));
    if (view.plan) setContinueFrom(stamp({ plan: view.plan, title: view.title ?? "el resultado citado" }));
  }
  // "Regenerar": the MirAI question before that answer, asked again as a new turn (explicit, within the budget).
  function regenerate(messageId) {
    const i = conversation.items.findIndex((m) => m.id === messageId);
    const question = conversation.items.slice(0, i).findLast((m) => m.role === "user" && m.home?.kind === "mirai");
    if (!question) return;
    const ref = question.home?.ref && !question.home.ref.unavailable ? question.home.ref : null;
    enterConversation();
    conversation.send({ text: question.body, user: { kind: "mirai" }, ...(ref ? { replyTo: { messageId: ref.messageId, ...(ref.part ? { part: ref.part } : {}) }, replyView: ref } : {}) });
  }
  function enterConversation() {
    setSearchMode(false);
    if (view !== "inicio") changeView("inicio");
  }
  // Every query is a new turn; a continuation ("solo Cisco") was already applied by the composer to the plan on screen
  // (the server memory, or the answer chosen with "Continuar desde aquí"). No model is involved.
  function sendQuery(q, text, plan = q.plan) {
    const resultSetId=q.continuation?(continueFrom?.resultSetId??conversation.memory?.active?.resultSetId):null;
    setAsk(null);
    setContinueFrom(null);
    conversation.send(withReply({ text, user: { kind: "query", plan, ...(resultSetId?{resultSetId}:{}), continuation: Boolean(q.continuation), action: q.action ?? null, format: q.action ? q.format ?? null : null } }));
  }
  function runQuery(q, text) {
    if (replyTo?.askMirai) { askMirai(text); return; }
    enterConversation();
    // A continuation after the conversation moved on (a MirAI answer, a document) may fit more than one earlier result:
    // the person picks it (deterministic, no model). "Continuar desde aquí" already chose it.
    if (q.continuation && !continueFrom && convId) {
      const options = continuationChoices(conversation.memory, conversation.items, (plan) => continueQuery(text, plan, sources ?? []));
      if (options) {
        setAsk(stamp({ kind: "context", text, options: options.map((o) => ({ ...o, title: o.title ?? describePlan(o.plan, sourceOfPlan(o.plan, sources)) })) }));
        return;
      }
    }
    if (q.needsDimension) setAsk(stamp({ q, text }));
    else sendQuery(q, text);
  }
  // An explicit MirAI turn in this conversation (a new one if there is none). From a result without text: analyze it.
  async function askMirai(text) {
    enterConversation();
    const words = typeof text === "string" ? text.replace(/^\s*@mirai[\s,:]*/i, "").trim() : "";
    // Block E2: photos attached in this conversation and still in this tab go with the turn (downscaled, never
    // stored); MirAI looks at them only if the question needs it.
    const images = await liveImagesOf(conversation.items);
    // "cuántas laptops tenemos" is answered exactly by the query engine: a number, no model, no tokens.
    const direct = !images.length && words && !replyTo ? directQuery(words, sources ?? queryClient.getQueryData(["home-query-sources", activeCompanyId])?.sources ?? []) : null;
    if (direct) { runQuery(direct, words); return; }
    conversation.send(withReply({ text: words || (replyTo ? "Explícame esto" : "Analiza el resultado activo"), user: { kind: "mirai", ...(images.length ? { images } : {}) } }));
  }
  // Ctrl+K "Continuar con MirAI": the typed search arrives as ?ask=. It is consumed once, then removed from the URL;
  // the turn goes through the normal MirAI path (server-side authorization, no ResultSet is created from a search).
  const consumedAsk = useRef(false);
  useEffect(() => {
    const incoming = params.get("ask");
    if (!incoming) { consumedAsk.current = false; return; }
    if (consumedAsk.current || !miraiAvailable) return;
    consumedAsk.current = true;
    setParams((prev) => { const next = new URLSearchParams(prev); next.delete("ask"); return next; }, { replace: true });
    askMirai(incoming.slice(0, 500));
  }, [params, miraiAvailable]); // eslint-disable-line react-hooks/exhaustive-deps
  // Block E: a deterministic search turn (records + the existing file index). Only the recipe is stored.
  function runSearch(recipe, text) {
    if (replyTo?.askMirai) { askMirai(text); return; }
    enterConversation();
    setAsk(null);
    conversation.send(withReply({ text: text || `Buscar «${recipe.q}»`, user: { kind: "search", q: recipe.q, scope: recipe.scope, fileKind: recipe.fileKind ?? null, ...(recipe.match ? { match: recipe.match } : {}) } }));
  }
  const lastSearch = useMemo(() => {
    const m = conversation.items.findLast((i) => i.role !== "user" && i.home?.kind === "search");
    return m ? { q: m.home.q, scope: m.home.scope ?? "all", fileKind: m.home.fileKind ?? null, match: m.home.match ?? null } : null;
  }, [conversation.items]);
  // A record chosen in the input opens as a card in the conversation. Only its type and id are stored, never its name.
  function openRecord(rec) {
    enterConversation();
    const label = (ENTITY_TYPE_BY_VALUE[rec.entityType]?.label ?? "registro").toLowerCase();
    conversation.send({ text: `Ver ficha de ${label}`, user: { kind: "text" }, reply: { kind: "record", entityType: rec.entityType, recordId: rec.recordId, body: `Ficha de ${label}` } });
  }
  // Attached files become a turn with their names and sizes; the files stay in this tab and are read only on "Procesar".
  function attachFiles(list) {
    const incoming = Array.from(list ?? []);
    if (!incoming.length) return;
    const { accepted, rejected } = admitFiles([], incoming);
    rejected.forEach((r) => toast.error(`«${r.name}»: ${r.reason}`));
    if (!accepted.length) return;
    enterConversation();
    const added = accepted.map((file) => ({ id: `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`, file }));
    rememberFiles(added);
    conversation.send({ text: "", user: { kind: "attachments", files: added.map(attachedFileOf) } });
  }
  // A temporary recognition started in the conversation is referenced by a turn, so a reload of this tab finds it again.
  const onDocumentJob = useCallback(({ refId, name, jobId }) => {
    const short = String(name ?? "documento").slice(0, 160);
    conversation.send({ text: `Reconocer el texto de «${short}»`, user: { kind: "text" }, reply: { kind: "document", attachmentRefId: refId, name: short, jobId, body: `Reconocimiento temporal de «${short}»` } });
  }, [conversation.send]); // eslint-disable-line react-hooks/exhaustive-deps
  function newConversation() {
    resetConversationState();
    setHistorySheet(false);
    openConversation(null);
  }
  function pickConversation(id) {
    resetConversationState();
    setHistorySheet(false);
    if (view !== "inicio") changeView("inicio");
    openConversation(id);
  }
  function toggleHistory() {
    if (isMobile) { setHistorySheet(true); return; }
    setHistoryPinned((v) => {
      try { localStorage.setItem(HISTORY_PREF, v ? "0" : "1"); } catch { /* private mode */ }
      return !v;
    });
  }
  const sharedToken = params.get("shared");
  const closeShared = () => setParams((prev) => { const next = new URLSearchParams(prev); next.delete("shared"); return next; }, { replace: true });
  const history = (
    <Suspense fallback={null}>
      <HomeHistory activeId={convId} onOpen={pickConversation} onNew={newConversation} onDeleted={(id) => { if (id === convId) newConversation(); }} />
    </Suspense>
  );
  const askSource = ask?.q ? sourceOfPlan(ask.q.plan, sources) : null;
  const composer = { onActiveChange: setSearchMode, onMiraiSend: askMirai, onQuery: runQuery, onAttach: attachFiles, onRecord: openRecord, queryPlan: basePlan, onSearch: runSearch, lastSearch };
  const conversationView = conversing ? (
    <Suspense fallback={<div className="fluid-glass mx-auto mt-6 h-64 w-full max-w-5xl rounded-[1.75rem]" aria-busy="true" />}>
      <ConversationView
        conv={conversation}
        sources={sources}
        isMobile={isMobile}
        composer={composer}
        continueFrom={continueFrom}
        onClearContinue={() => setContinueFrom(null)}
        replyTo={replyTo}
        onReply={replyToMessage}
        onClearReply={() => { if (replyTo?.plan) setContinueFrom(null); setReplyTo(null); }}
        onRegenerate={miraiAvailable ? regenerate : null}
        onContinueFrom={(plan, title, resultSetId) => setContinueFrom(stamp({ plan, title, resultSetId }))}
        ask={ask}
        askSource={askSource}
        onAskPick={(pick) => (ask.kind === "context" ? (pick.q.needsDimension ? setAsk(stamp({ q: pick.q, text: ask.text })) : sendQuery(pick.q, ask.text)) : sendQuery(ask.q, ask.text, { ...ask.q.plan, op: "group", groupBy: pick, present: ask.q.plan.present ?? "bar" }))}
        onAskCancel={() => setAsk(null)}
        onMirai={miraiAvailable ? askMirai : null}
        onNew={newConversation}
        onHome={() => { resetConversationState(); openConversation(null); }}
        onHistory={toggleHistory}
        onDocumentJob={onDocumentJob}
      />
    </Suspense>
  ) : null;
  // Dropping files anywhere on the Home attaches them; other drags (text, links) are left alone.
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const isFileDrag = (e) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  const dropProps = {
    onDragEnter: (e) => { if (!isFileDrag(e)) return; e.preventDefault(); dragDepth.current += 1; setDragging(true); },
    onDragOver: (e) => { if (isFileDrag(e)) e.preventDefault(); },
    onDragLeave: (e) => { if (!isFileDrag(e)) return; dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); },
    onDrop: (e) => { if (!isFileDrag(e)) return; e.preventDefault(); dragDepth.current = 0; setDragging(false); attachFiles(e.dataTransfer.files); },
  };
  // Ctrl+V / Cmd+V with no field focused attaches like a drop (the composer handles its own paste).
  // Only the paste event is read: no clipboard permission is ever requested.
  const attachRef = useRef(attachFiles);
  attachRef.current = attachFiles;
  useEffect(() => {
    function onPaste(e) {
      const el = document.activeElement;
      if (e.defaultPrevented || isTypingTarget(el) || el?.closest?.("[role=dialog],[role=alertdialog]")) return;
      const files = pastedFiles(e.clipboardData);
      if (!files) return;
      e.preventDefault();
      attachRef.current(files);
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);
  const rootRef = useRef(null);
  const scrollByView = useRef({});
  // The first view on screen does not slide in (only later switches do); Inicio plays its own entrance.
  const firstView = useRef(true);
  useEffect(() => {
    firstView.current = false;
  }, []);

  function changeView(next) {
    if (next === view) return;
    const order = HOME_TABS.map((t) => t.id);
    setDirection(order.indexOf(next) > order.indexOf(view) ? 1 : -1);
    const main = rootRef.current?.closest("main");
    if (main) scrollByView.current[view] = main.scrollTop;
    setSearchMode(false);
    // The open conversation stays in the URL while another view is shown, so coming back finds it.
    setParams({ ...(convId ? { c: convId,homeCompany:activeCompanyId } : {}), ...(next === "inicio" ? {} : { view: next }) }, { replace: true });
    setHomeView(next);
  }

  // Each view comes back where it was left (a long catalog keeps its place); a first visit starts at the top.
  useLayoutEffect(() => {
    const main = rootRef.current?.closest("main");
    if (main) main.scrollTop = scrollByView.current[view] ?? 0;
  }, [view]);

  return (
    <MotionConfig reducedMotion="user">
      {/* In a conversation the Home is a full-height column and only its message list scrolls (header and composer stay). */}
      <div ref={rootRef} className={cn("fluid-home relative flex flex-col", fullHeight ? "h-full" : "min-h-full")} data-home-view={view} data-fluid={FLUID_TIER} {...dropProps}>
        {dragging && (
          <div aria-hidden className="pointer-events-none fixed inset-3 z-50 flex items-center justify-center rounded-[2rem] border-2 border-dashed border-(--brand-primary)/60 bg-(--brand-primary)/8 backdrop-blur-sm">
            <p className="fluid-glass rounded-full px-5 py-3 text-sm font-medium">Suelta para adjuntar (Excel, CSV, PDF, Word, texto o imagen)</p>
          </div>
        )}
        {!isMobile && (
          // A floating control: it stays at the top while the content scrolls under its glass.
          <motion.div initial={false} animate={{ paddingLeft: historyPinned && !isMobile && view === "inicio" && !mirai ? "19.5rem" : "1rem" }} transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }} className="pointer-events-none sticky top-0 z-30 flex shrink-0 justify-center pr-4 pt-4">
            <HomeViewTabs view={view} onChange={changeView} className="pointer-events-auto" />
            {view === "inicio" && !mirai && !conversing && !(historyPinned && !isMobile) && (
              <div className="pointer-events-auto absolute left-6 top-4"><HistoryButton onClick={toggleHistory} /></div>
            )}
            {view === "inicio" && !mirai && (
              <div className="pointer-events-auto absolute right-6 top-4">
                <HomePrefsMenu appCount={availableModules.length} onShowApps={() => changeView("apps")} onClassic={() => setHomeLayout("classic")} />
              </div>
            )}
          </motion.div>
        )}
        <div className={cn("relative flex flex-1", fullHeight && "min-h-0")}>
          <AnimatePresence initial={false}>
            {!isMobile && historyPinned && view === "inicio" && !mirai && (
              <motion.aside
                key="history"
                initial={{ width: 0, opacity: 0 }}
                animate={{ width: "18.5rem", opacity: 1 }}
                exit={{ width: 0, opacity: 0 }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                className="z-20 shrink-0 self-stretch overflow-hidden [contain:size]"
              >
                <div className="fluid-glass sticky top-20 ml-4 mr-1 flex h-[calc(var(--shell-viewport-height,100dvh)-7rem)] max-h-full w-[17.5rem] flex-col gap-2 rounded-[1.5rem] p-3">
                  <div className="flex items-center justify-between px-1">
                    <p className="text-sm font-semibold">Historial</p>
                    <HistoryButton open onClick={toggleHistory} className="h-8 w-8" />
                  </div>
                  <div className="min-h-0 flex-1">{history}</div>
                </div>
              </motion.aside>
            )}
          </AnimatePresence>
          <div className={cn("relative min-w-0 flex-1", view === "inicio" && "flex flex-col", fullHeight && "min-h-0")}>
          {/* No initial={false} on AnimatePresence: it would also switch off the Inicio entrance inside. */}
          <AnimatePresence mode="wait" custom={direction}>
            <motion.div key={view} custom={direction} variants={viewSlide} initial={firstView.current ? false : "enter"} animate="center" exit="exit" className={cn("relative w-full", view === "inicio" && "flex flex-1 flex-col", fullHeight && "min-h-0")}>
              {view === "inicio" && (
                <HomeInicioView
                  loading={isLoading && availableModules.length === 0}
                  modules={availableModules}
                  launcher={launcher}
                  isMobile={isMobile}
                  searchMode={searchMode}
                  onSearchMode={setSearchMode}
                  onShowApps={() => changeView("apps")}
                  onClassic={() => setHomeLayout("classic")}
                  onMiraiSend={askMirai}
                  mirai={mirai}
                  onMiraiClose={() => {}}
                  onMiraiSent={() => {}}
                  conversation={mirai ? null : conversationView}
                  onHistory={toggleHistory}
                  onQuery={runQuery}
                  miraiAvailable={miraiAvailable}
                  onAttach={attachFiles}
                  onRecord={openRecord}
                  onSearch={runSearch}
                />
              )}
              {view === "space" && <SpaceView modulesByKey={modulesByKey} />}
              {view === "apps" && <AppsView modules={availableModules} loading={isLoading} launcher={launcher} />}
            </motion.div>
          </AnimatePresence>
          </div>
        </div>
        {sharedToken && (
          <Suspense fallback={null}>
            <SharedConversationDialog token={sharedToken} onClose={closeShared} onContinued={(c) => { closeShared(); pickConversation(c.id); }} />
          </Suspense>
        )}
        {isMobile && (
          <Sheet open={historySheet} onOpenChange={setHistorySheet}>
            <SheetContent side="left" className="safe-top safe-bottom flex w-[86vw] flex-col gap-3 p-4 sm:max-w-sm">
              <SheetTitle>Historial</SheetTitle>
              <SheetDescription className="sr-only">Tus conversaciones de Inicio</SheetDescription>
              <motion.div className="min-h-0 flex-1" initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.28, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}>{historySheet && history}</motion.div>
            </SheetContent>
          </Sheet>
        )}
        {isMobile && <MobileDock view={view} onChangeView={changeView} onSearchMode={setSearchMode} onMiraiSend={askMirai} conversing={Boolean(mirai)} onQuery={runQuery} onAttach={attachFiles} onRecord={openRecord} queryPlan={basePlan} onSearch={runSearch} lastSearch={lastSearch} />}
      </div>
    </MotionConfig>
  );
}
