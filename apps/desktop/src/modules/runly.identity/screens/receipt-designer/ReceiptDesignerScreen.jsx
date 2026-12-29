import { useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ActionMenu, Badge, Button, ConfirmDialog, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, ErrorState, LoadingState, PageHeader, SegmentedControl, TextField } from "@runly/ui";
import { Archive, Copy, Download, Redo2, Rocket, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { newBlock } from "@runly/local-identity";
import { useAuth } from "../../../../auth/AuthProvider";
import { useActiveCompany } from "../../../../company/ActiveCompanyProvider";
import { runly } from "../../../../lib/runly";
import { DOC_LABELS, STATUS, downloadJson, historyReducer, isProtected, usePermissions, validate } from "./designerShared.js";
import { BASE } from "./ReceiptDesignsScreen.jsx";
import BlockLibrary from "./BlockLibrary.jsx";
import BlockList from "./BlockList.jsx";
import BlockInspector from "./BlockInspector.jsx";
import PreviewPanel from "./PreviewPanel.jsx";
import { useAirflow } from "../../../../shell/pos/useAirflow.js";
import { useTuckFloatingChat } from '../../../../stores/shellLayout.js';

// F05-B Ticket Designer. A vertical document of blocks from a closed catalog: add from the library, drag or use the
// keyboard to reorder, edit properties in the inspector, preview with the printers' own layout, save the draft and
// publish an immutable version. Amounts, folios, taxes and payments are never editable: they come from each sale.
export default function ReceiptDesignerScreen() {
  useTuckFloatingChat();
  useAirflow();
  // Mounted by ModuleOutlet under the "*" route (.../comprobante/disenos/<id>): there is no :id param.
  const id = String(useParams()["*"] ?? "").split("/").filter(Boolean).at(-1);
  const { session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const can = usePermissions();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [hist, dispatch] = useReducer(historyReducer, { past: [], present: null, future: [] });
  const [selected, setSelected] = useState(null);
  const [meta, setMeta] = useState({ name: "", description: "" });
  const [tab, setTab] = useState("document");
  // rc.4: on a medium-width area (1366 px with the side menu) Bloques and Documento share one column.
  const [pair, setPair] = useState("document");
  const [publishing, setPublishing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const query = useQuery({ queryKey: ["receipt-template", id], queryFn: () => runly.posCommercial.getReceiptTemplate(id, token), enabled: Boolean(token && activeCompanyId && id) });
  const profileQuery = useQuery({ queryKey: ["pos-commercial", "receipt-profile", activeCompanyId], queryFn: () => runly.posCommercial.getReceiptProfile(token), enabled: Boolean(token && activeCompanyId && can("pos.admin.read")) });
  const tpl = query.data?.data;
  const body = hist.present;
  const editable = can("pos.receiptDesign.edit") && tpl?.status !== "ARCHIVED";
  useEffect(() => { if (tpl) { dispatch({ type: "reset", body: tpl.draftBody }); setMeta({ name: tpl.name, description: tpl.description ?? "" }); } }, [tpl]);

  const validation = useMemo(() => validate(body), [body]);
  const dirty = Boolean(tpl && body) && (JSON.stringify(body) !== JSON.stringify(tpl.draftBody) || meta.name !== tpl.name || (meta.description || "") !== (tpl.description ?? ""));
  const setBody = useCallback((next) => dispatch({ type: "set", body: next }), []);
  const blocks = body?.blocks ?? [];
  const sel = blocks.find((b) => b.id === selected) ?? null;
  const update = (blk) => setBody({ ...body, blocks: blocks.map((b) => (b.id === blk.id ? blk : b)) });
  const add = (type) => {
    const blk = newBlock(type, blocks);
    const at = sel ? blocks.indexOf(sel) + 1 : blocks.length;
    setBody({ ...body, blocks: [...blocks.slice(0, at), blk, ...blocks.slice(at)] });
    setSelected(blk.id);
  };
  const remove = (blk) => { if (isProtected(blk.type)) return; setBody({ ...body, blocks: blocks.filter((b) => b.id !== blk.id) }); setSelected(null); };
  const duplicate = (blk) => {
    if (isProtected(blk.type)) return;
    const copy = { ...newBlock(blk.type, blocks), ...(blk.props ? { props: { ...blk.props } } : {}), ...(blk.when ? { when: blk.when } : {}) };
    const at = blocks.indexOf(blk) + 1;
    setBody({ ...body, blocks: [...blocks.slice(0, at), copy, ...blocks.slice(at)] });
    setSelected(copy.id);
  };
  const move = (blk, delta) => {
    const i = blocks.indexOf(blk), j = i + delta;
    if (j < 0 || j >= blocks.length) return;
    const next = [...blocks];
    [next[i], next[j]] = [next[j], next[i]];
    setBody({ ...body, blocks: next });
  };

  // Keyboard: undo/redo anywhere outside text inputs; Delete and Alt+arrows act on the selected block.
  useEffect(() => {
    const onKey = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable;
      if (!editable || typing) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); dispatch({ type: "undo" }); }
      else if (mod && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) { e.preventDefault(); dispatch({ type: "redo" }); }
      else if (sel && (e.key === "Delete" || e.key === "Backspace")) { e.preventDefault(); remove(sel); }
      else if (sel && e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); move(sel, e.key === "ArrowUp" ? -1 : 1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const save = useMutation({
    mutationFn: () => runly.posCommercial.updateReceiptTemplate(id, { draftBody: body, name: meta.name, description: meta.description, draftRevision: tpl.draftRevision }, token),
    onSuccess: (r) => { queryClient.setQueryData(["receipt-template", id], (old) => ({ ...old, data: { ...old.data, ...r.data } })); queryClient.invalidateQueries({ queryKey: ["receipt-templates"] }); toast.success("Borrador guardado."); },
    onError: (e) => toast.error(e?.message ?? "No se pudo guardar el borrador"),
  });
  const publish = useMutation({
    mutationFn: async () => {
      let revision = tpl.draftRevision;
      if (dirty) revision = (await runly.posCommercial.updateReceiptTemplate(id, { draftBody: body, name: meta.name, description: meta.description, draftRevision: revision }, token)).data.draftRevision;
      return runly.posCommercial.publishReceiptTemplate(id, { draftRevision: revision }, token);
    },
    onSuccess: (r) => { setPublishing(false); toast.success(`Versión V${r.data.published.version} publicada. Asígnala para que las cajas la usen.`); queryClient.invalidateQueries({ queryKey: ["receipt-template", id] }); queryClient.invalidateQueries({ queryKey: ["receipt-templates"] }); },
    onError: (e) => toast.error(e?.message ?? "No se pudo publicar"),
  });
  const duplicateTpl = useMutation({
    mutationFn: () => runly.posCommercial.createReceiptTemplate({ fromTemplateId: id }, token),
    onSuccess: (r) => { queryClient.invalidateQueries({ queryKey: ["receipt-templates"] }); navigate(`${BASE}/${r.data.id}`); },
    onError: (e) => toast.error(e?.message ?? "No se pudo duplicar"),
  });
  const archive = useMutation({
    mutationFn: () => runly.posCommercial.archiveReceiptTemplate(id, token),
    onSuccess: () => { setArchiving(false); queryClient.invalidateQueries({ queryKey: ["receipt-templates"] }); navigate(BASE); },
    onError: (e) => { setArchiving(false); toast.error(e?.message ?? "No se pudo archivar"); },
  });
  const exportTpl = async (version) => {
    try { downloadJson(tpl.name, (await runly.posCommercial.exportReceiptTemplate(id, version ? { version } : {}, token)).data); }
    catch (e) { toast.error(e?.message ?? "No se pudo exportar"); }
  };

  if (!can("pos.receiptDesign.view")) return <ErrorState title="Sin permiso" description="No tienes permiso para ver los diseños de comprobante." />;
  if (query.isError) return <ErrorState title="No se pudo cargar el diseño" description={query.error?.message ?? "Revisa tu conexión e inténtalo de nuevo."} onRetry={query.refetch} />;
  if (!tpl || !body) return <LoadingState message="Cargando diseño..." />;
  const [statusLabel, statusVariant] = STATUS[tpl.status] ?? [tpl.status, "outline"];
  const textError = sel ? validation.errors.find((e) => e.block === blocks.indexOf(sel) && e.code.startsWith("TEXT_"))?.message : null;
  const menu = [
    ...(can("pos.receiptDesign.create") ? [{ label: "Duplicar diseño", icon: Copy, onClick: () => duplicateTpl.mutate() }] : []),
    ...(can("pos.receiptDesign.export") ? [{ label: "Exportar borrador", icon: Download, onClick: () => exportTpl(null) }, ...(tpl.publishedVersion ? [{ label: `Exportar V${tpl.publishedVersion}`, icon: Download, onClick: () => exportTpl(tpl.publishedVersion) }] : [])] : []),
    ...(can("pos.receiptDesign.archive") && tpl.status !== "ARCHIVED" ? [{ label: "Archivar", icon: Archive, onClick: () => setArchiving(true) }] : []),
  ];
  const panel = (key, title, children) => (
    <section aria-label={title} className={`min-w-0 space-y-3 rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3 ${tab === key ? "" : "hidden"} ${key === "library" || key === "document" ? `${pair === key ? "@min-[60rem]:block" : "@min-[60rem]:hidden"} @min-[78rem]:block` : "@min-[60rem]:block"}`}>
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader title={meta.name || tpl.name} onBack={() => navigate(BASE)}
        description={<span className="flex flex-wrap items-center gap-2"><Badge variant={statusVariant}>{statusLabel}</Badge>{DOC_LABELS[tpl.documentType]} · {body.paper} mm · {tpl.publishedVersion ? `Publicada V${tpl.publishedVersion}` : "Sin publicar"}{dirty ? " · Cambios sin guardar" : ""}</span>}
        actions={<div className="flex flex-wrap items-center gap-2">
          {editable && <>
            <Button type="button" variant="ghost" size="icon" aria-label="Deshacer" title="Deshacer (Ctrl+Z)" disabled={!hist.past.length} onClick={() => dispatch({ type: "undo" })}><Undo2 className="h-4 w-4" aria-hidden="true" /></Button>
            <Button type="button" variant="ghost" size="icon" aria-label="Rehacer" title="Rehacer (Ctrl+Y)" disabled={!hist.future.length} onClick={() => dispatch({ type: "redo" })}><Redo2 className="h-4 w-4" aria-hidden="true" /></Button>
            <Button type="button" variant="outline" disabled={!dirty || !meta.name.trim()} loading={save.isPending} onClick={() => save.mutate()}>Guardar borrador</Button>
          </>}
          {can("pos.receiptDesign.publish") && tpl.status !== "ARCHIVED" && <Button type="button" onClick={() => setPublishing(true)} disabled={!validation.ok || !meta.name.trim()}><Rocket className="h-4 w-4" aria-hidden="true" />Publicar</Button>}
          {menu.length > 0 && <ActionMenu items={menu} label="Más acciones" triggerVariant="outline" />}
        </div>} />

      {!validation.ok && <div role="alert" className="rounded-md border border-[hsl(var(--destructive))] p-3 text-sm"><p className="font-medium">El diseño no se puede publicar todavía:</p><ul className="mt-1 list-disc pl-5">{validation.errors.slice(0, 6).map((e, i) => <li key={i}>{e.message}</li>)}</ul></div>}

      {/* Layout by the width of this area, not the window: 4 columns from 78rem, 3 from 60rem (Bloques/Documento switch), tabs below. */}
      <div className="space-y-4 @container">
      <div className="@min-[60rem]:hidden"><SegmentedControl ariaLabel="Sección" value={tab} onChange={setTab} options={[{ value: "library", label: "Bloques" }, { value: "document", label: "Documento" }, { value: "inspector", label: "Propiedades" }, { value: "preview", label: "Vista previa" }]} /></div>
      <div className="hidden @min-[60rem]:block @min-[78rem]:hidden"><SegmentedControl ariaLabel="Columna de edición" value={pair} onChange={setPair} options={[{ value: "library", label: "Bloques" }, { value: "document", label: "Documento" }]} /></div>
      <div className="grid gap-4 @min-[60rem]:grid-cols-[minmax(14rem,1fr)_16rem_minmax(22rem,29rem)] @min-[78rem]:grid-cols-[14rem_minmax(16rem,1fr)_17rem_29rem]">
        {panel("library", "Bloques", <BlockLibrary documentType={tpl.documentType} blocks={blocks} disabled={!editable} onAdd={(t) => { add(t); setTab("document"); setPair("document"); }} />)}
        {panel("document", "Documento", <>
          <TextField label="Nombre del diseño" value={meta.name} maxLength={80} disabled={!editable} onChange={(e) => setMeta((m) => ({ ...m, name: e.target.value }))} />
          <BlockList blocks={blocks} selected={selected} disabled={!editable} errors={validation.errors} onSelect={(bid) => setSelected(bid)} onReorder={(next) => setBody({ ...body, blocks: next })} onRemove={remove} onDuplicate={duplicate} onMove={move} onInspect={() => setTab("inspector")} />
        </>)}
        {panel("inspector", "Propiedades", <BlockInspector block={sel} disabled={!editable} error={textError} onChange={update} />)}
        {panel("preview", "Vista previa", <PreviewPanel body={body} profile={profileQuery.data?.data} />)}
      </div>
      </div>

      <Dialog open={publishing} onOpenChange={setPublishing}>
        <DialogContent size="md" className="flex max-h-[90vh] flex-col p-0 md:p-0">
          <DialogHeader icon={Rocket} className="px-6 pt-6">
            <DialogTitle>Publicar V{(tpl.versions?.[0]?.version ?? 0) + 1}</DialogTitle>
            <DialogDescription>La versión publicada ya no cambia. Las cajas asignadas la usan para los comprobantes nuevos; los ya emitidos conservan la suya.</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-6 py-4 text-sm">
            {validation.warnings.length ? <><p className="font-medium">Avisos de compatibilidad</p><ul className="list-disc space-y-1 pl-5">{[...new Map(validation.warnings.map((w) => [w.code, w])).values()].map((w) => <li key={w.code}>{w.message}</li>)}</ul></> : <p>Sin avisos de compatibilidad.</p>}
            {dirty && <p className="text-[hsl(var(--muted-foreground))]">Los cambios sin guardar se guardan antes de publicar.</p>}
          </div>
          <DialogFooter className="px-6 pb-6">
            <Button type="button" variant="outline" onClick={() => setPublishing(false)}>Cancelar</Button>
            <Button type="submit" loading={publish.isPending} onClick={() => publish.mutate()}>Publicar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={archiving} onOpenChange={setArchiving} title="Archivar diseño" description="Un diseño archivado ya no se puede editar ni asignar. Sus versiones publicadas se conservan para reimprimir los comprobantes emitidos." confirmLabel="Archivar" loading={archive.isPending} onConfirm={() => archive.mutate()} />
    </div>
  );
}
