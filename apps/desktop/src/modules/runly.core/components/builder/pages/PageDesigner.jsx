// Visual page designer (lazy). Canvas = the same RunlyPage the published module renders, over
// synthetic data and without mutations; palette and inspector come from the engine's component registry.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Badge, EmptyState } from "@runly/ui";
import { RunlyPage, DEVICE_WIDTHS } from "@runly/ui";
import { PAGE_COMPONENTS, pagePathParams } from "@runly/module-engine/browser";
import { validateModuleDefinition } from "@runly/module-compiler/browser";
import { AlertTriangle, ClipboardPaste, Copy, Eye, Group, Monitor, Pencil, Redo2, Smartphone, Tablet, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { PageInspector } from "./PageInspector";
import { createHistory, createNode, dropTarget, duplicateNode, findNode, insertNode, moveNode, patchNode, pasteNode, pushHistory, redoHistory, removeNode, shiftNode, syntheticPageData, undoHistory, wrapNodes } from "../../../lib/pageDesignerState";
import { DesignerDnd, PaletteItem, TreeList } from "./PageTreeDnd";

const CATEGORY = { layout: "Estructura", content: "Contenido", data: "Datos", action: "Acciones" };
const DEVICES = [["desktop", "Escritorio", Monitor], ["tablet", "Tablet", Tablet], ["mobile", "Móvil", Smartphone]];

const CLIP_KEY = "runly-page-clipboard";
const readClipboard = () => { try { const v = JSON.parse(window.localStorage.getItem(CLIP_KEY) ?? "null"); return Array.isArray(v) ? v : []; } catch { return []; } };
const writeClipboard = (nodes) => { try { window.localStorage.setItem(CLIP_KEY, JSON.stringify(nodes)); } catch { /* storage unavailable: copy stays in this tab only */ } };

// `fill`: Workspace mode. The designer takes the whole area, every pane scrolls on its own and,
// below lg, only one pane (components, canvas or properties) shows at a time.
export default function PageDesigner({ definition, view, viewIndex, pages, onChangeRoot, projectKey, readOnly, queryPage, fill = false }) {
  const [pane, setPane] = useState("canvas");
  // Workspace mode: the canvas keeps the real device width and is scaled down to the pane (CSS zoom), so
  // desktop and tablet previews lay out at their true breakpoints instead of at the pane width.
  const [paneWidth, setPaneWidth] = useState(0);
  const paneRef = useRef(null);
  useEffect(() => {
    const el = paneRef.current;
    if (!fill || !el || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => setPaneWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, [fill]);
  const [history, setHistory] = useState(() => createHistory(view.schema?.root ?? []));
  const [selectedId, setSelectedId] = useState(null);
  const [extraIds, setExtraIds] = useState([]); // multi-selection (ctrl/shift-click in the tree) besides selectedId
  const [device, setDevice] = useState("desktop");
  const [mode, setMode] = useState("edit");
    const root = history.present;
  const lastEmitted = useRef(root);
  const params = useMemo(() => [...new Set([...(view.schema?.params ?? []).map((p) => p.name), ...pagePathParams(view.schema?.path)])], [view.schema?.params, view.schema?.path]);

  // Another source changed the page (import, MCP, other tab): take it as the new baseline.
  useEffect(() => { if (view.schema?.root !== lastEmitted.current) { lastEmitted.current = view.schema?.root ?? []; setHistory(createHistory(lastEmitted.current)); setSelectedId(null); } }, [view.key, view.schema?.root]);

  const commit = useCallback((next, mergeKey) => {
    if (readOnly) return;
    setHistory((h) => { const out = pushHistory(h, next, mergeKey); lastEmitted.current = out.present; return out; });
  }, [readOnly]);
  useEffect(() => { if (lastEmitted.current !== view.schema?.root) onChangeRoot(lastEmitted.current); }, [history.present]); // eslint-disable-line react-hooks/exhaustive-deps

  const undo = () => setHistory((h) => { const out = undoHistory(h); lastEmitted.current = out.present; return out; });
  const redo = () => setHistory((h) => { const out = redoHistory(h); lastEmitted.current = out.present; return out; });
  const onKey = (event) => {
    if (/input|textarea|select/i.test(event.target.tagName) || readOnly) return;
    if (event.key === "Delete" && selectedIds.size) { event.preventDefault(); removeSelected(); return; }
    if (!(event.ctrlKey || event.metaKey)) return;
    if (event.key === "z") { event.preventDefault(); event.shiftKey ? redo() : undo(); } else if (event.key === "y") { event.preventDefault(); redo(); }
    else if (event.key === "c") { event.preventDefault(); copySelected(); }
    else if (event.key === "v") { event.preventDefault(); pasteClipboard(); }
    else if (event.key === "d") { event.preventDefault(); duplicateSelected(); }
  };

  const add = (type) => {
    const entityKey = findNode(root, selectedId)?.node?.source?.entity ?? definition.entities[0]?.key;
    const target = dropTarget(root, selectedId, type);
    if (!target) return;
    const node = createNode(root, type, entityKey);
    commit(insertNode(root, node, target.parentId, target.index));
    setSelectedId(node.id);
  };

  const selectedIds = useMemo(() => new Set([...(selectedId ? [selectedId] : []), ...extraIds]), [selectedId, extraIds]);
  const select = (id, { toggle = false } = {}) => {
    if (!toggle) { setSelectedId(id); setExtraIds([]); return; }
    if (id === selectedId) { setSelectedId(extraIds[0] ?? null); setExtraIds(extraIds.slice(1)); return; }
    setExtraIds(extraIds.includes(id) ? extraIds.filter((x) => x !== id) : [...extraIds, id]);
  };
  const clearSelection = () => { setSelectedId(null); setExtraIds([]); };
  const topLevelSelected = () => [...selectedIds].filter((id) => !findNode(root, id)?.parent || !selectedIds.has(findNode(root, id).parent.id));

  const onDropNew = (type, target) => {
    const node = createNode(root, type, findNode(root, selectedId)?.node?.source?.entity ?? definition.entities[0]?.key);
    const next = insertNode(root, node, target.parentId, target.index);
    if (next === root) { toast.error("Ese componente no cabe en ese lugar."); return; }
    commit(next); select(node.id);
  };
  const onMove = (id, target) => {
    const next = moveNode(root, id, target.parentId, target.index);
    if (next === root) { toast.error("Destino no válido para ese componente."); return; }
    commit(next);
  };
  const copySelected = () => {
    const nodes = topLevelSelected().map((id) => findNode(root, id)?.node).filter(Boolean);
    if (!nodes.length) return;
    writeClipboard(nodes); toast.success(nodes.length === 1 ? "Componente copiado." : `${nodes.length} componentes copiados.`);
  };
  const pasteClipboard = () => {
    let next = root, last = null;
    for (const snapshot of readClipboard()) { const out = pasteNode(next, snapshot, last ?? selectedId); if (!out.id) { toast.error("No se pudo pegar aquí: el destino no admite ese componente."); break; } next = out.root; last = out.id; }
    if (next !== root) { commit(next); select(last); }
  };
  const duplicateSelected = () => {
    let next = root, last = null;
    for (const id of topLevelSelected()) { const out = duplicateNode(next, id); if (out.id) { next = out.root; last = out.id; } }
    if (next !== root) { commit(next); select(last); }
  };
  const removeSelected = () => { let next = root; for (const id of topLevelSelected()) next = removeNode(next, id); commit(next); clearSelection(); };
  const groupSelected = () => {
    const out = wrapNodes(root, topLevelSelected(), "section");
    if (!out.id) { toast.error("Solo se pueden agrupar componentes hermanos que quepan en una sección."); return; }
    commit(out.root); select(out.id);
  };

  const selected = selectedId ? findNode(root, selectedId)?.node : null;
  const problems = useMemo(() => {
    try { return validateModuleDefinition({ ...definition, views: definition.views.map((v) => (v.key === view.key ? { ...v, schema: { ...v.schema, root } } : v)) }).errors.filter((e) => e.path?.startsWith(`views[${viewIndex}]`)); } catch { return []; }
  }, [definition, root, view.key, view.schema?.path, viewIndex]);
  const previewData = useMemo(() => syntheticPageData(root, definition.entities), [root, definition.entities]);
  const blueprint = useMemo(() => ({ key: view.key, schema: { ...view.schema, root } }), [view.key, view.schema, root]);
  const pagePaths = useMemo(() => new Map(pages.map((p) => [p.key, p.schema?.path])), [pages]);
  const designing = mode === "edit";

  return (
    <div className={fill ? "flex min-h-0 flex-1 flex-col gap-2" : "space-y-3"} onKeyDown={onKey}>
      <div className={`flex flex-wrap items-center justify-between gap-2 ${fill ? "px-3 pt-2" : ""}`}>
        <div className="flex items-center gap-1">
          <Button type="button" size="sm" variant="outline" onClick={undo} disabled={!history.past.length || readOnly}><Undo2 className="mr-1 h-4 w-4" />Deshacer</Button>
          <Button type="button" size="sm" variant="outline" onClick={redo} disabled={!history.future.length || readOnly}><Redo2 className="mr-1 h-4 w-4" />Rehacer</Button>
        </div>
        <div className="flex items-center gap-1" role="group" aria-label="Dispositivo">
          {DEVICES.map(([key, label, Icon]) => <Button key={key} type="button" size="sm" variant={device === key ? "default" : "outline"} aria-pressed={device === key} onClick={() => setDevice(key)}><Icon className="mr-1 h-4 w-4" />{label}</Button>)}
        </div>
        <div className="flex items-center gap-1">
          <Button type="button" size="sm" variant={designing ? "default" : "outline"} onClick={() => setMode("edit")}><Pencil className="mr-1 h-4 w-4" />Editar</Button>
          <Button type="button" size="sm" variant={!designing ? "default" : "outline"} onClick={() => setMode("preview")}><Eye className="mr-1 h-4 w-4" />Vista previa</Button>
          {problems.length ? <Badge variant="destructive"><AlertTriangle className="mr-1 h-3 w-3" />{problems.length}</Badge> : <Badge variant="secondary">Sin problemas</Badge>}
        </div>
      </div>

      {fill && (
        <div className="flex gap-1 px-3 lg:hidden" role="group" aria-label="Panel del diseñador">
          {[["components", "Componentes"], ["canvas", "Lienzo"], ["props", "Propiedades"]].map(([id, label]) => (
            <Button key={id} type="button" size="sm" variant={pane === id ? "default" : "outline"} aria-pressed={pane === id} className="flex-1 [@media(pointer:coarse)]:min-h-11" onClick={() => setPane(id)}>{label}</Button>
          ))}
        </div>
      )}

      <DesignerDnd root={root} disabled={readOnly} onDropNew={onDropNew} onMove={onMove}>
      <div className={fill ? "grid min-h-0 flex-1 lg:grid-cols-[16rem_minmax(0,1fr)_22rem]" : "grid gap-3 lg:grid-cols-[16rem_minmax(0,1fr)_20rem]"}>
        <aside className={fill ? `${pane === "components" ? "flex" : "hidden"} min-h-0 flex-col border-y border-[hsl(var(--border))] bg-[hsl(var(--card))] lg:flex lg:border-y-0 lg:border-r` : "flex flex-col rounded-xl border border-[hsl(var(--border))] lg:max-h-[70vh]"}>
          <section className="max-h-[22rem] overflow-y-auto border-b border-[hsl(var(--border))] p-2" aria-label="Componentes">
            <h3 className="px-1 pb-2 text-sm font-semibold">Componentes</h3>
            {Object.entries(CATEGORY).map(([category, title]) => (
              <div key={category} className="mb-3">
                <p className="px-1 pb-1 text-xs font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">{title}</p>
                <div className="grid grid-cols-2 gap-1">{Object.entries(PAGE_COMPONENTS).filter(([, spec]) => spec.category === category).map(([type, spec]) => (
                  <PaletteItem key={type} type={type} label={spec.label} disabled={readOnly || !dropTarget(root, selectedId, type)} onAdd={() => add(type)} />
                ))}</div>
              </div>
            ))}
          </section>
          <section className="min-h-0 flex-1 overflow-y-auto p-2" aria-label="Árbol">
            <h3 className="px-1 pb-2 text-sm font-semibold">Árbol</h3>
            {selectedIds.size > 0 && !readOnly ? (
              <div className="mb-2 flex flex-wrap gap-1" role="toolbar" aria-label="Acciones sobre la selección">
                <Button type="button" size="sm" variant="outline" onClick={copySelected}><Copy className="mr-1 h-3.5 w-3.5" />Copiar</Button>
                <Button type="button" size="sm" variant="outline" onClick={duplicateSelected}>Duplicar</Button>
                {selectedIds.size > 1 ? <Button type="button" size="sm" variant="outline" onClick={groupSelected}><Group className="mr-1 h-3.5 w-3.5" />Agrupar</Button> : null}
                <Button type="button" size="sm" variant="ghost" className="text-red-600" onClick={removeSelected}><Trash2 className="mr-1 h-3.5 w-3.5" />Eliminar{selectedIds.size > 1 ? ` (${selectedIds.size})` : ""}</Button>
              </div>
            ) : null}
            {!readOnly && readClipboard().length ? <Button type="button" size="sm" variant="outline" className="mb-2" onClick={pasteClipboard}><ClipboardPaste className="mr-1 h-3.5 w-3.5" />Pegar</Button> : null}
            {root.length ? <TreeList nodes={root} root selectedIds={selectedIds} onSelect={select} /> : <p className="p-2 text-sm text-[hsl(var(--muted-foreground))]">Aún no hay componentes. Arrastra uno desde la paleta.</p>}
            <p className="mt-2 px-1 text-xs text-[hsl(var(--muted-foreground))]">Arrastra para mover; Ctrl/Mayús + clic para seleccionar varios; Ctrl+C, Ctrl+V, Ctrl+D y Supr también funcionan.</p>
          </section>
        </aside>

        <div ref={paneRef} className={fill ? `${pane === "canvas" ? "block" : "hidden"} min-h-0 min-w-0 overflow-auto bg-[hsl(var(--muted))]/40 p-3 pb-24 lg:block` : "min-w-0 overflow-x-auto rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--muted))]/40 p-3"}>
          <div className="mx-auto rounded-lg bg-[hsl(var(--background))] shadow-sm" style={fill ? { width: DEVICE_WIDTHS[device], maxWidth: "none", zoom: paneWidth ? Math.min(1, (paneWidth - 24) / DEVICE_WIDTHS[device]) : 1 } : { width: "100%", maxWidth: DEVICE_WIDTHS[device] }} data-testid="page-canvas" data-device={device}>
            {root.length || !designing ? <RunlyPage blueprint={blueprint} moduleKey={projectKey ?? definition.key} companyId="preview" params={Object.fromEntries(params.map((p) => [p, ""]))} device={device} designing={designing} selectedId={selectedId} onSelect={(id) => select(id)} previewData={previewData} pagePaths={pagePaths} queryPage={queryPage} />
              : <EmptyState title="Página vacía" description="Inserta un componente desde la paleta para empezar." />}
          </div>
        </div>

        <aside className={fill ? `${pane === "props" ? "block" : "hidden"} min-h-0 overflow-y-auto border-y border-[hsl(var(--border))] bg-[hsl(var(--card))] pb-24 pr-12 lg:block lg:border-y-0 lg:border-l lg:pr-12` : "rounded-xl border border-[hsl(var(--border))] lg:max-h-[70vh] lg:overflow-y-auto"}>
          <PageInspector node={selected} definition={definition} pages={pages} params={params} disabled={readOnly}
            onPatch={(patch) => commit(patchNode(root, selectedId, patch), `${selectedId}:${JSON.stringify(Object.keys(patch.props ?? patch.source ?? patch.visible ?? {}))}`)}
            onDuplicate={() => { const out = duplicateNode(root, selectedId); commit(out.root); setSelectedId(out.id); }}
            onRemove={() => { commit(removeNode(root, selectedId)); clearSelection(); }}
            onShift={(delta) => commit(shiftNode(root, selectedId, delta))} />
        </aside>
      </div>
      </DesignerDnd>

      {problems.length ? (
        <ul className="space-y-1 rounded-xl border border-red-300/60 bg-red-50/50 p-3 text-sm text-red-700" aria-label="Problemas de la página">
          {problems.slice(0, 8).map((problem, i) => <li key={i}>{problem.message}</li>)}
          {problems.length > 8 ? <li>y {problems.length - 8} más…</li> : null}
        </ul>
      ) : null}
    </div>
  );
}
