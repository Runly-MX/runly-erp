// Builder — home: the applications (draft ModuleDefinitions) of the company.
// Reached from Módulos > Crear módulo, or the "Constructor de módulos" nav item.
// Nothing here is an installed module until Publicar. Cards show only what the
// project listing already returns (no per-card requests).
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Button,
  EmptyState,
  ErrorState,
  Skeleton,
  ConfirmDialog,
  SearchInput,
  FilterMenu,
  ActiveFilterChips,
  ListPager,
  usePagedList,
} from "@runly/ui";
import { LayoutGrid, List, Plus, SearchX, Upload } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../../../auth/AuthProvider";
import { runly } from "../../../lib/runly";
import { mergeRuntimeModules } from "../../../lib/runtimeModules";
import { BuilderProjectCard } from "../components/builder/BuilderProjectCard";
import { BuilderScope } from "../components/builder/workspace/BuilderScope";
import { BUILDER_ICON } from "../lib/builderWorkspaceNav";
import { PROJECT_FILTERS, matchesFilters, matchesSearch, projectSummary } from "../lib/builderProjectSummary";
import { NewModuleDialog } from "../components/builder/NewModuleDialog";
import { UploadModuleSheet } from "./UploadModuleSheet";

// 12 fills whole rows in both the 2- and 3-column grid.
const PAGE_SIZE = 12;
const RECENT_COUNT = 3;
const VIEW_KEY = "runly.builder.home.view";

function readView() {
  try { return window.localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid"; } catch { return "grid"; }
}

function ViewToggle({ value, onChange }) {
  const options = [{ value: "grid", label: "Tarjetas", icon: LayoutGrid }, { value: "list", label: "Lista", icon: List }];
  return (
    <div role="group" aria-label="Vista de aplicaciones" className="inline-flex rounded-md border border-[hsl(var(--border))] p-0.5">
      {options.map(({ value: option, label, icon: Icon }) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          aria-label={label}
          title={label}
          onClick={() => onChange(option)}
          className={`inline-flex h-8 w-9 cursor-pointer items-center justify-center rounded-sm transition-colors [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-11 ${value === option ? "bg-[var(--builder-accent-soft)] text-[var(--builder-accent-text)]" : "text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]"}`}
        >
          <Icon className="h-4 w-4" />
        </button>
      ))}
    </div>
  );
}

export default function ModuleBuilder() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { session, userProfile } = useAuth();
  const token = session?.access_token;
  const isAdmin = Boolean(userProfile?.isAdmin);
  const permissions = userProfile?.permissions ?? [];
  const canUse = isAdmin || permissions.includes("core.modules.builder");
  // Same rule as Módulos > Subir módulo.
  const canImport = Boolean(userProfile?.isPlatformOwner) && (isAdmin || permissions.includes("core.modules.upload"));

  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [view, setView] = useState(readView);
  const changeView = (next) => { setView(next); try { window.localStorage.setItem(VIEW_KEY, next); } catch { /* storage blocked */ } };

  const projectsQuery = useQuery({
    queryKey: ["module-builder-projects", token],
    queryFn: () => runly.builder.listProjects(token),
    enabled: Boolean(token) && canUse,
  });
  const projects = projectsQuery.data?.data ?? [];

  // Install state per module key — same cache as the Módulos catalog. Optional:
  // without core.modules.read the cards fall back to the project's publishedAt.
  const canReadModules = isAdmin || permissions.includes("core.modules.read");
  const modulesQuery = useQuery({
    queryKey: ["modules", token],
    queryFn: () => runly.modules.list(token),
    enabled: Boolean(token) && canUse && canReadModules,
    staleTime: 60000,
  });
  const runtimeByKey = useMemo(
    () => new Map(mergeRuntimeModules(modulesQuery.data).map((module) => [module.key, module])),
    [modulesQuery.data],
  );

  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({});
  const rows = useMemo(
    () => projects
      .map((project) => {
        const runtimeModule = runtimeByKey.get(project.moduleKey) ?? null;
        return { project, runtimeModule, summary: projectSummary(project, runtimeModule) };
      })
      .sort((a, b) => String(b.summary.updatedAt ?? "").localeCompare(String(a.summary.updatedAt ?? ""))),
    [projects, runtimeByKey],
  );
  const visibleRows = useMemo(() => rows.filter((row) => matchesFilters(row.summary, filters) && matchesSearch(row.summary, search)), [rows, filters, search]);
  const paged = usePagedList(visibleRows, PAGE_SIZE);
  const hasQuery = Boolean(search.trim()) || Object.values(filters).some(Boolean);

  // Without a query the list is grouped: the latest edited, then published, then drafts.
  const groups = useMemo(() => {
    if (hasQuery) return null;
    const recent = rows.slice(0, RECENT_COUNT);
    const rest = rows.slice(RECENT_COUNT);
    return [
      { id: "recent", label: "Recientes", rows: recent },
      { id: "published", label: "Publicadas", rows: rest.filter((row) => row.summary.published) },
      { id: "drafts", label: "Borradores", rows: rest.filter((row) => !row.summary.published) },
    ].filter((group) => group.rows.length);
  }, [rows, hasQuery]);

  const createMutation = useMutation({
    mutationFn: (payload) => runly.builder.createProject(payload, token),
    onSuccess: (result) => {
      toast.success("Aplicación creada.");
      setCreateOpen(false);
      queryClient.invalidateQueries({ queryKey: ["module-builder-projects"] });
      navigate(`/app/m/runly.core/module-builder/${result.data.id}`);
    },
    onError: (error) => toast.error(error.message ?? "No se pudo crear la aplicación."),
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => runly.builder.deleteDraft(id, token),
    onSuccess: () => {
      toast.success("Aplicación eliminada.");
      setConfirmDelete(null);
      queryClient.invalidateQueries({ queryKey: ["module-builder-projects"] });
    },
    onError: (error) => toast.error(error.message ?? "No se pudo eliminar la aplicación."),
  });

  if (!canUse) {
    return (
      <div className="p-6">
        <ErrorState title="Sin acceso" description="No tienes permiso para usar el Builder." />
      </div>
    );
  }

  const BuilderIcon = BUILDER_ICON;
  const hrefOf = (project) => `/app/m/runly.core/module-builder/${project.id}`;
  const renderRow = ({ project, runtimeModule }) => (
    <BuilderProjectCard key={project.id} project={project} runtimeModule={runtimeModule} variant={view === "list" ? "row" : "card"} href={hrefOf(project)} onDelete={() => setConfirmDelete(project)} />
  );
  const container = view === "list" ? "flex flex-col gap-2" : "grid auto-rows-fr gap-4 sm:grid-cols-2 xl:grid-cols-3";

  return (
    <BuilderScope className="min-h-full">
      <div className="mx-auto w-full max-w-6xl space-y-5 p-4 md:p-6">
        <header className="flex flex-wrap items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[var(--builder-accent-soft)] text-[var(--builder-accent-text)]" aria-hidden="true">
            <BuilderIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold leading-tight">Builder</h1>
            <p className="text-sm text-[hsl(var(--muted-foreground))]">Crea aplicaciones completas (datos, pantallas, lógica y permisos) sin escribir código.</p>
          </div>
          <div className="flex items-center gap-2">
            {canImport && (
              <Button type="button" variant="outline" className="[@media(pointer:coarse)]:min-h-11" onClick={() => setImportOpen(true)}>
                <Upload className="h-4 w-4" />
                Importar
              </Button>
            )}
            <Button type="button" className="shadow-sm [@media(pointer:coarse)]:min-h-11" onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              Nueva aplicación
            </Button>
          </div>
        </header>

        {projectsQuery.isLoading && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-40 rounded-lg" />)}
          </div>
        )}

        {projectsQuery.isError && (
          <ErrorState title="No se pudieron cargar las aplicaciones" description={projectsQuery.error?.message} />
        )}

        {!projectsQuery.isLoading && !projectsQuery.isError && projects.length === 0 && (
          <EmptyState
            icon={BuilderIcon}
            title="Aún no has creado ninguna aplicación"
            description="Empieza desde una plantilla, una aplicación vacía o descríbela con IA. Podrás editar modelos, pantallas y permisos antes de publicar."
            action={{ label: "Nueva aplicación", onClick: () => setCreateOpen(true) }}
          />
        )}

        {projects.length > 0 && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput
                value={search}
                onChange={(e) => { setSearch(e.target.value); paged.setPage(0); }}
                placeholder="Buscar aplicación..."
                className="w-full sm:w-72"
              />
              <FilterMenu filters={PROJECT_FILTERS} value={filters} onChange={(next) => { setFilters(next); paged.setPage(0); }} />
              <div className="ml-auto"><ViewToggle value={view} onChange={changeView} /></div>
            </div>
            <ActiveFilterChips filters={PROJECT_FILTERS} value={filters} onChange={(next) => { setFilters(next); paged.setPage(0); }} />
            <p className="text-xs text-[hsl(var(--muted-foreground))]" role="status">
              {hasQuery ? `${visibleRows.length} de ${projects.length} aplicaciones` : `${projects.length} ${projects.length === 1 ? "aplicación" : "aplicaciones"}`}
            </p>
          </div>
        )}

        {projects.length > 0 && visibleRows.length === 0 && (
          <EmptyState
            icon={SearchX}
            title="Ninguna aplicación coincide"
            description="Prueba con otra búsqueda o cambia el filtro."
            action={{ label: "Limpiar filtros", onClick: () => { setSearch(""); setFilters({}); } }}
          />
        )}

        {groups ? groups.map((group) => (
          <section key={group.id} aria-label={group.label} className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">{group.label} <span className="font-normal tabular-nums">{group.rows.length}</span></h2>
            <div className={container}>{group.rows.map(renderRow)}</div>
          </section>
        )) : (
          <>
            <div className={container}>{paged.pageItems.map(renderRow)}</div>
            <ListPager {...paged} />
          </>
        )}
      </div>

      <NewModuleDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        token={token}
        creating={createMutation.isPending}
        onCreate={(payload) => createMutation.mutate(payload)}
      />

      <UploadModuleSheet
        open={importOpen}
        onOpenChange={setImportOpen}
        onSuccess={() => {
          runly.modules.sync(token, { autoRepair: true }).catch(() => {});
          queryClient.invalidateQueries({ queryKey: ["module-builder-projects"] });
          queryClient.invalidateQueries({ queryKey: ["modules"] });
        }}
      />

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        onOpenChange={(open) => !open && setConfirmDelete(null)}
        title="Eliminar aplicación"
        description={`Se eliminará el borrador "${confirmDelete?.definition?.name || confirmDelete?.name}". Esta acción no se puede deshacer.`}
        confirmLabel="Eliminar"
        loading={deleteMutation.isPending}
        onConfirm={() => deleteMutation.mutate(confirmDelete.id)}
      />
    </BuilderScope>
  );
}
