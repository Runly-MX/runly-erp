// Module Builder - Versiones tab: revisions, comparison, restore as draft, update plan and update history.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Badge, Button, ConfirmDialog, EmptyState, SelectField, TextField } from "@runly/ui";
import { GitCompare, History, RotateCcw, Save, ShieldAlert } from "lucide-react";
import { runly } from "../../../../../lib/runly";
import { DiffView, ImpactBadge } from "./DiffView";
import { REVISION_KIND_LABEL } from "../../../lib/draftConflict";

const RUN_STATUS = { RUNNING: "En curso", SUCCEEDED: "Correcta", FAILED: "Fallida", INTERRUPTED: "Interrumpida" };
const REVERSIBILITY = { NONE: "Sin cambios", FULLY_REVERSIBLE: "Reversible", DEFINITION_ONLY: "Solo la definición", DATA_PROTECTION_REQUIRED: "Requiere protección de datos" };
const when = (value) => (value ? new Date(value).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" }) : "—");
const messageOf = (error, fallback) => error?.details?.message ?? error?.message ?? fallback;

export function LifecycleTab({ project, token, readOnly, flush, draftVersion, onRestored }) {
  const id = project.id;
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [from, setFrom] = useState("published");
  const [to, setTo] = useState("draft");
  const [restoreTarget, setRestoreTarget] = useState(null);
  const [showDiff, setShowDiff] = useState(false);
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["builder-revisions", id] });
    queryClient.invalidateQueries({ queryKey: ["builder-runs", id] });
    queryClient.invalidateQueries({ queryKey: ["module-builder-project", id] });
  };

  const revisions = useQuery({ queryKey: ["builder-revisions", id], queryFn: () => runly.builder.listRevisions(id, token), enabled: Boolean(token) });
  const runs = useQuery({ queryKey: ["builder-runs", id], queryFn: () => runly.builder.listUpdateRuns(id, token), enabled: Boolean(token) });
  const list = revisions.data?.data ?? [];
  const options = [
    { value: "draft", label: "Borrador actual" },
    ...(project.publishedDefinition ? [{ value: "published", label: `Publicada ${project.publishedVersion ?? ""}` }] : []),
    ...list.map((r) => ({ value: r.id, label: `#${r.revisionNumber} ${r.name ?? REVISION_KIND_LABEL[r.kind] ?? ""}` })),
  ];

  const save = useMutation({
    mutationFn: async () => { await flush(); return runly.builder.createRevision(id, { name, description, expectedDraftVersion: draftVersion() }, token); },
    onSuccess: () => { toast.success("Revisión guardada."); setName(""); setDescription(""); refresh(); },
    onError: (e) => toast.error(messageOf(e, "No se pudo guardar la revisión.")),
  });
  const diff = useQuery({
    queryKey: ["builder-diff", id, from, to, showDiff],
    enabled: showDiff && Boolean(token),
    queryFn: async () => { await flush(); return runly.builder.diff(id, { from, to }, token); },
  });
  const plan = useMutation({
    mutationFn: async () => { await flush(); return runly.builder.updatePlan(id, {}, token); },
    onError: (e) => toast.error(messageOf(e, "No se pudo preparar el plan.")),
  });
  const restore = useMutation({
    mutationFn: async (revision) => { await flush(); return runly.builder.restoreRevision(id, revision.id, { expectedDraftVersion: draftVersion() }, token); },
    onSuccess: (res) => { toast.success("Revisión restaurada como borrador. No se ha publicado nada."); setRestoreTarget(null); onRestored(res.data); refresh(); },
    onError: (e) => { setRestoreTarget(null); toast.error(messageOf(e, "No se pudo restaurar.")); },
  });
  const artifacts = useQuery({ queryKey: ["builder-artifacts", id], queryFn: () => runly.builder.listArtifacts(id, token), enabled: Boolean(token) });
  const activations = useQuery({ queryKey: ["builder-activations", id], queryFn: () => runly.builder.listActivations(id, token), enabled: Boolean(token) });
  const verify = useMutation({
    mutationFn: (artifact) => runly.builder.verifyArtifact(id, artifact.id, token),
    onSuccess: (res) => toast[res.data.installed.ok ? "success" : "error"](res.data.installed.ok ? "El código instalado coincide con el artefacto." : "El código instalado NO coincide con el artefacto."),
    onError: (e) => toast.error(messageOf(e, "No se pudo verificar.")),
  });
  const planData = plan.data?.data;

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><Save className="h-4 w-4" />Guardar revisión</h3>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">Una revisión es una copia inmutable del borrador. Guardar cambios después no la modifica; puedes volver a ella en cualquier momento.</p>
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] md:items-end">
          <TextField label="Nombre" value={name} maxLength={120} disabled={readOnly} onChange={(e) => setName(e.target.value)} />
          <TextField label="Descripción (opcional)" value={description} disabled={readOnly} onChange={(e) => setDescription(e.target.value)} />
          <Button type="button" disabled={readOnly || !name.trim() || save.isPending} onClick={() => save.mutate()}>{save.isPending ? "Guardando..." : "Guardar revisión"}</Button>
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><History className="h-4 w-4" />Historial</h3>
        {!list.length ? <EmptyState variant="compact" title="Aún no hay revisiones" description="Se crean al guardar una revisión o al publicar." /> : (
          <ul className="divide-y divide-[hsl(var(--border))] rounded-md border border-[hsl(var(--border))]" data-testid="revision-list">
            {list.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="font-medium">#{r.revisionNumber}</span> · {r.name ?? REVISION_KIND_LABEL[r.kind]} <Badge variant="secondary">{REVISION_KIND_LABEL[r.kind] ?? r.kind}</Badge>
                  <span className="block text-xs text-[hsl(var(--muted-foreground))]">{when(r.createdAt)} · versión {r.version ?? "—"} · {r.definitionHash.slice(0, 8)}{r.description ? ` · ${r.description}` : ""}</span>
                </span>
                <span className="flex gap-1">
                  <Button type="button" size="sm" variant="outline" onClick={() => { setFrom(r.id); setTo("draft"); setShowDiff(true); }}><GitCompare className="mr-1 h-3.5 w-3.5" />Comparar con el borrador</Button>
                  {!readOnly ? <Button type="button" size="sm" variant="outline" onClick={() => setRestoreTarget(r)}><RotateCcw className="mr-1 h-3.5 w-3.5" />Restaurar como borrador</Button> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><GitCompare className="h-4 w-4" />Comparar</h3>
        <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
          <SelectField label="Desde" options={options} value={from} onValueChange={(v) => { setFrom(v); setShowDiff(false); }} />
          <SelectField label="Hasta" options={options} value={to} onValueChange={(v) => { setTo(v); setShowDiff(false); }} />
          <Button type="button" variant="outline" onClick={() => setShowDiff(true)}>Comparar</Button>
        </div>
        {showDiff ? (diff.isLoading ? <p className="text-sm">Comparando...</p> : diff.isError ? <p className="text-sm text-red-600">{messageOf(diff.error, "No se pudo comparar.")}</p> : <DiffView diff={diff.data?.data} />) : null}
      </section>

      <section className="space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><ShieldAlert className="h-4 w-4" />Actualización</h3>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">Antes de publicar, prepara el plan: muestra qué cambia, qué tan reversible es y el resultado verificado de la migración. No aplica nada.</p>
        <Button type="button" variant="outline" disabled={plan.isPending} onClick={() => plan.mutate()}>{plan.isPending ? "Preparando..." : "Preparar actualización"}</Button>
        {planData ? (
          <div className="space-y-3 rounded-md border border-[hsl(var(--border))] p-3" data-testid="update-plan">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>{planData.fromVersion ?? "nueva"} → {planData.toVersion}</span>
              <ImpactBadge impact={planData.diff.impact} />
              <Badge variant={planData.reversibility.level === "DATA_PROTECTION_REQUIRED" ? "destructive" : "secondary"}>{REVERSIBILITY[planData.reversibility.level]}</Badge>
              <Badge variant={planData.canApply ? "secondary" : "destructive"}>{planData.canApply ? "Se puede aplicar" : planData.blockedBy === "UPDATE_IN_PROGRESS" ? "Hay una actualización en curso" : "Hay bloqueos"}</Badge>
            </div>
            <p className="text-sm">{planData.reversibility.summary}</p>
            {planData.plan?.blockers?.length ? <ul className="list-disc pl-5 text-sm text-red-700" data-testid="plan-blockers">{planData.plan.blockers.map((b, i) => <li key={i}>{b}</li>)}</ul> : null}
            {planData.plan?.changes?.length ? <ul className="list-disc pl-5 text-sm">{planData.plan.changes.slice(0, 20).map((change, i) => <li key={i}>{typeof change === "string" ? change : change.label ?? change.message ?? JSON.stringify(change)}</li>)}</ul> : null}
            <DiffView diff={planData.diff} />
          </div>
        ) : null}
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Historial de actualizaciones</h3>
        {!(runs.data?.data ?? []).length ? <p className="text-sm text-[hsl(var(--muted-foreground))]">Todavía no hay actualizaciones.</p> : (
          <ul className="divide-y divide-[hsl(var(--border))] rounded-md border border-[hsl(var(--border))]" data-testid="run-list">
            {runs.data.data.map((run) => (
              <li key={run.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span>{when(run.startedAt)} · {run.plan?.from ?? "nueva"} → {run.plan?.to ?? "—"}<span className="block text-xs text-[hsl(var(--muted-foreground))]">Fase: {run.phase}{run.error ? ` · ${run.error}` : ""}</span></span>
                <Badge variant={run.status === "SUCCEEDED" ? "secondary" : run.status === "RUNNING" ? "warning" : "destructive"}>{RUN_STATUS[run.status] ?? run.status}</Badge>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Artefactos instalados</h3>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">Cada publicación registra el código exacto instalado (huella SHA-256 de sus bytes) y lo vincula a su revisión. Un artefacto no cambia; si se revoca, el módulo deja de ejecutarse.</p>
        {!(artifacts.data?.data ?? []).length ? <p className="text-sm text-[hsl(var(--muted-foreground))]">Todavía no hay artefactos.</p> : (
          <ul className="divide-y divide-[hsl(var(--border))] rounded-md border border-[hsl(var(--border))]" data-testid="artifact-list">
            {artifacts.data.data.map((artifact) => (
              <li key={artifact.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0">{artifact.contentHash.slice(0, 12)} · {artifact.fileCount} archivos<span className="block text-xs text-[hsl(var(--muted-foreground))]">{when(artifact.createdAt)} · revisión {artifact.provenance?.revisionNumber ?? "—"} · motor {artifact.provenance?.engineVersion ?? "—"}</span></span>
                <span className="flex items-center gap-2"><Badge variant={artifact.status === "ACTIVE" ? "secondary" : artifact.status === "REVOKED" ? "destructive" : "warning"}>{artifact.status}</Badge>
                  {artifact.status === "ACTIVE" ? <Button type="button" size="sm" variant="outline" onClick={() => verify.mutate(artifact)}>Verificar</Button> : null}</span>
              </li>
            ))}
          </ul>
        )}
        {(activations.data?.data ?? []).length ? (
          <ul className="divide-y divide-[hsl(var(--border))] rounded-md border border-[hsl(var(--border))]" data-testid="activation-list">
            {activations.data.data.map((a) => <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"><span>Empresa {a.companyId.slice(0, 8)} · etapa {a.stage + 1}{a.error ? ` · ${a.error}` : ""}</span><Badge variant={a.status === "ACTIVE" ? "secondary" : "destructive"}>{a.status}</Badge></li>)}
          </ul>
        ) : null}
      </section>

      <ConfirmDialog open={Boolean(restoreTarget)} onOpenChange={(open) => { if (!open) setRestoreTarget(null); }} tone="primary" title={`Restaurar la revisión #${restoreTarget?.revisionNumber ?? ""} como borrador`}
        description="El borrador actual se reemplaza por esa revisión (queda en el historial como una nueva entrada). No se publica ni se instala nada: la versión instalada no cambia hasta que publiques." confirmLabel="Restaurar como borrador" loading={restore.isPending} onConfirm={() => restore.mutate(restoreTarget)} />
    </div>
  );
}
