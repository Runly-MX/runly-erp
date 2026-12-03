// Builder workspace — Resumen: identity, state and shortcuts, all derived from the
// existing definition (no new persistence). Revisions reuse the Versiones query cache.
import { useQuery } from "@tanstack/react-query";
import { Alert, AlertDescription, AlertTitle, Button, cn } from "@runly/ui";
import { AlertCircle, CheckCircle2, Code2, Database, GitBranch, LayoutGrid, ShieldQuestion, Workflow, Zap } from "lucide-react";
import { ModuleIcon } from "../../../../../components/ModuleCard";
import { runly } from "../../../../../lib/runly";
import { INSTALL_STATE } from "../../../lib/builderProjectSummary";
import { StatusPill } from "../BuilderProjectCard";

function Tile({ icon: Icon, label, value, detail, onClick, tone }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex min-h-24 cursor-pointer flex-col items-start gap-1 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3.5 text-left transition-colors hover:bg-[hsl(var(--muted))] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--builder-focus)]"
    >
      <span className="flex w-full items-center gap-2 text-xs font-medium text-[hsl(var(--muted-foreground))]">
        <Icon className={cn("h-4 w-4", tone)} aria-hidden="true" />
        {label}
      </span>
      <span className="text-2xl font-semibold tabular-nums">{value}</span>
      {detail && <span className="text-xs text-[hsl(var(--muted-foreground))]">{detail}</span>}
    </button>
  );
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function OverviewSection({ project, summary, definition, diagnostics, token, onGo, onValidate, validating }) {
  const revisions = useQuery({ queryKey: ["builder-revisions", project.id], queryFn: () => runly.builder.listRevisions(project.id, token), enabled: Boolean(token) });
  const install = INSTALL_STATE[summary.install] ?? INSTALL_STATE.NOT_INSTALLED;
  const actionCount = (definition.entities ?? []).reduce((total, entity) => total + (entity.actions ?? []).length, 0);
  const pageCount = (definition.views ?? []).filter((view) => view.kind === "COMPOSED").length;
  const errorCount = diagnostics && !diagnostics.valid ? diagnostics.errors.length : 0;
  const revisionCount = revisions.data?.data?.length;

  const diag = diagnostics == null
    ? { icon: ShieldQuestion, value: "—", detail: "Aún sin validar", tone: "" }
    : diagnostics.valid
      ? { icon: CheckCircle2, value: "Válido", detail: diagnostics.warnings?.length ? plural(diagnostics.warnings.length, "aviso", "avisos") : "Sin problemas", tone: "text-emerald-600 dark:text-emerald-400" }
      : { icon: AlertCircle, value: errorCount, detail: errorCount === 1 ? "punto por resolver" : "puntos por resolver", tone: "text-red-600 dark:text-red-400" };

  return (
    <div className="space-y-5">
      <section aria-label="Identidad de la aplicación" className="flex flex-col gap-4 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4 sm:flex-row sm:items-center">
        <ModuleIcon module={{ key: summary.moduleKey, name: summary.name, icon: summary.icon, color: summary.color }} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-lg font-semibold">{summary.name}</h2>
            <StatusPill status={summary.status} />
          </div>
          <p className="mt-0.5 text-sm text-[hsl(var(--muted-foreground))]">
            {summary.description || "Sin descripción. Agrégala en Configuración general."}
          </p>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[hsl(var(--muted-foreground))]">
            <span>v{summary.version}</span>
            {summary.publishedVersion && <span>Publicada v{summary.publishedVersion}</span>}
            <span className="inline-flex items-center gap-1.5"><span className={cn("h-2 w-2 rounded-full", install.dot)} aria-hidden="true" />{install.label}</span>
            <span className="font-mono">{summary.moduleKey}</span>
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onValidate} disabled={validating}>{validating ? "Validando..." : "Validar ahora"}</Button>
      </section>

      {project.detachedAt && (
        <Alert>
          <Code2 className="h-4 w-4" />
          <AlertTitle>Modo desarrollador</AlertTitle>
          <AlertDescription>Este módulo se edita como código, así que el Builder ya no lo modifica ni lo publica. Abre «Modo desarrollador» desde el menú de la barra superior para descargar el ZIP o volver al modo visual.</AlertDescription>
        </Alert>
      )}

      <section aria-label="Contenido de la aplicación" className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Tile icon={Database} label="Modelos de datos" value={summary.entityCount} detail={`${plural(summary.fieldCount, "campo", "campos")} · ${plural(summary.relationCount, "relación", "relaciones")}`} onClick={() => onGo("data")} />
        <Tile icon={LayoutGrid} label="Páginas y vistas" value={summary.viewCount + pageCount} detail={`${plural(summary.viewCount, "vista", "vistas")} · ${plural(pageCount, "página", "páginas")}`} onClick={() => onGo(pageCount && !summary.viewCount ? "pages" : "views")} />
        <Tile icon={Zap} label="Acciones" value={actionCount} detail="Botones de negocio" onClick={() => onGo("actions")} />
        <Tile icon={Workflow} label="Automatizaciones" value={(definition.automations ?? []).length} detail={plural((definition.connections ?? []).length, "conexión", "conexiones")} onClick={() => onGo("automations")} />
        <Tile icon={GitBranch} label="Revisiones" value={revisionCount ?? "—"} detail={summary.unpublishedChanges ? "Hay cambios sin publicar" : "Historial de versiones"} onClick={() => onGo("versions")} />
        <Tile icon={diag.icon} label="Diagnósticos" value={diag.value} detail={diag.detail} tone={diag.tone} onClick={onValidate} />
      </section>
    </div>
  );
}
