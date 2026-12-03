// Inicio of Home 2.0: greeting, composer, real shortcuts, recents and favorites.
// The entrance plays once per page load (first Inicio mount); later visits,
// counters, server data and typing never replay it.
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "motion/react";
import { Clock3, Star } from "lucide-react";
import { ModuleNavIcon, cn } from "@runly/ui";
import { useAuth } from "../../auth/AuthProvider";
import { useAppViewPrefs } from "../../hooks/useAppViewPrefs";
import { readRecentModuleKeys } from "../../lib/recentModules";
import { buildHomeShortcuts, getGreeting, getSpanishDate } from "../../lib/homeViews";
import { QUICK_ACTIONS } from "../../lib/quickActionRegistry";
import { glassTileStyle } from "../../lib/paletteAccent";
import { LAYOUT_GLIDE, fadeRise, staggerChildren } from "../../lib/motion";
import { ModuleIcon } from "../../components/ModuleCard";
import { HomeComposer } from "./HomeComposer";

const ROW_LIMIT = 6;
let entranceDone = false;

// Shared press/hover feel of Home tiles: lift on hover, settle on press, ring on keyboard focus.
const TILE =
  "cursor-pointer outline-none transition-[transform,background-color,border-color,box-shadow] duration-150 ease-out hover:-translate-y-px active:translate-y-0 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50 motion-reduce:transform-none";

function AppChip({ module, onLaunch, blocked }) {
  return (
    <button
      type="button"
      onClick={() => onLaunch(module)}
      disabled={blocked}
      title={module.name}
      className={cn(
        TILE,
        "flex min-h-11 max-w-56 shrink-0 items-center gap-2 rounded-md border border-transparent py-1.5 pl-1.5 pr-3 text-sm font-medium text-[hsl(var(--foreground))]",
        "hover:border-[hsl(var(--border))] hover:bg-[hsl(var(--card))] hover:shadow-[0_6px_16px_-10px_rgb(0_0_0/0.3)] active:bg-[hsl(var(--muted))]",
        "disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0",
      )}
    >
      <span className="scale-[0.8]"><ModuleIcon module={module} size="sm" /></span>
      <span className="truncate">{module.name}</span>
    </button>
  );
}

function AppRow({ title, icon: Icon, modules, launcher }) {
  if (modules.length === 0) return null;
  return (
    <motion.div variants={fadeRise} className="w-full">
      <p className="mb-1.5 flex items-center gap-1.5 px-1 text-xs font-medium text-[hsl(var(--muted-foreground))] md:justify-center">
        <Icon size={13} aria-hidden /> {title}
      </p>
      {/* Phones scroll the row sideways; wider screens wrap it. */}
      <div className="-mx-5 flex gap-1 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:justify-center md:overflow-visible md:px-0">
        {modules.map((m) => <AppChip key={m.key} module={m} onLaunch={launcher.launch} blocked={launcher.isOfflineBlocked(m)} />)}
      </div>
    </motion.div>
  );
}

export function HomeInicioView({ modules, launcher, isMobile, searchMode, onSearchMode, onShowApps, onClassic }) {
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

  return (
    <motion.section
      initial={playEntrance ? "hidden" : false}
      animate="show"
      variants={staggerChildren(0.02)}
      className={cn(
        "relative isolate mx-auto flex w-full max-w-3xl flex-col items-start px-5 pb-10 transition-[padding] duration-200 ease-out md:items-center md:px-6 md:text-center",
        searchMode ? "pt-6 md:pt-8" : "pt-[9vh] md:pt-[11vh]",
      )}
    >
      {/* Ambient light: two static, low-contrast washes (no blur filter, no motion, no extra layers). */}
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-[-4rem] -z-10 h-[30rem] w-[min(64rem,160%)] -translate-x-1/2 opacity-[0.11] dark:opacity-[0.2]"
        style={{
          background:
            "radial-gradient(42% 46% at 38% 42%, var(--brand-primary) 0%, transparent 100%), radial-gradient(34% 40% at 66% 36%, color-mix(in srgb, var(--brand-primary) 40%, #8b5cf6) 0%, transparent 100%)",
        }}
      />
      {/* While searching, the greeting steps aside (kept for screen readers) and the results get the room. */}
      <div className={searchMode ? "sr-only" : "contents"}>
        <motion.p variants={fadeRise} className="text-sm font-medium text-[hsl(var(--muted-foreground))]">
          {getSpanishDate(new Date(), { weekday: "long", day: "numeric", month: "long" })}
        </motion.p>
        <motion.h1
          variants={fadeRise}
          className="mt-2 text-balance text-[2rem] font-semibold leading-[1.1] tracking-[-0.03em] text-[hsl(var(--foreground))] md:text-[3.25rem]"
        >
          {getGreeting()}
          {firstName ? `, ${firstName}` : ""}.
        </motion.h1>
        <motion.p variants={fadeRise} className="mt-2.5 text-base text-[hsl(var(--muted-foreground))] md:text-lg">
          ¿Qué quieres hacer hoy?
        </motion.p>
      </div>

      {!isMobile && (
        // layout="position": when the greeting steps aside, the composer glides up instead of jumping.
        <motion.div variants={fadeRise} layout="position" transition={{ layout: LAYOUT_GLIDE }} className={cn("w-full max-w-2xl text-left", !searchMode && "mt-9")}>
          <HomeComposer variant="hero" onActiveChange={onSearchMode} />
        </motion.div>
      )}

      {!searchMode && shortcuts.length > 0 && (
        <motion.div variants={fadeRise} className={cn("w-full", isMobile ? "mt-9 grid grid-cols-2 gap-2" : "mt-5 flex flex-wrap justify-center gap-2")}>
          {shortcuts.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => (s.run ? s.run({ navigate }) : navigate(s.target))}
              className={cn(
                TILE,
                "group/tile flex items-center gap-2.5 rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--card))]/70 text-sm font-medium text-[hsl(var(--foreground))]",
                "hover:border-(--brand-primary)/30 hover:bg-[hsl(var(--card))] hover:shadow-[0_8px_20px_-12px_rgb(0_0_0/0.35)] active:bg-[hsl(var(--muted))]",
                isMobile ? "min-h-14 px-3 text-left" : "h-11 pl-1.5 pr-3.5",
              )}
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-transform duration-150 group-hover/tile:scale-105 motion-reduce:transform-none" style={glassTileStyle(s.color ?? "var(--brand-primary)")}>
                <ModuleNavIcon name={s.icon} size={16} />
              </span>
              <span className={isMobile ? "leading-tight" : "truncate"}>{s.label}</span>
            </button>
          ))}
        </motion.div>
      )}

      {/* Reserved: Runly Pulse cards (H5) go between the shortcuts and the app rows. */}

      <div className={cn("mt-10 flex w-full flex-col gap-5 md:mt-14", searchMode && "hidden")}>
        <AppRow title="Continuar" icon={Clock3} modules={recent} launcher={launcher} />
        <AppRow title="Favoritos" icon={Star} modules={favoriteModules} launcher={launcher} />
        <motion.div variants={fadeRise} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 md:justify-center">
          <button type="button" onClick={onShowApps} className="min-h-10 cursor-pointer rounded-md text-sm font-medium text-(--brand-primary) outline-none hover:underline focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50">
            Ver todas las aplicaciones ({modules.length})
          </button>
          <button type="button" onClick={onClassic} className="min-h-10 cursor-pointer rounded-md text-xs text-[hsl(var(--muted-foreground))] outline-none hover:text-[hsl(var(--foreground))] hover:underline focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50">
            Volver al Inicio clásico
          </button>
        </motion.div>
      </div>
    </motion.section>
  );
}
