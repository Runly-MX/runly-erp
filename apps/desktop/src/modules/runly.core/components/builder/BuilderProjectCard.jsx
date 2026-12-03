// Module Builder — one application on the Builder home: card (grid) or row (list).
// Only data already present in the project listing is shown (no per-card requests):
// icon, name, status, version, description, counts and last modification.
import { Link } from "react-router-dom";
import { Button } from "@runly/ui";
import { ArrowRight, Code2, Database, LayoutGrid, Link2, Trash2 } from "lucide-react";
import { ModuleIcon } from "../../../../components/ModuleCard";
import { INSTALL_STATE, PROJECT_STATUS, projectSummary } from "../../lib/builderProjectSummary";

function formatUpdated(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" });
}

function Stat({ icon: Icon, value, label }) {
  if (!value) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-[hsl(var(--muted))] px-2 py-1 text-xs text-[hsl(var(--muted-foreground))]">
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="font-medium text-[hsl(var(--foreground))]">{value}</span>
      {label}
    </span>
  );
}

export function StatusPill({ status }) {
  const meta = PROJECT_STATUS[status] ?? PROJECT_STATUS.DRAFT;
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${meta.tone}`} title={meta.hint}>
      {status === "ADVANCED" && <Code2 className="h-3 w-3" aria-hidden="true" />}
      {meta.label}
    </span>
  );
}

function versionLabel(summary) {
  return summary.publishedVersion && summary.publishedVersion !== summary.version
    ? `v${summary.version} · publicada v${summary.publishedVersion}`
    : `v${summary.version}`;
}

function Actions({ summary, href, onDelete }) {
  return (
    <div className="flex items-center gap-1">
      {!summary.published && (
        <Button type="button" size="icon" variant="ghost" className="text-red-600 hover:text-red-700 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11" aria-label={`Eliminar ${summary.name}`} onClick={onDelete}>
          <Trash2 className="h-4 w-4" />
        </Button>
      )}
      <Button size="sm" asChild className="[@media(pointer:coarse)]:min-h-11">
        <Link to={href}>
          Abrir
          <ArrowRight className="h-4 w-4" />
        </Link>
      </Button>
    </div>
  );
}

export function BuilderProjectCard({ project, runtimeModule = null, href, onDelete, variant = "card" }) {
  const summary = projectSummary(project, runtimeModule);
  const install = INSTALL_STATE[summary.install] ?? INSTALL_STATE.NOT_INSTALLED;
  const updated = formatUpdated(summary.updatedAt);
  const icon = <ModuleIcon module={{ key: summary.moduleKey, name: summary.name, icon: summary.icon, color: summary.color }} size="md" />;
  const installLine = (
    <span className="inline-flex items-center gap-1.5" title={install.hint}>
      <span className={`h-2 w-2 shrink-0 rounded-full ${install.dot}`} aria-hidden="true" />
      {install.label}
      {summary.unpublishedChanges && <span className="text-amber-700 dark:text-amber-400">· cambios sin publicar</span>}
    </span>
  );

  if (variant === "row") {
    return (
      <article className="flex items-center gap-3 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 py-2.5 transition-colors hover:bg-[hsl(var(--muted))]/60">
        <Link to={href} aria-label={`Abrir ${summary.name}`} className="shrink-0 rounded-md focus-visible:outline-2 focus-visible:outline-[var(--builder-focus)]">{icon}</Link>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <h3 className="truncate font-semibold"><Link to={href} className="hover:underline focus-visible:underline focus-visible:outline-none">{summary.name}</Link></h3>
            <StatusPill status={summary.status} />
          </div>
          <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">
            {summary.description || <span className="italic">Sin descripción</span>}
          </p>
        </div>
        <p className="hidden shrink-0 text-xs text-[hsl(var(--muted-foreground))] md:block md:w-44">
          <span className="block">{versionLabel(summary)}</span>
          <span className="block truncate">{updated ? `Actualizado ${updated}` : ""}</span>
        </p>
        <p className="hidden shrink-0 text-xs text-[hsl(var(--muted-foreground))] lg:block lg:w-48">{installLine}</p>
        <Actions summary={summary} href={href} onDelete={onDelete} />
      </article>
    );
  }

  return (
    <article className="group flex h-full flex-col rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4 transition-colors hover:border-[var(--builder-accent)]/50">
      <div className="flex items-start gap-3">
        <Link to={href} aria-label={`Abrir ${summary.name}`} className="shrink-0 rounded-md focus-visible:outline-2 focus-visible:outline-[var(--builder-focus)]">{icon}</Link>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h3 className="line-clamp-2 font-semibold leading-snug">
              <Link to={href} className="hover:underline focus-visible:underline focus-visible:outline-none">{summary.name}</Link>
            </h3>
            <StatusPill status={summary.status} />
          </div>
          <p className="mt-0.5 truncate text-xs text-[hsl(var(--muted-foreground))]">
            {versionLabel(summary)}
            <span className="font-mono"> · {summary.moduleKey}</span>
          </p>
        </div>
      </div>

      <p className={`mt-3 line-clamp-2 min-h-10 text-sm ${summary.description ? "text-[hsl(var(--muted-foreground))]" : "italic text-[hsl(var(--muted-foreground))]/70"}`}>
        {summary.description || "Sin descripción. Agrégala en Configuración general."}
      </p>

      <div className="mt-3 flex min-h-7 flex-wrap gap-1.5">
        <Stat icon={Database} value={summary.entityCount} label={summary.entityCount === 1 ? "modelo" : "modelos"} />
        <Stat icon={LayoutGrid} value={summary.viewCount} label={summary.viewCount === 1 ? "vista" : "vistas"} />
        <Stat icon={Link2} value={summary.relationCount} label={summary.relationCount === 1 ? "relación" : "relaciones"} />
      </div>

      <div className="mt-auto flex items-center justify-between gap-2 pt-4">
        <div className="min-w-0 text-xs text-[hsl(var(--muted-foreground))]">
          <p className="font-medium text-[hsl(var(--foreground))]">{installLine}</p>
          <p className="mt-0.5 truncate">{updated ? `Actualizado ${updated}` : " "}</p>
        </div>
        <Actions summary={summary} href={href} onDelete={onDelete} />
      </div>
    </article>
  );
}
