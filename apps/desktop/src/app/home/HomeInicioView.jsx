// Inicio of Home 2.0 (Runly Fluid Design): a personal, centered greeting, the
// composer, real shortcuts as soft icon tiles, recents and favorites.
// The entrance plays once per page load (first Inicio mount); later visits,
// counters, server data and typing never replay it.
import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "motion/react";
import { Clock3, History, LayoutGrid, Plus, SlidersHorizontal, Star } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, ModuleNavIcon, cn } from "@runly/ui";
import { useAuth } from "../../auth/AuthProvider";
import { useAppViewPrefs } from "../../hooks/useAppViewPrefs";
import { readRecentModuleKeys, removeRecentModule } from "../../lib/recentModules";
import { buildHomeShortcuts, getGreeting } from "../../lib/homeViews";
import { QUICK_ACTIONS } from "../../lib/quickActionRegistry";
import { glassTileStyle } from "../../lib/paletteAccent";
import { useChatUnreadCount } from "../../modules/runly.chat/hooks/useChatConversations";
import { LAYOUT_GLIDE, fadeRise, staggerChildren } from "../../lib/motion";
import { ModuleIcon } from "../../components/ModuleCard";
import { HomeComposer } from "./HomeComposer";
import { MiraiCompanion } from "./MiraiCompanion";
import { HomeRecentChip } from "./HomeAppTiles";
import { HomePulse } from "./HomePulse";

// The conversation (chat thread, attachments, viewer) loads only when a MirAI chat starts.
const HomeMiraiConversation = lazy(() => import("./HomeMiraiConversation").then((m) => ({ default: m.HomeMiraiConversation })));
// Query results (Home 2.1) load only when the first query runs: no recharts or tables on the Inicio.
const HomeQueryWorkspace = lazy(() => import("./HomeQueryWorkspace"));
// Attached files (Home 2.1 Q3): readers, tables and the serial comparison load only when a file is attached.
const HomeAttachmentWorkspace = lazy(() => import("./HomeAttachmentWorkspace"));
// A record chosen in the input opens as a card in place.
const HomeRecordWorkspace = lazy(() => import("./HomeRecordWorkspace"));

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

export function HomeInicioView({ modules, launcher, isMobile, searchMode, onSearchMode, onShowApps, onClassic, onMiraiSend, mirai, onMiraiClose, onMiraiSent, work, onQuery, onWorkChange, onWorkClose, miraiAvailable, onAttach, onRemoveAttachment, onRecord }) {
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

  // A query takes the Inicio, laid out like a chat: the result grows from the top and the
  // composer stays pinned at the bottom to keep working on it.
  if (work) {
    const files = work.kind === "files" ? work.files : [];
    return (
      <section className={cn("mx-auto flex w-full max-w-5xl flex-col px-3 pt-4 md:px-6 md:pt-6", isMobile ? "pb-44" : "min-h-[calc(var(--shell-viewport-height,100dvh)-5rem)] pb-4")}>
        <div className="min-h-0 flex-1">
          <Suspense fallback={<div className="fluid-glass h-64 w-full rounded-[1.75rem]" aria-busy="true" />}>
            {work.kind === "files"
              ? <HomeAttachmentWorkspace work={work} onChange={onWorkChange} onClose={onWorkClose} />
              : work.kind === "record"
                ? <HomeRecordWorkspace work={work} onClose={onWorkClose} />
                : <HomeQueryWorkspace work={work} onChange={onWorkChange} onClose={onWorkClose} onMirai={miraiAvailable ? onMiraiSend : null} />}
          </Suspense>
        </div>
        {!isMobile && (
          <div className="sticky bottom-4 z-20 mx-auto mt-6 w-full max-w-2xl">
            <HomeComposer
              variant="hero"
              opensUp
              onActiveChange={onSearchMode}
              onMiraiSend={onMiraiSend}
              onQuery={onQuery}
              onAttach={onAttach}
              onRecord={onRecord}
              attachments={files}
              onRemoveAttachment={onRemoveAttachment}
              queryPlan={work.kind === "query" ? work.plan : null}
            />
          </div>
        )}
      </section>
    );
  }

  return (
    <motion.section
      initial={playEntrance ? "hidden" : false}
      animate="show"
      variants={staggerChildren(0.02)}
      className={cn(
        "relative mx-auto flex w-full max-w-3xl flex-col items-center px-5 pb-10 text-center transition-[padding] duration-200 ease-out md:px-6",
        searchMode ? "pt-6 md:pt-8" : "pt-[clamp(1.25rem,9dvh,7rem)] md:pt-[clamp(2rem,13dvh,9rem)]",
        // Searching on desktop: the box sinks to the bottom of the screen and results open above it, like a chat.
        searchMode && !isMobile && "min-h-[calc(var(--shell-viewport-height,100dvh)-5rem)]",
      )}
    >
      {/* Desktop shows this menu next to the view switcher (WorkspaceHome). */}
      {isMobile && (
        <div className={cn("absolute right-4 top-3", searchMode && "hidden")}>
          <HomePrefsMenu appCount={modules.length} onShowApps={onShowApps} onClassic={onClassic} />
        </div>
      )}
      {/* While searching, the greeting steps aside (kept for screen readers) and the results get the room. */}
      {miraiAvailable && (
        // Stays on screen while typing (smaller and listening); the greeting steps aside, MirAI does not.
        <motion.div variants={fadeRise} className={searchMode ? "mb-3" : "mb-4"}>
          <MiraiCompanion size={searchMode ? 44 : isMobile ? 64 : 76} firstName={firstName} birthDate={userProfile?.birthDate} state={searchMode ? "listening" : "idle"} />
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
        // layout="position": when searching starts the composer glides down to the bottom instead of jumping.
        <motion.div variants={fadeRise} layout="position" transition={{ layout: LAYOUT_GLIDE }} className={cn("w-full max-w-2xl text-left", searchMode ? "sticky bottom-4 z-20 mt-auto" : "mt-10")}>
          <HomeComposer variant="hero" opensUp={searchMode} onActiveChange={onSearchMode} onMiraiSend={onMiraiSend} onQuery={onQuery} onAttach={onAttach} onRecord={onRecord} />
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

      <div className={cn("mt-10 flex w-full flex-col gap-6 md:mt-14", searchMode && "hidden")}>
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
  );
}
