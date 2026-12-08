// Module Builder - Versiones tab: revisions, comparison, restore as draft, update plan and update history.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Badge, Button, ConfirmDialog, EmptyState, SegmentedControl, SelectField, TextField } from "@runly/ui";
import { Boxes, CheckCircle2, Database, FileCode2, GitCompare, History, Rocket, RotateCcw, Save, ShieldAlert, XCircle } from "lucide-react";
import { runly } from "../../../../../lib/runly";
import { DiffView, ImpactBadge } from "./DiffView";
import { REVISION_KIND_LABEL } from "../../../lib/draftConflict";

const RUN_STATUS = { RUNNING: "En curso", SUCCEEDED: "Correcta", FAILED: "Fallida", INTERRUPTED: "Interrumpida" };
const REVERSIBILITY = { NONE: "Sin cambios", FULLY_REVERSIBLE: "Reversible", DEFINITION_ONLY: "Solo la definición", DATA_PROTECTION_REQUIRED: "Requiere protección de datos" };
const when = (value) => (value ? new Date(value).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" }) : "—");
const messageOf = (error, fallback) => error?.details?.message ?? error?.message ?? fallback;

export const RELEASE_PANES = [
  { value: "overview", label: "Estado" }, { value: "revisions", label: "Revisiones" }, { value: "plan", label: "Plan de publicación" },
  { value: "history", label: "Actualizaciones" }, { value: "code", label: "Código instalado" },
];

function StatusCard({ icon: Icon, label, value, detail, tone = "" }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[hsl(var(--muted))]"><Icon className={`h-4 w-4 ${tone}`} aria-hidden="true" /></span>
      <span className="min-w-0"><span className="block text-xs text-[hsl(var(--muted-foreground))]">{label}</span><span className="block truncate text-sm font-semibold">{value}</span><span className="block truncate text-xs text-[hsl(var(--muted-foreground))]">{detail}</span></span>
    </div>
  );
}

// Recovery mechanisms that really exist, kept apart so none is mistaken for another.
const RECOVERY = [
  { icon: RotateCcw, title: "Restaurar una definición", text: "Disponible: en Revisiones, «Restaurar como borrador» reemplaza el borrador por una revisión guardada. No publica ni instala nada.", ok: true },
  { icon: FileCode2, title: "Restaurar código", text: "No se reemplaza a mano. El código instalado corresponde al artefacto activo (inmutable); se comprueba con «Verificar» en Código instalado y se regenera al publicar.", ok: false },
  { icon: Database, title: "Recuperar datos", text: "No hay reversión de datos. Los cambios aditivos los conservan; los destructivos se bloquean o piden protección de datos. Revisa el nivel de reversibilidad en el plan de publicación.", ok: false },
  { icon: Rocket, title: "Publicar una nueva revisión", text: "Tras restaurar un borrador, publícalo con «Publicar» en la barra superior: crea una revisión inmutable nueva y un artefacto nuevo.", ok: true },
];

export function LifecycleTab({ project, token, readOnly, flush, draftVersion, onRestored, definition = null, diagnostics = null, pane = "overview", onPane, onPublish, onValidate }) {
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

  const errorCount = diagnostics && !diagnostics.valid ? diagnostics.errors.length : 0;
  const diag = diagnostics == null ? { value: "Sin validar", detail: "Valida antes de publicar", icon: ShieldAlert, tone: "" }
    : diagnostics.valid ? { value: "Válido", detail: diagnostics.warnings?.length ? `${diagnostics.warnings.length} aviso(s)` : "Sin problemas", icon: CheckCircle2, tone: "text-emerald-600 dark:text-emerald-400" }
      : { value: `${errorCount} bloqueador(es)`, detail: "Resuélvelos para publicar", icon: XCircle, tone: "text-red-600" };
  const impact = useQuery({ queryKey: ["builder-impact", id, project.draftVersion, Boolean(project.publishedDefinition)], enabled: Boolean(token) && Boolean(project.publishedDefinition) && pane === "overview", queryFn: async () => { await flush(); return runly.builder.diff(id, { from: "published", to: "draft" }, token); } });
  const pending = impact.data?.data;
  // The registry is the authority on what is installed. Same query as the editor, so a publish (which invalidates it) refreshes the card; refetched on every visit so an uninstall elsewhere never shows stale.
  const installQuery = useQuery({ queryKey: ["module-builder-project", id, token], enabled: Boolean(token), refetchOnMount: "always", queryFn: () => runly.builder.getProject(id, token) });
  const installation = installQuery.data?.data?.installation;
  const installCard = !installation ? { value: "Consultando…", detail: "Leyendo el registro de módulos" }
    : installation.state === "installed" ? { value: `Versión ${installation.version}`, detail: installation.hasBundle ? "Instalada en esta empresa · con código activo" : "Instalada en esta empresa" }
      : installation.state === "disabled" ? { value: `Versión ${installation.version}`, detail: "Instalada pero desactivada" }
        : { value: "No instalada", detail: project.publishedDefinition ? "Hay una revisión publicada, pero el módulo no está instalado" : "Aún no se publica" };

  return (
    <div className="space-y-6" data-testid="release-center">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5" aria-label="Estado de la aplicación">
        <StatusCard icon={Save} label="Borrador" value={`Versión ${definition?.version ?? project.definition?.version ?? "—"}`} detail={`Edición ${project.draftVersion ?? "—"} · un solo borrador`} />
        <StatusCard icon={Rocket} label="Última publicada" value={project.publishedDefinition ? `Versión ${project.publishedVersion ?? "—"}` : "Sin publicar"} detail={project.publishedDefinition ? "Última revisión publicada" : "Aún no hay revisión publicada"} />
        <StatusCard icon={Boxes} label="Instalada" value={installCard.value} detail={installCard.detail} />
        <StatusCard icon={History} label="Revisiones" value={`${list.length} guardada(s)`} detail="Copias inmutables" />
        <StatusCard icon={diag.icon} label="Diagnósticos" value={diag.value} detail={diag.detail} tone={diag.tone} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl layout="scroll" ariaLabel="Centro de publicación" variant="subtle" options={RELEASE_PANES} value={pane} onChange={(value) => onPane?.(value)} />
        <span className="ml-auto flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={onValidate}>Validar</Button>
          <Button type="button" size="sm" variant="outline" disabled={plan.isPending} onClick={() => { onPane?.("plan"); plan.mutate(); }}>Preparar plan</Button>
          {!readOnly && <Button type="button" size="sm" onClick={onPublish}><Rocket className="h-4 w-4" />Publicar</Button>}
        </span>
      </div>
      {pane === "overview" && (
        <div className="space-y-4">
          {diagnostics && !diagnostics.valid && (
            <section aria-label="Bloqueadores" className="space-y-1 rounded-lg border border-red-500/40 bg-red-500/5 p-3">
              <h3 className="text-sm font-semibold">Bloqueadores</h3>
              <ul className="list-disc pl-5 text-sm">{diagnostics.errors.slice(0, 8).map((error, i) => <li key={i}><span className="font-mono text-xs">{error.path}</span> {error.message}</li>)}</ul>
            </section>
          )}
          <section aria-label="Cambios pendientes" className="space-y-2 rounded-lg border border-[hsl(var(--border))] p-3">
            <h3 className="text-sm font-semibold">Cambios pendientes de publicar</h3>
            {!project.publishedDefinition ? <p className="text-sm text-[hsl(var(--muted-foreground))]">Primera publicación: se creará un módulo nuevo, sin esquema previo que comparar.</p>
              : impact.isLoading ? <p className="text-sm text-[hsl(var(--muted-foreground))]">Comparando con la versión instalada...</p>
                : pending ? <div className="flex flex-wrap items-center gap-2 text-sm"><ImpactBadge impact={pending.impact} /><span>{pending.summary?.total ?? 0} cambio(s) respecto a la versión instalada.</span><Button type="button" size="sm" variant="ghost" onClick={() => onPane?.("revisions")}>Ver comparación</Button></div>
                  : <p className="text-sm text-[hsl(var(--muted-foreground))]">No se pudo comparar.</p>}
          </section>
          <section aria-label="Recuperación" className="space-y-2">
            <h3 className="text-sm font-semibold">Recuperación: qué se puede y qué no</h3>
            <ul className="grid gap-2 md:grid-cols-2">
              {RECOVERY.map(({ icon: Icon, title, text, ok }) => (
                <li key={title} className="flex gap-3 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3">
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden="true" />
                  <span className="min-w-0 space-y-0.5"><span className="flex items-center gap-2 text-sm font-medium">{title}<Badge variant={ok ? "secondary" : "outline"}>{ok ? "Disponible" : "Con límites"}</Badge></span><span className="block text-xs text-[hsl(var(--muted-foreground))]">{text}</span></span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
      {pane === "revisions" && (
      <section className="space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><Save className="h-4 w-4" />Guardar revisión</h3>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">Una revisión es una copia inmutable del borrador. Guardar cambios después no la modifica; puedes volver a ella en cualquier momento.</p>
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] md:items-end">
          <TextField label="Nombre" value={name} maxLength={120} disabled={readOnly} onChange={(e) => setName(e.target.value)} />
          <TextField label="Descripción (opcional)" value={description} disabled={readOnly} onChange={(e) => setDescription(e.target.value)} />
          <Button type="button" disabled={readOnly || !name.trim() || save.isPending} onClick={() => save.mutate()}>{save.isPending ? "Guardando..." : "Guardar revisión"}</Button>
        </div>
      </section>
      )}

      {pane === "revisions" && (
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
      )}

      {pane === "revisions" && (
      <section className="space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><GitCompare className="h-4 w-4" />Comparar</h3>
        <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
          <SelectField label="Desde" options={options} value={from} onValueChange={(v) => { setFrom(v); setShowDiff(false); }} />
          <SelectField label="Hasta" options={options} value={to} onValueChange={(v) => { setTo(v); setShowDiff(false); }} />
          <Button type="button" variant="outline" onClick={() => setShowDiff(true)}>Comparar</Button>
        </div>
        {showDiff ? (diff.isLoading ? <p className="text-sm">Comparando...</p> : diff.isError ? <p className="text-sm text-red-600">{messageOf(diff.error, "No se pudo comparar.")}</p> : <DiffView diff={diff.data?.data} />) : null}
      </section>
      )}

      {pane === "plan" && (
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
      )}

      {pane === "history" && (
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
      )}

      {pane === "code" && (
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
      )}

      <ConfirmDialog open={Boolean(restoreTarget)} onOpenChange={(open) => { if (!open) setRestoreTarget(null); }} tone="primary" title={`Restaurar la revisión #${restoreTarget?.revisionNumber ?? ""} como borrador`}
        description="El borrador actual se reemplaza por esa revisión (queda en el historial como una nueva entrada). No se publica ni se instala nada: la versión instalada no cambia hasta que publiques." confirmLabel="Restaurar como borrador" loading={restore.isPending} onConfirm={() => restore.mutate(restoreTarget)} />
    </div>
  );
}
