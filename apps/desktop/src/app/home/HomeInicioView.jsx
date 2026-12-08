// Inicio of Home 2.0 (Runly Fluid Design): a personal, centered greeting, the
// composer, real shortcuts as soft icon tiles, recents and favorites.
// The entrance plays once per page load (first Inicio mount); later visits,
// counters, server data and typing never replay it.
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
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
let entranceDone = false;

// Shared press feel of Home tiles: settle on press, ring on keyboard focus. No hover lift on touch.
const TILE =
  "cursor-pointer outline-none transition-[transform,background-color,box-shadow] duration-150 ease-out active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50 motion-reduce:transform-none";

// Rows of pill chips (the same chip the classic Home uses) with a remove "x" that stays visible on touch.
function AppRow({ title, icon: Icon, modules, launcher, onRemove, removeLabel, action, oneLine = false, carousel = false }) {
  if (modules.length === 0 && !action) return null;
  return (
    <motion.div variants={fadeRise} className="w-full">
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
export function HomeInicioView({ modules, launcher, isMobile, searchMode, onSearchMode, onShowApps, onClassic, onMiraiSend, mirai, onMiraiClose, onMiraiSent, conversation, onHistory, onQuery, miraiAvailable, onAttach, onRecord, onSearch }) {
  const navigate = useNavigate();
  const { userProfile } = useAuth();
  const { favorites, toggleFavorite } = useAppViewPrefs();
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

      {!searchMode && shortcuts.length > 0 && (
        <motion.div
          variants={fadeRise}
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
        </motion.div>
      )}

      {!searchMode && <HomePulse modules={modules} />}

      {/* No empty block (and no margin) when there is nothing to list. */}
      <div className={cn("mt-10 flex w-full flex-col gap-6 empty:hidden md:mt-14", searchMode && "hidden")}>
        <AppRow title="Continuar" icon={Clock3} modules={recent} launcher={launcher} removeLabel="de la lista" oneLine={!isMobile} carousel={isMobile} onRemove={(key) => { removeRecentModule(key); setRecentVersion((v) => v + 1); }} />
        <AppRow
          title="Favoritos"
          icon={Star}
          modules={favoriteModules}
          launcher={launcher}
          removeLabel="de favoritos"
          onRemove={toggleFavorite}
          carousel={isMobile}
          action={<AddFavorite candidates={modules.filter((m) => !favorites.includes(m.key))} onAdd={toggleFavorite} />}
        />
      </div>
    </motion.section>
      )}
    </AnimatePresence>
  );
}
