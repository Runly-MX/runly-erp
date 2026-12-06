// Home 2.0 (Intelligent Workspace): one screen, three views (Inicio, Mi espacio,
// Aplicaciones). One view is mounted at a time: the outgoing one fades for 90 ms,
// then the next slides in (never both on screen), so widgets never load on Inicio. The view lives in
// ?view= (links, back/forward) and is remembered in "app.view".
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { Briefcase, Search } from "lucide-react";
import { Button, Input, useIsMobile } from "@runly/ui";
import { useRuntimeModules } from "../useRuntimeModules";
import { useActiveCompany } from "../../company/ActiveCompanyProvider";
import { useModuleLauncher } from "../../hooks/useModuleLauncher";
import { useAppViewPrefs } from "../../hooks/useAppViewPrefs";
import { useMiraiStatus } from "../../modules/runly.chat/hooks/useMirAI";
import { useMiraiThreads } from "../../modules/runly.chat/hooks/useMiraiThreads";
import { toast } from "sonner";
import { filterModulesByQuery } from "../../lib/recentModules";
import { isTypingTarget, resolveHomeView } from "../../lib/homeViews";
import { admitFiles, pastedFiles } from "../../lib/universal/query/attachments";
import { viewSlide } from "../../lib/motion";
import { useShellLayoutStore } from "../../stores/shellLayout";
import { HomeComposer } from "./HomeComposer";
import { HomeWidgetsSection } from "./HomeWidgetsSection";
import { HomeAppCatalog } from "./HomeAppCatalog";
import { HOME_TABS, HomeViewTabs } from "./HomeViewTabs";
import { HomeInicioView, HomePrefsMenu } from "./HomeInicioView";
import "./home-fluid.css";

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
function MobileDock({ view, onChangeView, onSearchMode, onMiraiSend, conversing, onQuery, queryPlan, onAttach, attachments, onRemoveAttachment, onRecord }) {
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
        <HomeComposer variant="dock" onActiveChange={onSearchMode} onOpenChange={setFloatingSuspended} onMiraiSend={onMiraiSend} onQuery={onQuery} onAttach={onAttach} attachments={attachments} onRemoveAttachment={onRemoveAttachment} onRecord={onRecord} queryPlan={queryPlan} className="pointer-events-auto relative w-full max-w-[34rem]" />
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
  const [searchMode, setSearchMode] = useState(false);
  const [direction, setDirection] = useState(1);
  // MirAI in the Home (H4): { id, text } of the conversation on screen. Sending creates
  // one of the person's MirAI threads (no model call); the text is sent by the thread itself.
  const [miraiOwned, setMirai] = useState(null);
  // A conversation belongs to one company: switching company closes it so nothing of the previous one stays on screen.
  const { activeCompanyId } = useActiveCompany();
  const mirai = miraiOwned?.companyId === activeCompanyId ? miraiOwned : null;
  // Home 2.1 workspace: { kind: 'query', plan, text, steps, action, format, needsDimension }. Structured
  // state only (no conversation); it belongs to one company like the MirAI conversation.
  const [ownedWork, setOwnedWork] = useState(null);
  // Work is stamped with its company and only shown while that company is active, so a switch hides it in the
  // same render (no frame with the previous company's results, files or plan); the effect below then drops it.
  const work = ownedWork && ownedWork.companyId === activeCompanyId ? ownedWork.value : null;
  const setWork = (next) => setOwnedWork((prev) => {
    const value = typeof next === "function" ? next(prev?.companyId === activeCompanyId ? prev.value : null) : next;
    return value ? { companyId: activeCompanyId, value } : null;
  });
  const miraiCompany = useRef(activeCompanyId);
  useEffect(() => {
    if (miraiCompany.current !== activeCompanyId) {
      miraiCompany.current = activeCompanyId;
      setMirai(null);
      setOwnedWork(null);
    }
  }, [activeCompanyId]);
  const { data: miraiStatus } = useMiraiStatus();
  const miraiAvailable = Boolean(miraiStatus?.available) && miraiStatus?.forbidden !== true;
  // A continuation ("solo Cisco") changes the plan on screen; any other query starts clean (no inherited filters).
  function runQuery(q, text) {
    setMirai(null);
    setSearchMode(false);
    setWork((prev) => (q.continuation && prev?.kind === "query"
      ? { ...prev, plan: q.plan, action: q.action, format: q.format, needsDimension: q.needsDimension, steps: [...(prev.steps ?? []), text].slice(-6) }
      : { kind: "query", plan: q.plan, action: q.action, format: q.format, needsDimension: q.needsDimension, text, steps: [text] }));
  }
  // A record chosen in the input opens as a card in place (Chat preview data), not as a page change.
  function openRecord(rec) {
    setMirai(null);
    setSearchMode(false);
    setWork({ kind: "record", ...rec });
  }
  // Attached files (Home 2.1 Q3) open the files workspace; limits are checked before anything is read.
  function attachFiles(list) {
    const incoming = Array.from(list ?? []);
    if (!incoming.length) return;
    const current = work?.kind === "files" ? work.files : [];
    const { accepted, rejected } = admitFiles(current.map((f) => f.file), incoming);
    rejected.forEach((r) => toast.error(`«${r.name}»: ${r.reason}`));
    if (!accepted.length) return;
    setMirai(null);
    setSearchMode(false);
    if (view !== "inicio") changeView("inicio");
    const added = accepted.map((file) => ({ id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, file }));
    setWork({ kind: "files", files: [...current, ...added] });
  }
  // Removing the last attached file leaves the files workspace.
  function removeAttachment(id) {
    if (work?.kind !== "files") return;
    const files = work.files.filter((f) => f.id !== id);
    setWork(files.length ? { ...work, files } : null);
  }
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
  const miraiThreads = useMiraiThreads({ enabled: false });
  async function startMirai(text) {
    try {
      const thread = await miraiThreads.create.mutateAsync();
      if (thread?.id) setMirai({ id: thread.id, text, companyId: activeCompanyId });
    } catch {
      toast.error("No se pudo abrir la conversación con MirAI.");
    }
  }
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
    setParams(next === "inicio" ? {} : { view: next }, { replace: true });
    setHomeView(next);
  }

  // Each view comes back where it was left (a long catalog keeps its place); a first visit starts at the top.
  useLayoutEffect(() => {
    const main = rootRef.current?.closest("main");
    if (main) main.scrollTop = scrollByView.current[view] ?? 0;
  }, [view]);

  return (
    <MotionConfig reducedMotion="user">
      <div ref={rootRef} className="fluid-home relative flex min-h-full flex-col" data-home-view={view} data-fluid={FLUID_TIER} {...dropProps}>
        {dragging && (
          <div aria-hidden className="pointer-events-none fixed inset-3 z-50 flex items-center justify-center rounded-[2rem] border-2 border-dashed border-(--brand-primary)/60 bg-(--brand-primary)/8 backdrop-blur-sm">
            <p className="fluid-glass rounded-full px-5 py-3 text-sm font-medium">Suelta para adjuntar (Excel, CSV, PDF, Word, texto o imagen)</p>
          </div>
        )}
        {!isMobile && (
          // A floating control: it stays at the top while the content scrolls under its glass.
          <div className="pointer-events-none sticky top-0 z-30 flex justify-center px-4 pt-4">
            <HomeViewTabs view={view} onChange={changeView} className="pointer-events-auto" />
            {view === "inicio" && !mirai && (
              <div className="pointer-events-auto absolute right-6 top-4">
                <HomePrefsMenu appCount={availableModules.length} onShowApps={() => changeView("apps")} onClassic={() => setHomeLayout("classic")} />
              </div>
            )}
          </div>
        )}
        <div className="relative flex-1">
          {/* No initial={false} on AnimatePresence: it would also switch off the Inicio entrance inside. */}
          <AnimatePresence mode="wait" custom={direction}>
            <motion.div key={view} custom={direction} variants={viewSlide} initial={firstView.current ? false : "enter"} animate="center" exit="exit" className="w-full">
              {view === "inicio" && (
                <HomeInicioView
                  modules={availableModules}
                  launcher={launcher}
                  isMobile={isMobile}
                  searchMode={searchMode}
                  onSearchMode={setSearchMode}
                  onShowApps={() => changeView("apps")}
                  onClassic={() => setHomeLayout("classic")}
                  onMiraiSend={startMirai}
                  mirai={mirai}
                  onMiraiClose={() => setMirai(null)}
                  onMiraiSent={() => setMirai((m) => (m ? { ...m, text: null } : m))}
                  work={mirai ? null : work}
                  onQuery={runQuery}
                  onWorkChange={setWork}
                  onWorkClose={() => setWork(null)}
                  miraiAvailable={miraiAvailable}
                  onAttach={attachFiles}
                  onRemoveAttachment={removeAttachment}
                  onRecord={openRecord}
                />
              )}
              {view === "space" && <SpaceView modulesByKey={modulesByKey} />}
              {view === "apps" && <AppsView modules={availableModules} loading={isLoading} launcher={launcher} />}
            </motion.div>
          </AnimatePresence>
        </div>
        {isMobile && <MobileDock view={view} onChangeView={changeView} onSearchMode={setSearchMode} onMiraiSend={startMirai} conversing={Boolean(mirai)} onQuery={runQuery} onAttach={attachFiles} attachments={work?.kind === "files" ? work.files : []} onRemoveAttachment={removeAttachment} onRecord={openRecord} queryPlan={work?.kind === "query" ? work.plan : null} />}
      </div>
    </MotionConfig>
  );
}
