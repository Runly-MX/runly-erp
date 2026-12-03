// Module Builder — Páginas tab. The designer itself is a separate chunk loaded when the tab opens.
import { lazy, Suspense, useState } from "react";
import { Button, ConfirmDialog, EmptyState, SelectField, TextField, Skeleton } from "@runly/ui";
import { ChevronDown, PanelsTopLeft, Plus, Trash2 } from "lucide-react";
import { moduleSlug } from "../../../lib/builderHelpers";

const PageDesigner = lazy(() => import("./PageDesigner"));

const SLUG = /^[a-z][a-z0-9-]*(?:\/:[a-z][a-zA-Z0-9]*)*$/;
const toSlug = (text) => String(text).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "pagina";

function newPage(definition) {
  const views = definition.views ?? [];
  const slug = moduleSlug(definition.key);
  for (let n = 1; ; n += 1) {
    const leaf = n === 1 ? "pagina" : `pagina-${n}`;
    const key = `${slug}.${leaf.replace(/-/g, "_")}`;
    if (!views.some((v) => v.key === key)) return { key, kind: "COMPOSED", version: "0.1.0", generated: false, schema: { title: n === 1 ? "Nueva página" : `Nueva página ${n}`, path: `/app/m/${definition.key}/${leaf}`, layout: { maxWidth: "xl" }, root: [] } };
  }
}

// Workspace section: the page designer fills the area (full bleed); title, address and permission
// sit in a collapsible strip so the canvas keeps the room.
export function PagesTab({ definition, onChange, readOnly, queryPage, initialKey = null, onSelectPage }) {
  const pages = (definition.views ?? []).filter((v) => v.kind === "COMPOSED");
  const [selectedKey, setSelectedKey] = useState(pages.some((p) => p.key === initialKey) ? initialKey : pages[0]?.key ?? null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showProps, setShowProps] = useState(false);
  const view = pages.find((p) => p.key === selectedKey) ?? pages[0] ?? null;
  const choose = (key) => { setSelectedKey(key); onSelectPage?.(key); };
  const viewIndex = view ? definition.views.findIndex((v) => v.key === view.key) : -1;
  const patchView = (patch) => onChange({ ...definition, views: definition.views.map((v) => (v.key === view.key ? { ...v, schema: { ...v.schema, ...patch } } : v)) });
  const prefix = `/app/m/${definition.key}/`;
  const slugOf = (path) => String(path ?? "").slice(prefix.length);

  const add = () => { const page = newPage(definition); onChange({ ...definition, views: [...(definition.views ?? []), page] }); choose(page.key); };
  const remove = () => {
    const navigation = (definition.navigation ?? []).filter((item) => item.page !== view.key);
    onChange({ ...definition, views: definition.views.filter((v) => v.key !== view.key), navigation });
    setSelectedKey(null); setConfirmDelete(false);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-end gap-2 border-b border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 py-2">
        {pages.length ? <div className="min-w-56 flex-1"><SelectField label={<span className="sr-only">Página</span>} icon={PanelsTopLeft} options={pages.map((p) => ({ value: p.key, label: p.schema?.title ?? p.key }))} value={view?.key ?? ""} onValueChange={choose} /></div> : null}
        {!readOnly ? <Button type="button" variant="outline" onClick={add}><Plus className="mr-1 h-4 w-4" />Nueva página</Button> : null}
        {view && !readOnly ? <Button type="button" variant="ghost" className="text-red-600" onClick={() => setConfirmDelete(true)}><Trash2 className="mr-1 h-4 w-4" />Eliminar</Button> : null}
      </div>

      {!view ? <div className="p-6"><EmptyState icon={PanelsTopLeft} title="Aún no hay páginas" description="Diseña pantallas con tablas, indicadores, gráficos, formularios y botones de acción, y agrégalas al menú del módulo." /></div> : (
        <>
          <div className="flex items-center gap-2 border-b border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 py-1.5 text-sm">
            <Button type="button" size="sm" variant="ghost" aria-expanded={showProps} onClick={() => setShowProps((v) => !v)}><ChevronDown className={`mr-1 h-4 w-4 transition-transform ${showProps ? "rotate-180" : ""}`} />Propiedades de la página</Button>
            <span className="min-w-0 truncate font-mono text-xs text-[hsl(var(--muted-foreground))]">{view.schema?.path}</span>
            {SLUG.test(slugOf(view.schema?.path)) ? null : <span className="text-xs text-red-600">Dirección no válida</span>}
          </div>
          {showProps && <div className="grid gap-3 border-b border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3 md:grid-cols-3">
            <TextField label="Título" value={view.schema?.title ?? ""} disabled={readOnly} onChange={(e) => patchView({ title: e.target.value })} />
            <TextField label="Dirección" description={`${prefix}…  Usa «/:nombre» para recibir un parámetro (ej. activo/:id).`} value={slugOf(view.schema?.path)} disabled={readOnly}
              error={SLUG.test(slugOf(view.schema?.path)) ? undefined : "Solo minúsculas, números y guiones; parámetros como /:id"}
              onChange={(e) => patchView({ path: `${prefix}${e.target.value.split("/").map((part) => (part.startsWith(":") ? part : toSlug(part))).join("/")}` })} />
            <SelectField label="Permiso para verla" options={[{ value: "", label: "Lectura de la primera entidad" }, ...(definition.permissions ?? []).map((p) => ({ value: p.key, label: p.name ?? p.key }))]} value={view.schema?.permissionKey ?? ""} disabled={readOnly} onValueChange={(v) => patchView({ permissionKey: v || undefined })} />
          </div>}
          <Suspense fallback={<Skeleton className="m-3 h-96" />}>
            <PageDesigner fill key={view.key} definition={definition} view={view} viewIndex={viewIndex} pages={pages} readOnly={readOnly} projectKey={definition.key} queryPage={queryPage}
              onChangeRoot={(root) => patchView({ root })} />
          </Suspense>
        </>
      )}
      <ConfirmDialog open={confirmDelete} onOpenChange={setConfirmDelete} title="Eliminar página" description="La página y su entrada en el menú se quitarán del borrador." confirmLabel="Eliminar" onConfirm={remove} />
    </div>
  );
}
