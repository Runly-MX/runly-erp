// Inicio of Home 2.0 (Runly Fluid Design): a personal, centered greeting, the
// composer, real shortcuts as soft icon tiles, recents and favorites.
// The entrance plays once per page load (first Inicio mount); later visits,
// counters, server data and typing never replay it.
import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "motion/react";
import { Clock3, History, LayoutGrid, SlidersHorizontal, Star } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, ModuleNavIcon, cn } from "@runly/ui";
import { useAuth } from "../../auth/AuthProvider";
import { useAppViewPrefs } from "../../hooks/useAppViewPrefs";
import { readRecentModuleKeys } from "../../lib/recentModules";
import { buildHomeShortcuts, getGreeting } from "../../lib/homeViews";
import { QUICK_ACTIONS } from "../../lib/quickActionRegistry";
import { glassTileStyle } from "../../lib/paletteAccent";
import { LAYOUT_GLIDE, fadeRise, staggerChildren } from "../../lib/motion";
import { ModuleIcon } from "../../components/ModuleCard";
import { HomeComposer } from "./HomeComposer";
import { HomePulse } from "./HomePulse";

// The conversation (chat thread, attachments, viewer) loads only when a MirAI chat starts.
const HomeMiraiConversation = lazy(() => import("./HomeMiraiConversation").then((m) => ({ default: m.HomeMiraiConversation })));
// Query results (Home 2.1) load only when the first query runs: no recharts or tables on the Inicio.
const HomeQueryWorkspace = lazy(() => import("./HomeQueryWorkspace"));
// Attached files (Home 2.1 Q3): readers, tables and the serial comparison load only when a file is attached.
const HomeAttachmentWorkspace = lazy(() => import("./HomeAttachmentWorkspace"));

const ROW_LIMIT = 6;
let entranceDone = false;

// Shared press feel of Home tiles: settle on press, ring on keyboard focus. No hover lift on touch.
const TILE =
  "cursor-pointer outline-none transition-[transform,background-color,box-shadow] duration-150 ease-out active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50 motion-reduce:transform-none";

// Phones: an icon over its name (a horizontal carousel). Wider screens: a soft capsule.
function AppChip({ module, onLaunch, blocked, compact }) {
  return (
    <button
      type="button"
      onClick={() => onLaunch(module)}
      disabled={blocked}
      title={module.name}
      className={cn(
        TILE,
        "shrink-0 text-[hsl(var(--foreground))] disabled:cursor-not-allowed disabled:opacity-40",
        compact
          ? "flex w-[4.75rem] snap-start flex-col items-center gap-1.5 rounded-2xl px-1 py-2 text-[11px] font-medium leading-tight"
          : "fluid-glass flex min-h-11 max-w-60 items-center gap-2 rounded-full py-1.5 pl-1.5 pr-4 text-sm font-medium hover:bg-[var(--fluid-glass-bg-strong)]",
      )}
    >
      <span className={compact ? undefined : "scale-[0.8]"}><ModuleIcon module={module} size={compact ? "md" : "sm"} /></span>
      <span className={compact ? "line-clamp-2 w-full text-center" : "truncate"}>{module.name}</span>
    </button>
  );
}

function AppRow({ title, icon: Icon, modules, launcher, compact }) {
  if (modules.length === 0) return null;
  return (
    <motion.div variants={fadeRise} className="w-full">
      <p className="mb-2 flex items-center justify-center gap-1.5 text-xs font-medium text-[hsl(var(--muted-foreground))]">
        <Icon size={13} aria-hidden /> {title}
      </p>
      {/* Phones scroll the row sideways (no scrollbar, faded edges, no autoplay); wider screens wrap it. */}
      <div className={compact ? "fluid-row-fade -mx-5 flex snap-x gap-1 overflow-x-auto px-4 pb-1" : "flex flex-wrap justify-center gap-2"}>
        {modules.map((m) => <AppChip key={m.key} module={m} onLaunch={launcher.launch} blocked={launcher.isOfflineBlocked(m)} compact={compact} />)}
      </div>
    </motion.div>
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

export function HomeInicioView({ modules, launcher, isMobile, searchMode, onSearchMode, onShowApps, onClassic, onMiraiSend, mirai, onMiraiClose, onMiraiSent, work, onQuery, onWorkChange, onWorkClose, miraiAvailable, onAttach }) {
  const navigate = useNavigate();
  const { userProfile } = useAuth();
  const { favorites } = useAppViewPrefs();
  const [playEntrance] = useState(() => !entranceDone);
  useEffect(() => {
    entranceDone = true;
  }, []);
  const firstName = userProfile?.firstName ?? userProfile?.displayName ?? "";
  const byKey = useMemo(() => new Map(modules.map((m) => [m.key, m])), [modules]);
  const recent = useMemo(() => readRecentModuleKeys().map((k) => byKey.get(k)).filter(Boolean).slice(0, ROW_LIMIT), [byKey]);
  const favoriteModules = useMemo(
    () => favorites.filter((k) => !recent.some((m) => m.key === k)).map((k) => byKey.get(k)).filter(Boolean).slice(0, ROW_LIMIT),
    [favorites, recent, byKey],
  );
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

  // A query takes the Inicio: the request, its result and the composer to keep working on it.
  if (work) {
    return (
      // Phones keep the docked composer over the page bottom: leave room so the last actions stay reachable.
      <section className={cn("mx-auto w-full max-w-5xl px-3 pt-4 md:px-6 md:pt-6", isMobile ? "pb-44" : "pb-10")}>
        {!isMobile && (
          <div className="mx-auto w-full max-w-2xl">
            <HomeComposer variant="hero" onActiveChange={onSearchMode} onMiraiSend={onMiraiSend} onQuery={onQuery} onAttach={onAttach} queryPlan={work.kind === "query" ? work.plan : null} />
          </div>
        )}
        <Suspense fallback={<div className="fluid-glass mt-4 h-64 w-full rounded-[1.75rem]" aria-busy="true" />}>
          {work.kind === "files"
            ? <HomeAttachmentWorkspace work={work} onChange={onWorkChange} onClose={onWorkClose} />
            : <HomeQueryWorkspace work={work} onChange={onWorkChange} onClose={onWorkClose} onMirai={miraiAvailable ? onMiraiSend : null} />}
        </Suspense>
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
        searchMode ? "pt-6 md:pt-8" : "pt-[12vh] md:pt-[13vh]",
      )}
    >
      {/* Desktop shows this menu next to the view switcher (WorkspaceHome). */}
      {isMobile && (
        <div className={cn("absolute right-4 top-3", searchMode && "hidden")}>
          <HomePrefsMenu appCount={modules.length} onShowApps={onShowApps} onClassic={onClassic} />
        </div>
      )}
      {/* While searching, the greeting steps aside (kept for screen readers) and the results get the room. */}
      <div className={searchMode ? "sr-only" : "contents"}>
        <motion.p variants={fadeRise} className="text-[15px] font-medium text-[hsl(var(--muted-foreground))] md:text-base">
          {getGreeting()}
          {firstName ? `, ${firstName}` : ""}
        </motion.p>
        <motion.h1
          variants={fadeRise}
          className="mt-2 text-balance text-[1.875rem] font-semibold leading-[1.12] tracking-[-0.03em] text-[hsl(var(--foreground))] min-[400px]:text-[2.125rem] md:text-[3.25rem]"
        >
          ¿Qué quieres hacer hoy?
        </motion.h1>
      </div>

      {!isMobile && (
        // layout="position": when the greeting steps aside, the composer glides up instead of jumping.
        <motion.div variants={fadeRise} layout="position" transition={{ layout: LAYOUT_GLIDE }} className={cn("w-full max-w-2xl text-left", !searchMode && "mt-10")}>
          <HomeComposer variant="hero" onActiveChange={onSearchMode} onMiraiSend={onMiraiSend} onQuery={onQuery} onAttach={onAttach} />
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
                  "flex shrink-0 items-center justify-center transition-transform duration-150 group-hover/tile:scale-105 motion-reduce:transform-none",
                  isMobile ? "h-14 w-14 rounded-[1.15rem] shadow-[0_8px_20px_-12px_rgb(0_0_0/0.35)] max-[339px]:h-12 max-[339px]:w-12" : "h-8 w-8 rounded-full",
                )}
                style={glassTileStyle(s.color ?? "var(--brand-primary)")}
              >
                <ModuleNavIcon name={s.icon} size={isMobile ? 22 : 16} />
              </span>
              <span className={isMobile ? "line-clamp-2 w-full" : "truncate"}>{s.label}</span>
            </button>
          ))}
        </motion.div>
      )}

      {!searchMode && <HomePulse modules={modules} />}

      <div className={cn("mt-10 flex w-full flex-col gap-6 md:mt-14", searchMode && "hidden")}>
        <AppRow title="Continuar" icon={Clock3} modules={recent} launcher={launcher} compact={isMobile} />
        <AppRow title="Favoritos" icon={Star} modules={favoriteModules} launcher={launcher} compact={isMobile} />
      </div>
    </motion.section>
  );
}
