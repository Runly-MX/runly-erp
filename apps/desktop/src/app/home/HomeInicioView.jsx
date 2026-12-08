// Inicio of Home 2.0 (Runly Fluid Design): a personal, centered greeting, the
// composer, real shortcuts as soft icon tiles, recents and favorites.
// The entrance plays once per page load (first Inicio mount); later visits,
// counters, server data and typing never replay it.
import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { Clock3, History, LayoutGrid, Plus, SlidersHorizontal, Star } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, ModuleNavIcon, cn } from "@runly/ui";
import { useAuth } from "../../auth/AuthProvider";
import { useAppViewPrefs } from "../../hooks/useAppViewPrefs";
import { readRecentModuleKeys, removeRecentModule } from "../../lib/recentModules";
import { buildHomeShortcuts, getGreeting } from "../../lib/homeViews";
import { QUICK_ACTIONS } from "../../lib/quickActionRegistry";
import { glassTileStyle } from "../../lib/paletteAccent";
import { useChatUnreadCount } from "../../modules/runly.chat/hooks/useChatConversations";
import { fadeRise, staggerChildren } from "../../lib/motion";
import { useGlide } from "../../lib/useGlide";
import { ModuleIcon } from "../../components/ModuleCard";
import { HomeComposer } from "./HomeComposer";
import { MiraiCompanion } from "./MiraiCompanion";
import { HomeRecentChip } from "./HomeAppTiles";
import { HomePulse } from "./HomePulse";

// The conversation (chat thread, attachments, viewer) loads only when a MirAI chat starts.
const HomeMiraiConversation = lazy(() => import("./HomeMiraiConversation").then((m) => ({ default: m.HomeMiraiConversation })));

const ROW_LIMIT = 6;

// CX18: placeholders with the final size of each piece, so Home does not jump when the data arrives.
// Static under reduced motion; only opacity pulses (cheap), no blur or shimmer.
const SK = "animate-pulse rounded-full bg-[hsl(var(--muted))] motion-reduce:animate-none";
const SHORTCUT_SLOTS = 4;
// Fills the shortcut slots that depend on the modules still loading (the ones that do not are already real).
function ShortcutPlaceholders({ isMobile, count }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => i).map((i) =>
        isMobile ? (
          <div key={i} aria-hidden className="flex flex-col items-center gap-2 py-1.5">
            <div className={cn(SK, "h-14 w-14 !rounded-[1.15rem] max-[339px]:h-12 max-[339px]:w-12")} />
            <div className={cn(SK, "h-3 w-12")} />
          </div>
        ) : (
          <div key={i} aria-hidden className={cn(SK, "h-11 w-32")} />
        ),
      )}
    </>
  );
}
function RowSkeleton({ title, icon: Icon, carousel }) {
  return (
    <div className="w-full" aria-hidden>
      <p className="mb-2 flex items-center justify-center gap-1.5 text-xs font-medium text-[hsl(var(--muted-foreground))]">
        <Icon size={13} /> {title}
      </p>
      <div className={cn("flex gap-2 py-1", carousel ? "-mx-5 overflow-hidden px-5" : "-mx-1 flex-wrap justify-center px-1")}>
        {[0, 1, 2].map((i) => <div key={i} className={cn(SK, "h-10 w-32 shrink-0")} />)}
      </div>
    </div>
  );
}
// Content that replaces a placeholder fades in (opacity only); content present from the first paint just shows.
function useFadeIfWasLoading(loading) {
  const was = useRef(loading);
  if (loading) was.current = true;
  return was.current && !loading ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.18 } } : {};
}
let entranceDone = false;

// Shared press feel of Home tiles: settle on press, ring on keyboard focus. No hover lift on touch.
const TILE =
  "cursor-pointer outline-none transition-[transform,background-color,box-shadow] duration-150 ease-out active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50 motion-reduce:transform-none";

// Rows of pill chips (the same chip the classic Home uses) with a remove "x" that stays visible on touch.
function AppRow({ title, icon: Icon, modules, launcher, onRemove, removeLabel, action, oneLine = false, carousel = false, fade }) {
  if (modules.length === 0 && !action) return null;
  return (
    <motion.div variants={fadeRise} {...fade} className="w-full">
      <p className="mb-2 flex items-center justify-center gap-1.5 text-xs font-medium text-[hsl(var(--muted-foreground))]">
        <Icon size={13} aria-hidden /> {title}
      </p>
      {/* carousel (phones): one swipeable row with snap and faded edges, the page never scrolls sideways.
          oneLine (desktop Continuar): one chip tall, the rest is clipped; the padding keeps borders and shadows whole. */}
      <div
        role="group"
        aria-label={title}
        className={cn(
          carousel
            ? "fluid-row-fade -mx-5 flex snap-x snap-mandatory gap-2 overflow-x-auto px-5 py-1.5 scroll-px-5 [&>*]:shrink-0 [&>*]:snap-start"
            : "-mx-1 flex flex-wrap justify-center gap-2 px-1 py-1",
          !carousel && oneLine && "max-h-12 overflow-hidden",
        )}
      >
        {modules.map((m) => (
          <HomeRecentChip key={m.key} module={m} onClick={() => launcher.launch(m)} onRemove={onRemove} removeLabel={removeLabel} isOfflineBlocked={launcher.isOfflineBlocked(m)} />
        ))}
        {action}
      </div>
    </motion.div>
  );
}

// "+ Agregar": favorites are managed here without leaving the Inicio.
function AddFavorite({ candidates, onAdd }) {
  if (candidates.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label="Agregar a favoritos" className="flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border border-dashed border-[hsl(var(--border))] px-3.5 text-sm font-medium text-[hsl(var(--muted-foreground))] outline-none transition-colors hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))] focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50">
          <Plus size={14} aria-hidden /> Agregar
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="max-h-72 min-w-56 overflow-y-auto">
        {candidates.map((m) => (
          <DropdownMenuItem key={m.key} onSelect={() => onAdd(m.key)} className="gap-2.5">
            <ModuleIcon module={m} size="sm" /> <span className="truncate">{m.name}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// The classic Home and the full catalog live in a small preferences menu, out of the main composition.
export function HomePrefsMenu({ appCount, onShowApps, onClassic }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Preferencias de Inicio"
          title="Preferencias de Inicio"
          className="fluid-glass flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-[hsl(var(--muted-foreground))] outline-none transition-transform duration-150 hover:text-[hsl(var(--foreground))] focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50 active:scale-[0.95]"
        >
          <SlidersHorizontal size={16} aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuItem onSelect={onShowApps}>
          <LayoutGrid size={15} aria-hidden /> Ver todas las aplicaciones ({appCount})
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onClassic}>
          <History size={15} aria-hidden /> Usar Inicio clásico
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// conversation (Home 3): the open conversation view, built by WorkspaceHome; it takes the Inicio like a MirAI chat does.
export function HomeInicioView({ loading = false, modules, launcher, isMobile, searchMode, onSearchMode, onShowApps, onClassic, onMiraiSend, mirai, onMiraiClose, onMiraiSent, conversation, onHistory, onQuery, miraiAvailable, onAttach, onRecord, onSearch }) {
  const navigate = useNavigate();
  const { userProfile } = useAuth();
  const { favorites, toggleFavorite, isLoading: prefsLoading } = useAppViewPrefs();
  const [playEntrance] = useState(() => !entranceDone);
  useEffect(() => {
    entranceDone = true;
  }, []);
  const firstName = userProfile?.firstName ?? userProfile?.displayName ?? "";
  const byKey = useMemo(() => new Map(modules.map((m) => [m.key, m])), [modules]);
  const [recentVersion, setRecentVersion] = useState(0);
  const recent = useMemo(() => readRecentModuleKeys().map((k) => byKey.get(k)).filter(Boolean).slice(0, ROW_LIMIT), [byKey, recentVersion]);
  // Every favorite is listed (so each one can be removed from here), not only those absent from Continuar.
  const favoriteModules = useMemo(() => favorites.map((k) => byKey.get(k)).filter(Boolean), [favorites, byKey]);
  const unreadChat = useChatUnreadCount();
  const composerRef = useRef(null);
  useGlide(composerRef, searchMode);
  // Pulse arrives late and the set is centered, so its height would lift the greeting and composer. A lead spacer, only as
  // big as the free room really is (never more than Pulse), keeps them where they were; it is 0 when Pulse is absent or the
  // screen is already full (then Pulse just pushes what is below it).
  const sectionRef = useRef(null);
  const [pulseH, setPulseH] = useState(0);
  const [lead, setLead] = useState(0);
  useLayoutEffect(() => {
    const sec = sectionRef.current;
    const main = sec?.closest("main");
    const root = sec?.closest(".fluid-home");
    if (!pulseH || !main || !root) { setLead(0); return; }
    const kids = [...sec.children].filter((k) => k.dataset.lead === undefined && getComputedStyle(k).position !== "absolute" && getComputedStyle(k).display !== "none");
    if (kids.length === 0) return;
    const span = kids[kids.length - 1].getBoundingClientRect().bottom - kids[0].getBoundingClientRect().top;
    const cs = getComputedStyle(sec);
    const overflow = Math.max(0, root.offsetHeight - main.clientHeight);
    const free = sec.offsetHeight - overflow - span - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    setLead(Math.min(pulseH, Math.max(0, Math.round(free))));
  }, [pulseH, loading, prefsLoading, isMobile]);
  const fade = useFadeIfWasLoading(loading || prefsLoading);
  // Continuar is only reserved when this device remembers recents; Favoritos is always offered once modules exist.
  const hasStoredRecents = useMemo(() => readRecentModuleKeys().length > 0, []);
  const shortcuts = useMemo(() => buildHomeShortcuts(modules.map((m) => m.key), QUICK_ACTIONS), [modules]);

  // A MirAI conversation takes the Inicio: the greeting and shortcuts cede their place.
  if (mirai) {
    return (
      <div className="px-3 pb-3 pt-3 md:px-6 md:pt-4">
        <Suspense fallback={<div className="fluid-glass mx-auto h-40 w-full max-w-3xl rounded-[1.75rem]" aria-busy="true" />}>
          <HomeMiraiConversation conversation={mirai} onClose={onMiraiClose} onSent={onMiraiSent} />
        </Suspense>
      </div>
    );
  }

  // A Home conversation (queries, records, files) takes the Inicio, laid out like a chat with the composer at the bottom.
  // CX13: one transformation, not two pages: the composer stays one persistent box, the greeting and
  // shortcuts fade out while the conversation takes their place. Only opacity and transform move.
  return (
    <AnimatePresence initial={false} mode="popLayout">
      {conversation ? (
        <motion.div key="conversation" exit={{ opacity: 0, transition: { duration: 0.14 } }} className="flex min-h-0 w-full flex-1 flex-col">
          {conversation}
        </motion.div>
      ) : (
    <motion.section
      ref={sectionRef}
      key="inicio"
      exit={{ opacity: 0, transition: { duration: 0.14 } }}
      initial={playEntrance ? "hidden" : false}
      animate="show"
      variants={staggerChildren(0.02)}
      className={cn(
        "relative mx-auto flex w-full max-w-3xl flex-1 flex-col items-center px-5 text-center transition-[padding] duration-200 ease-out md:px-6",
        // Idle (CX16): the set is centered in the room the screen gives it (a little above the middle), so it neither
        // sinks toward the footer on tall screens nor needs a scroll when it fits; when it does not fit it just scrolls.
        searchMode ? "pb-10 pt-6 md:pt-8" : "justify-center pb-[clamp(1rem,4dvh,3rem)] pt-3 md:pt-4",
        // Searching on desktop: the box sinks to the bottom of the room the screen gives it (flex-1) and results open
        // above it, like a chat. Sized by the layout, not by a viewport guess, so it never adds a scroll of its own.
      )}
    >
      {lead > 0 && <div data-lead aria-hidden className="w-full shrink-0" style={{ height: lead }} />}
      {/* Desktop shows this menu next to the view switcher (WorkspaceHome). */}
      {isMobile && (
        <>
          <div className={cn("absolute left-4 top-3", searchMode && "hidden")}>
            <button type="button" aria-label="Historial de conversaciones" title="Historial" onClick={onHistory} className="fluid-glass flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-[hsl(var(--muted-foreground))] outline-none transition-transform duration-150 hover:text-[hsl(var(--foreground))] focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50 active:scale-[0.95]">
              <History size={16} aria-hidden />
            </button>
          </div>
          <div className={cn("absolute right-4 top-3", searchMode && "hidden")}>
            <HomePrefsMenu appCount={modules.length} onShowApps={onShowApps} onClassic={onClassic} />
          </div>
        </>
      )}
      {/* While searching, the greeting steps aside (kept for screen readers) and the results get the room. */}
      {miraiAvailable && (
        // Stays on screen while typing (smaller and listening); the greeting steps aside, MirAI does not.
        <motion.div variants={fadeRise} className={searchMode ? "mb-3" : "mb-4"}>
          <MiraiCompanion size={searchMode ? 44 : isMobile ? 64 : 76} firstName={firstName} birthDate={userProfile?.birthDate} state={searchMode ? "listening" : "idle"} lastModule={recent[0]} moduleKeys={modules.map((m) => m.key)} />
        </motion.div>
      )}
      <div className={searchMode ? "sr-only" : "contents"}>
        <motion.p variants={fadeRise} className="text-[15px] font-medium text-[hsl(var(--muted-foreground))] md:text-base">
          {getGreeting()}
          {firstName ? `, ${firstName}` : ""}
        </motion.p>
        <motion.h1
          variants={fadeRise}
          className="mt-2 text-balance text-[clamp(1.75rem,5.4vw+0.5rem,3.25rem)] font-semibold leading-[1.1] tracking-[-0.03em] text-[hsl(var(--foreground))]"
        >
          ¿Qué quieres hacer hoy?
        </motion.h1>
      </div>

      {!isMobile && (
        // useGlide: when searching starts (and when it ends) the composer glides between its places instead of jumping.
        <motion.div ref={composerRef} variants={fadeRise} className={cn("w-full max-w-2xl text-left", searchMode ? "sticky bottom-4 z-20 mt-auto" : "mt-10")}>
          <HomeComposer variant="hero" opensUp={searchMode} onActiveChange={onSearchMode} onMiraiSend={onMiraiSend} onQuery={onQuery} onAttach={onAttach} onRecord={onRecord} onSearch={onSearch} />
        </motion.div>
      )}

      {!searchMode && (shortcuts.length > 0 || loading) && (
        <motion.div
          variants={fadeRise}
          {...(loading ? {} : fade)}
          className={cn("w-full", isMobile ? "mt-10 grid grid-cols-4 gap-1 max-[339px]:gap-0" : "mt-6 flex flex-wrap justify-center gap-2")}
        >
          {shortcuts.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => (s.run ? s.run({ navigate }) : navigate(s.target))}
              className={cn(
                TILE,
                "group/tile text-[hsl(var(--foreground))]",
                isMobile
                  ? "flex min-w-0 flex-col items-center gap-2 rounded-2xl px-0.5 py-1.5 text-[11.5px] font-medium leading-tight"
                  : "fluid-glass flex h-11 items-center gap-2.5 rounded-full pl-1.5 pr-4 text-sm font-medium hover:bg-[var(--fluid-glass-bg-strong)]",
              )}
            >
              <span
                className={cn(
                  "relative flex shrink-0 items-center justify-center transition-transform duration-150 group-hover/tile:scale-105 motion-reduce:transform-none",
                  isMobile ? "h-14 w-14 rounded-[1.15rem] shadow-[0_8px_20px_-12px_rgb(0_0_0/0.35)] max-[339px]:h-12 max-[339px]:w-12" : "h-8 w-8 rounded-full",
                )}
                style={glassTileStyle(s.color ?? "var(--brand-primary)")}
              >
                <ModuleNavIcon name={s.icon} size={isMobile ? 22 : 16} />
                {s.id === "messages" && unreadChat > 0 && (
                  <span aria-label={`${unreadChat} sin leer`} className="absolute -right-1 -top-1 flex min-w-[1.1rem] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-semibold leading-[1.1rem] text-white">{unreadChat > 99 ? "99+" : unreadChat}</span>
                )}
              </span>
              <span className={isMobile ? "line-clamp-2 w-full" : "truncate"}>{s.label}</span>
            </button>
          ))}
          {loading && <ShortcutPlaceholders isMobile={isMobile} count={SHORTCUT_SLOTS - shortcuts.length} />}
        </motion.div>
      )}

      {!searchMode && <HomePulse modules={modules} onHeight={setPulseH} />}

      {/* No empty block (and no margin) when there is nothing to list. */}
      <div className={cn("mt-10 flex w-full flex-col gap-6 empty:hidden md:mt-14", searchMode && "hidden")}>
        {loading && hasStoredRecents && <RowSkeleton title="Continuar" icon={Clock3} carousel={isMobile} />}
        {(loading || prefsLoading) && <RowSkeleton title="Favoritos" icon={Star} carousel={isMobile} />}
        {!loading && <AppRow title="Continuar" icon={Clock3} modules={recent} launcher={launcher} removeLabel="de la lista" oneLine={!isMobile} carousel={isMobile} onRemove={(key) => { removeRecentModule(key); setRecentVersion((v) => v + 1); }} fade={fade} />}
        {!loading && !prefsLoading && <AppRow fade={fade}
          title="Favoritos"
          icon={Star}
          modules={favoriteModules}
          launcher={launcher}
          removeLabel="de favoritos"
          onRemove={toggleFavorite}
          carousel={isMobile}
          action={<AddFavorite candidates={modules.filter((m) => !favorites.includes(m.key))} onAdd={toggleFavorite} />}
        />}
      </div>
    </motion.section>
      )}
    </AnimatePresence>
  );
}
