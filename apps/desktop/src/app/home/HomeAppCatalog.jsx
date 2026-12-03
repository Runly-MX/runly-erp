// The app catalog (favorites, groups, A-Z, cards/list, context menu, app filter results),
// shared by the classic Home and the "Aplicaciones" view.
import { LayoutGrid, SearchX } from "lucide-react";
import { Skeleton, EmptyState, Button } from "@runly/ui";
import { AppViewControls } from "../../components/AppViewControls";
import { AppContextMenu } from "../../components/AppContextMenu";
import { ModuleListRow } from "../../components/ModuleCard";
import { HomeAppTile, HomeFeaturedTile } from "./HomeAppTiles";

const COMPACT_GRID = "grid grid-cols-2 gap-2.5 lg:grid-cols-3 2xl:grid-cols-4";
const FEATURED_GRID = "grid gap-3 grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5";

export function SectionHeader({ label, count, children }) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-3">
      <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-[hsl(var(--muted-foreground))]">
        {label}
        <span className="rounded-full bg-[hsl(var(--muted))] px-2 py-0.5 text-[11px] font-semibold tabular-nums tracking-normal text-[hsl(var(--foreground))]">
          {count}
        </span>
      </h2>
      <span aria-hidden className="h-px min-w-8 flex-1 bg-[hsl(var(--border))]" />
      {children}
    </div>
  );
}

// `results`: modules matching the app filter (null when there is no filter).
export function HomeAppCatalog({ modules, loading, results, query, onClearQuery, launcher }) {
  const { sections, viewMode, isOfflineBlocked, contextMenu, openMenu, closeMenu, isFavorite, toggleFavorite, launch } = launcher;

  function tileProps(module) {
    return {
      module,
      onClick: () => launch(module),
      onContextMenu: (e) => openMenu(e, module.key),
      onLongPress: openMenu,
      onToggleFavorite: toggleFavorite,
      isFavorite: isFavorite(module.key),
      isOfflineBlocked: isOfflineBlocked(module),
    };
  }

  function renderModules(list, { featured = false } = {}) {
    if (viewMode === "list") {
      return (
        <div className="grid gap-2 lg:grid-cols-2">
          {list.map((m) => <ModuleListRow key={m.key} {...tileProps(m)} />)}
        </div>
      );
    }
    const Tile = featured ? HomeFeaturedTile : HomeAppTile;
    return (
      <div className={featured ? FEATURED_GRID : COMPACT_GRID}>
        {list.map((m) => <Tile key={m.key} {...tileProps(m)} />)}
      </div>
    );
  }

  let body;
  if (loading) {
    body = (
      <div className="space-y-8">
        <div className={FEATURED_GRID}>
          {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-36 w-full rounded-2xl" />)}
        </div>
        <div className={COMPACT_GRID}>
          {Array.from({ length: 9 }).map((_, i) => <Skeleton key={i} className="h-17 w-full rounded-xl" />)}
        </div>
      </div>
    );
  } else if (results) {
    body = (
      <section aria-live="polite">
        <SectionHeader label="Resultados" count={results.length}>
          {results.length > 0 && <span className="text-xs text-[hsl(var(--muted-foreground))]">Enter abre la primera</span>}
        </SectionHeader>
        {results.length > 0 ? (
          <div className={COMPACT_GRID}>
            {results.map((m, i) => <HomeAppTile key={m.key} {...tileProps(m)} highlighted={i === 0} />)}
          </div>
        ) : (
          <EmptyState
            icon={SearchX}
            title={`Sin resultados para «${query.trim()}»`}
            description="Prueba con otro nombre o revisa las aplicaciones instaladas."
            action={<Button variant="outline" size="sm" onClick={onClearQuery}>Limpiar búsqueda</Button>}
          />
        )}
      </section>
    );
  } else if (modules.length === 0) {
    body = (
      <EmptyState
        icon={LayoutGrid}
        title="No hay aplicaciones disponibles"
        description="Cuando se instalen o habiliten módulos aparecerán aquí."
      />
    );
  } else {
    body = (
      <div className="space-y-9">
        {sections.map((section, si) => (
          <section key={section.label ?? `section-${si}`}>
            <SectionHeader label={section.label ?? "Todas las aplicaciones"} count={section.modules.length}>
              {si === 0 && <AppViewControls />}
            </SectionHeader>
            {renderModules(section.modules, { featured: section.kind === "favorites" })}
          </section>
        ))}
      </div>
    );
  }

  return (
    <>
      {body}
      {contextMenu && <AppContextMenu x={contextMenu.x} y={contextMenu.y} moduleKey={contextMenu.moduleKey} onClose={closeMenu} />}
    </>
  );
}
