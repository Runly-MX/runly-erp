// Builder workspace — navigation map. Section ids are the ids of the former
// editor tabs ("data", "views", ...), so diagnostics (builderDiagnostics.js) and
// every existing deep link keep working; "overview" and "actions" are new views
// derived from the same definition. URL: ?section=<id>&item=<key>.
import { Blocks, Database, FormInput, GitBranch, LayoutDashboard, LayoutGrid, Link2, Menu, PanelsTopLeft, Plug, Settings2, ShieldCheck, Table2, Workflow, Zap } from "lucide-react";

export const DEFAULT_SECTION = "overview";

export const SECTION_GROUPS = [
  { id: "app", label: "Aplicación", sections: [
    { id: "overview", label: "Resumen", icon: LayoutDashboard, hint: "Estado de la aplicación y accesos directos." },
    { id: "general", label: "Configuración general", icon: Settings2, hint: "Identidad, apariencia y modo de edición." },
  ] },
  { id: "design", label: "Diseño", sections: [
    { id: "data", label: "Modelos de datos", icon: Database, hint: "Entidades, campos, relaciones y reglas de datos." },
    { id: "forms", label: "Formularios", icon: FormInput, hint: "Cómo se captura y se ve cada entidad: pestañas, secciones, columnas y reglas de visibilidad." },
    { id: "lists", label: "Listas", icon: Table2, hint: "Cómo se ve la lista de cada entidad: columnas, tarjetas, contadores, carpetas y avisos." },
    { id: "views", label: "Vistas", icon: LayoutGrid, hint: "Tableros, tarjetas, tableros kanban y paneles de indicadores." },
    { id: "pages", label: "Páginas", icon: PanelsTopLeft, hint: "Pantallas compuestas con tablas, indicadores, gráficos y botones." },
    { id: "navigation", label: "Navegación", icon: Menu, hint: "Menú de la aplicación." },
  ] },
  { id: "logic", label: "Lógica", sections: [
    { id: "actions", label: "Acciones", icon: Zap, hint: "Botones de negocio de cada entidad." },
    { id: "automations", label: "Automatizaciones", icon: Workflow, hint: "Flujos que reaccionan a eventos." },
    { id: "connections", label: "Conexiones", icon: Plug, hint: "Enlaces con módulos del sistema." },
  ] },
  { id: "admin", label: "Administración", sections: [
    { id: "permissions", label: "Permisos", icon: ShieldCheck, hint: "Permisos que define la aplicación." },
    { id: "public", label: "Enlaces públicos", icon: Link2, hint: "Fichas y formularios sin inicio de sesión." },
  ] },
  { id: "release", label: "Publicación", sections: [
    { id: "versions", label: "Versiones y publicación", icon: GitBranch, hint: "Historial, comparación y restauración de versiones." },
  ] },
];

export const SECTIONS = SECTION_GROUPS.flatMap((group) => group.sections.map((section) => ({ ...section, group: group.id, groupLabel: group.label })));
const BY_ID = new Map(SECTIONS.map((section) => [section.id, section]));

export const BUILDER_ICON = Blocks;

export function sectionById(id) {
  return BY_ID.get(id) ?? BY_ID.get(DEFAULT_SECTION);
}

// Reads ?section=&item= (also accepts the legacy ?tab= some links may carry).
export function parseWorkspaceLocation(search) {
  const params = new URLSearchParams(search ?? "");
  const raw = params.get("section") ?? params.get("tab");
  return { section: BY_ID.has(raw) ? raw : DEFAULT_SECTION, item: params.get("item") || null };
}

// Keeps unrelated params; drops item when it is null.
export function workspaceSearch(currentSearch, section, item = null) {
  const params = new URLSearchParams(currentSearch ?? "");
  params.delete("tab");
  params.set("section", section);
  if (item) params.set("item", item); else params.delete("item");
  return `?${params.toString()}`;
}

// Item counts shown next to the nav rows, read from the definition (no extra state).
export function sectionCounts(definition) {
  const entities = definition?.entities ?? [];
  const views = definition?.views ?? [];
  return {
    data: entities.length,
    forms: entities.filter((entity) => entity.layout).length,
    lists: entities.filter((entity) => entity.list).length,
    views: views.filter((view) => !view.generated && view.kind !== "COMPOSED").length,
    pages: views.filter((view) => view.kind === "COMPOSED").length,
    navigation: (definition?.navigation ?? []).length,
    actions: entities.reduce((total, entity) => total + (entity.actions ?? []).length, 0),
    automations: (definition?.automations ?? []).length,
    connections: (definition?.connections ?? []).length,
    permissions: (definition?.permissions ?? []).length,
    public: (definition?.publicLinks ?? []).length,
  };
}
