// Visual page designer (lazy). Canvas = the same RunlyPage the published module renders, over
// synthetic data and without mutations; palette and inspector come from the engine's component registry.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Badge, EmptyState } from "@runly/ui";
import { RunlyPage, DEVICE_WIDTHS } from "@runly/ui";
import { PAGE_COMPONENTS, pagePathParams } from "@runly/module-engine/browser";
import { validateModuleDefinition } from "@runly/module-compiler/browser";
import { AlertTriangle, Eye, Monitor, Pencil, Redo2, Smartphone, Tablet, Undo2 } from "lucide-react";
import { PageInspector } from "./PageInspector";
import { createHistory, createNode, dropTarget, duplicateNode, findNode, insertNode, patchNode, pushHistory, redoHistory, removeNode, shiftNode, syntheticPageData, undoHistory } from "../../../lib/pageDesignerState";

const CATEGORY = { layout: "Estructura", content: "Contenido", data: "Datos", action: "Acciones" };
const DEVICES = [["desktop", "Escritorio", Monitor], ["tablet", "Tablet", Tablet], ["mobile", "Móvil", Smartphone]];

function Tree({ nodes, selectedId, onSelect, depth = 0 }) {
  return (
    <ul className="space-y-0.5">
      {nodes.map((node) => (
        <li key={node.id}>
          <button type="button" onClick={() => onSelect(node.id)} style={{ paddingLeft: 8 + depth * 14 }} className={`flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left text-sm ${node.id === selectedId ? "bg-[hsl(var(--accent))] font-medium" : "hover:bg-[hsl(var(--accent))]/60"}`}>
            <span className="truncate">{PAGE_COMPONENTS[node.type]?.label ?? node.type}</span><span className="truncate text-xs text-[hsl(var(--muted-foreground))]">{node.id}</span>
          </button>
          {node.children?.length ? <Tree nodes={node.children} selectedId={selectedId} onSelect={onSelect} depth={depth + 1} /> : null}
        </li>
      ))}
    </ul>
  );
}

export default function PageDesigner({ definition, view, viewIndex, pages, onChangeRoot, projectKey, readOnly, queryPage }) {
  const [history, setHistory] = useState(() => createHistory(view.schema?.root ?? []));
  const [selectedId, setSelectedId] = useState(null);
  const [device, setDevice] = useState("desktop");
  const [mode, setMode] = useState("edit");
  const [side, setSide] = useState("components");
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
    if (!(event.ctrlKey || event.metaKey) || /input|textarea|select/i.test(event.target.tagName)) return;
    if (event.key === "z") { event.preventDefault(); event.shiftKey ? redo() : undo(); } else if (event.key === "y") { event.preventDefault(); redo(); }
  };

  const add = (type) => {
    const entityKey = findNode(root, selectedId)?.node?.source?.entity ?? definition.entities[0]?.key;
    const target = dropTarget(root, selectedId, type);
    if (!target) return;
    const node = createNode(root, type, entityKey);
    commit(insertNode(root, node, target.parentId, target.index));
    setSelectedId(node.id);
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
    <div className="space-y-3" onKeyDown={onKey}>
      <div className="flex flex-wrap items-center justify-between gap-2">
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

      <div className="grid gap-3 lg:grid-cols-[16rem_minmax(0,1fr)_20rem]">
        <aside className="rounded-xl border border-[hsl(var(--border))] lg:max-h-[70vh] lg:overflow-y-auto">
          <div className="flex border-b border-[hsl(var(--border))]">
            {[["components", "Componentes"], ["tree", "Árbol"]].map(([key, label]) => <button key={key} type="button" onClick={() => setSide(key)} className={`flex-1 px-3 py-2 text-sm ${side === key ? "border-b-2 border-[hsl(var(--primary))] font-medium" : "text-[hsl(var(--muted-foreground))]"}`}>{label}</button>)}
          </div>
          <div className="p-2">
            {side === "components" ? Object.entries(CATEGORY).map(([category, title]) => (
              <div key={category} className="mb-3">
                <p className="px-1 pb-1 text-xs font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">{title}</p>
                <div className="grid grid-cols-2 gap-1">{Object.entries(PAGE_COMPONENTS).filter(([, spec]) => spec.category === category).map(([type, spec]) => {
                  const target = dropTarget(root, selectedId, type);
                  return <Button key={type} type="button" size="sm" variant="outline" disabled={readOnly || !target} title={target ? `Insertar ${spec.label}` : "No cabe en la selección actual"} className="h-auto justify-start whitespace-normal py-2 text-left" onClick={() => add(type)}>{spec.label}</Button>;
                })}</div>
              </div>
            )) : root.length ? <Tree nodes={root} selectedId={selectedId} onSelect={setSelectedId} /> : <p className="p-2 text-sm text-[hsl(var(--muted-foreground))]">Aún no hay componentes.</p>}
          </div>
        </aside>

        <div className="min-w-0 overflow-x-auto rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--muted))]/40 p-3">
          <div className="mx-auto rounded-lg bg-[hsl(var(--background))] shadow-sm" style={{ width: "100%", maxWidth: DEVICE_WIDTHS[device] }} data-testid="page-canvas" data-device={device}>
            {root.length || !designing ? <RunlyPage blueprint={blueprint} moduleKey={projectKey ?? definition.key} companyId="preview" params={Object.fromEntries(params.map((p) => [p, ""]))} device={device} designing={designing} selectedId={selectedId} onSelect={setSelectedId} previewData={previewData} pagePaths={pagePaths} queryPage={queryPage} />
              : <EmptyState title="Página vacía" description="Inserta un componente desde la paleta para empezar." />}
          </div>
        </div>

        <aside className="rounded-xl border border-[hsl(var(--border))] lg:max-h-[70vh] lg:overflow-y-auto">
          <PageInspector node={selected} definition={definition} pages={pages} params={params} disabled={readOnly}
            onPatch={(patch) => commit(patchNode(root, selectedId, patch), `${selectedId}:${JSON.stringify(Object.keys(patch.props ?? patch.source ?? patch.visible ?? {}))}`)}
            onDuplicate={() => { const out = duplicateNode(root, selectedId); commit(out.root); setSelectedId(out.id); }}
            onRemove={() => { commit(removeNode(root, selectedId)); setSelectedId(null); }}
            onShift={(delta) => commit(shiftNode(root, selectedId, delta))} />
        </aside>
      </div>

      {problems.length ? (
        <ul className="space-y-1 rounded-xl border border-red-300/60 bg-red-50/50 p-3 text-sm text-red-700" aria-label="Problemas de la página">
          {problems.slice(0, 8).map((problem, i) => <li key={i}>{problem.message}</li>)}
          {problems.length > 8 ? <li>y {problems.length - 8} más…</li> : null}
        </ul>
      ) : null}
    </div>
  );
}
