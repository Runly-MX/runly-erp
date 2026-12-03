// Home 2.0 (Intelligent Workspace): one screen, three views (Inicio, Mi espacio,
// Aplicaciones). Only the active view is mounted, so widgets never load on Inicio.
// The view lives in ?view= (links, back/forward) and is remembered in "app.view".
import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Briefcase, Home, LayoutGrid, LayoutPanelLeft, Search } from "lucide-react";
import { Button, Input, ModuleNavIcon, cn, useIsMobile } from "@runly/ui";
import { useAuth } from "../../auth/AuthProvider";
import { useRuntimeModules } from "../useRuntimeModules";
import { useModuleLauncher } from "../../hooks/useModuleLauncher";
import { useAppViewPrefs } from "../../hooks/useAppViewPrefs";
import { filterModulesByQuery, readRecentModuleKeys } from "../../lib/recentModules";
import { buildHomeShortcuts, getGreeting, getSpanishDate, resolveHomeView } from "../../lib/homeViews";
import { QUICK_ACTIONS } from "../../lib/quickActionRegistry";
import { ModuleIcon } from "../../components/ModuleCard";
import { HomeComposer } from "./HomeComposer";
import { HomeWidgetsSection } from "./HomeWidgetsSection";
import { HomeAppCatalog } from "./HomeAppCatalog";

const VIEWS = [
  { id: "inicio", label: "Inicio", icon: Home },
  { id: "space", label: "Mi espacio", icon: LayoutPanelLeft },
  { id: "apps", label: "Aplicaciones", shortLabel: "Apps", icon: LayoutGrid },
];
const ROW_LIMIT = 6;

function ViewTabs({ view, onChange, bar = false }) {
  return (
    <div
      role="tablist"
      aria-label="Vistas de Inicio"
      className={bar ? "grid grid-cols-3" : "inline-flex items-center gap-0.5 rounded-md bg-[hsl(var(--muted))] p-1"}
    >
      {VIEWS.map(({ id, label, shortLabel, icon: Icon }) => {
        const active = id === view;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(id)}
            className={cn(
              "flex cursor-pointer items-center justify-center transition-colors duration-150",
              bar
                ? cn("min-h-14 flex-col gap-0.5 text-[11px] font-medium", active ? "text-(--brand-primary)" : "text-[hsl(var(--muted-foreground))]")
                : cn(
                    "h-8 gap-1.5 rounded px-3 text-sm",
                    active
                      ? "bg-[hsl(var(--card))] font-medium text-[hsl(var(--foreground))] shadow-[0_1px_2px_rgb(0_0_0/0.08)]"
                      : "text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]",
                  ),
            )}
          >
            <Icon size={bar ? 20 : 15} strokeWidth={active ? 2.2 : 1.8} aria-hidden />
            {bar ? shortLabel ?? label : label}
          </button>
        );
      })}
    </div>
  );
}

function AppChip({ module, onLaunch, blocked }) {
  return (
    <button
      type="button"
      onClick={() => onLaunch(module)}
      disabled={blocked}
      title={module.name}
      className="flex min-h-11 max-w-56 shrink-0 cursor-pointer items-center gap-2 rounded-md py-1.5 pl-1.5 pr-3 text-sm font-medium text-[hsl(var(--foreground))] transition-colors hover:bg-[hsl(var(--muted))] disabled:cursor-not-allowed disabled:opacity-40"
    >
      <span className="scale-[0.8]"><ModuleIcon module={module} size="sm" /></span>
      <span className="truncate">{module.name}</span>
    </button>
  );
}

function AppRow({ title, modules, launcher }) {
  if (modules.length === 0) return null;
  return (
    <div className="w-full">
      <p className="mb-1 px-1 text-xs font-medium text-[hsl(var(--muted-foreground))]">{title}</p>
      {/* Phones scroll the row sideways; wider screens wrap it. */}
      <div className="-mx-5 flex gap-1 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:justify-center md:overflow-visible md:px-0">
        {modules.map((m) => <AppChip key={m.key} module={m} onLaunch={launcher.launch} blocked={launcher.isOfflineBlocked(m)} />)}
      </div>
    </div>
  );
}

function InicioView({ modules, launcher, isMobile, searchMode, onSearchMode, onShowApps, onClassic }) {
  const navigate = useNavigate();
  const { userProfile } = useAuth();
  const { favorites } = useAppViewPrefs();
  const firstName = userProfile?.firstName ?? userProfile?.displayName ?? "";
  const byKey = useMemo(() => new Map(modules.map((m) => [m.key, m])), [modules]);
  const recent = useMemo(() => readRecentModuleKeys().map((k) => byKey.get(k)).filter(Boolean).slice(0, ROW_LIMIT), [byKey]);
  const favoriteModules = useMemo(
    () => favorites.filter((k) => !recent.some((m) => m.key === k)).map((k) => byKey.get(k)).filter(Boolean).slice(0, ROW_LIMIT),
    [favorites, recent, byKey],
  );
  const shortcuts = useMemo(() => buildHomeShortcuts(modules.map((m) => m.key), QUICK_ACTIONS), [modules]);

  return (
    <section className={cn("relative isolate mx-auto flex w-full max-w-3xl flex-col items-start px-5 pb-10 md:items-center md:px-6 md:text-center", searchMode ? "pt-6 md:pt-8" : "pt-[9vh] md:pt-[11vh]")}>
      {/* One static, low-contrast wash behind the greeting (no blur filter, no motion). */}
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-0 -z-10 h-[26rem] w-[min(56rem,140%)] -translate-x-1/2 opacity-[0.10] dark:opacity-[0.14]"
        style={{ background: "radial-gradient(50% 50% at 50% 40%, var(--brand-primary) 0%, transparent 100%)" }}
      />
      {/* While searching, the greeting steps aside (kept for screen readers) and the results get the room. */}
      <div className={searchMode ? "sr-only" : "contents"}>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">{getSpanishDate(new Date(), { weekday: "long", day: "numeric", month: "long" })}</p>
        <h1 className="mt-2 text-balance text-[2rem] font-semibold leading-[1.12] tracking-[-0.025em] text-[hsl(var(--foreground))] md:text-5xl">
          {getGreeting()}{firstName ? `, ${firstName}` : ""}.
        </h1>
        <p className="mt-2 text-base text-[hsl(var(--muted-foreground))] md:text-lg">¿Qué quieres hacer hoy?</p>
      </div>

      {!isMobile && <HomeComposer variant="hero" onActiveChange={onSearchMode} className={cn("w-full max-w-2xl text-left", !searchMode && "mt-9")} />}

      {!searchMode && shortcuts.length > 0 && (
        <div className={cn("w-full", isMobile ? "mt-9 grid grid-cols-2 gap-2" : "mt-5 flex flex-wrap justify-center gap-2")}>
          {shortcuts.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => (s.run ? s.run({ navigate }) : navigate(s.target))}
              className={cn(
                "flex cursor-pointer items-center gap-2.5 rounded-md border border-[hsl(var(--border))] text-sm font-medium text-[hsl(var(--foreground))] transition-colors hover:bg-[hsl(var(--muted))]",
                isMobile ? "min-h-14 bg-[hsl(var(--card))] px-3 text-left" : "h-10 px-3.5",
              )}
            >
              <span style={{ color: s.color ?? "var(--brand-primary)" }} className="shrink-0"><ModuleNavIcon name={s.icon} size={17} /></span>
              <span className={isMobile ? "leading-tight" : "truncate"}>{s.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Reserved: Runly Pulse cards (H5) go between the shortcuts and the app rows. */}

      <div className={cn("mt-10 flex w-full flex-col gap-5 md:mt-14", searchMode && "hidden")}>
        <AppRow title="Continuar" modules={recent} launcher={launcher} />
        <AppRow title="Favoritos" modules={favoriteModules} launcher={launcher} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 md:justify-center">
          <button type="button" onClick={onShowApps} className="min-h-10 cursor-pointer text-sm font-medium text-(--brand-primary) hover:underline">
            Ver todas las aplicaciones ({modules.length})
          </button>
          <button type="button" onClick={onClassic} className="min-h-10 cursor-pointer text-xs text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] hover:underline">
            Volver al Inicio clásico
          </button>
        </div>
      </div>
    </section>
  );
}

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

export function WorkspaceHome() {
  const [params, setParams] = useSearchParams();
  const { homeView, setHomeView, setHomeLayout } = useAppViewPrefs();
  const view = resolveHomeView(params.get("view"), homeView);
  const isMobile = useIsMobile();
  const { availableModules, isLoading } = useRuntimeModules();
  const launcher = useModuleLauncher(availableModules);
  const modulesByKey = useMemo(() => new Map(availableModules.map((m) => [m.key, m])), [availableModules]);
  const [searchMode, setSearchMode] = useState(false);

  function changeView(next) {
    if (next === view) return;
    setSearchMode(false);
    setParams(next === "inicio" ? {} : { view: next }, { replace: true });
    setHomeView(next);
  }

  return (
    <div className="flex min-h-full flex-col" data-home-view={view}>
      {!isMobile && (
        <div className="flex justify-center px-4 pt-5">
          <ViewTabs view={view} onChange={changeView} />
        </div>
      )}
      <div className="flex-1">
        {view === "inicio" && (
          <InicioView modules={availableModules} launcher={launcher} isMobile={isMobile} searchMode={searchMode} onSearchMode={setSearchMode} onShowApps={() => changeView("apps")} onClassic={() => setHomeLayout("classic")} />
        )}
        {view === "space" && <SpaceView modulesByKey={modulesByKey} />}
        {view === "apps" && <AppsView modules={availableModules} loading={isLoading} launcher={launcher} />}
      </div>
      {isMobile && (
        <div className="glass-floating safe-bottom sticky bottom-0 z-30 rounded-none border-x-0 border-b-0">
          {view === "inicio" && <HomeComposer variant="dock" onActiveChange={setSearchMode} className="px-3 pt-3" />}
          <ViewTabs view={view} onChange={changeView} bar />
        </div>
      )}
    </div>
  );
}
