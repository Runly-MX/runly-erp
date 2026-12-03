// Builder workspace — top bar: back to projects, Builder identity, app name and
// status, autosave state and the publishing actions (single home of those actions;
// there is no fixed footer). Phones: sections button, icon-only secondary actions.
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, cn } from "@runly/ui";
import { ArrowLeft, Code2, Download, Eye, MoreHorizontal, PanelLeft, Rocket, ShieldCheck, Sparkles, Upload } from "lucide-react";
import { StatusPill } from "../BuilderProjectCard";
import { BUILDER_ICON } from "../../../lib/builderWorkspaceNav";

const SAVE = {
  saved: { label: "Guardado", dot: "bg-emerald-500" },
  saving: { label: "Guardando...", dot: "bg-amber-500 animate-pulse" },
  error: { label: "Error al guardar", dot: "bg-red-500" },
};

export function WorkspaceTopBar({
  summary, saveStatus, detached, validating, exporting, publishDisabled,
  onBack, onOpenSections, onPreview, onValidate, onPublish, onExport, onAiPrompt, onDeveloper, onUpload,
}) {
  const BuilderIcon = BUILDER_ICON;
  const save = SAVE[saveStatus] ?? SAVE.saved;
  const touch = "[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11";
  return (
    <header className="flex h-14 shrink-0 items-center gap-1.5 border-b border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2 md:gap-2 md:px-3">
      <Button type="button" size="icon" variant="ghost" className={cn("bw-topbar-btn md:hidden", touch)} aria-label="Abrir secciones" onClick={onOpenSections}>
        <PanelLeft className="h-4 w-4" />
      </Button>
      <Button type="button" variant="ghost" size="sm" className={cn("bw-topbar-btn hidden md:inline-flex", touch)} onClick={onBack}>
        <ArrowLeft className="h-4 w-4" />
        Proyectos
      </Button>
      <span className="hidden h-5 w-px bg-[hsl(var(--border))] md:block" aria-hidden="true" />
      <span className="hidden items-center gap-1.5 text-sm font-semibold text-[var(--builder-accent-text)] md:flex">
        <BuilderIcon className="h-4 w-4" aria-hidden="true" />
        Builder
      </span>
      <span className="hidden h-5 w-px bg-[hsl(var(--border))] md:block" aria-hidden="true" />

      <div className="flex min-w-0 flex-1 items-center gap-2">
        <h1 className="truncate text-sm font-semibold md:text-base">{summary.name}</h1>
        <span className="hidden sm:inline-flex"><StatusPill status={summary.status} /></span>
        {summary.unpublishedChanges && <span className="hidden text-xs text-amber-700 dark:text-amber-400 lg:inline">Cambios sin publicar</span>}
      </div>

      <span role="status" aria-live="polite" className="flex shrink-0 items-center gap-1.5 text-xs text-[hsl(var(--muted-foreground))]">
        <span className={cn("h-2 w-2 rounded-full", save.dot)} aria-hidden="true" />
        <span className="hidden sm:inline">{save.label}</span>
        <span className="sr-only sm:hidden">{save.label}</span>
      </span>

      <Button type="button" variant="outline" size="sm" className={cn("bw-topbar-btn hidden md:inline-flex", touch)} onClick={onPreview}>
        <Eye className="h-4 w-4" />
        <span className="hidden xl:inline">Vista previa</span>
      </Button>
      <Button type="button" variant="outline" size="sm" className={cn("bw-topbar-btn hidden md:inline-flex", touch)} onClick={onValidate} disabled={validating}>
        <ShieldCheck className="h-4 w-4" />
        <span className="hidden xl:inline">{validating ? "Validando..." : "Validar"}</span>
      </Button>
      <Button type="button" size="sm" className={cn("bw-topbar-btn shadow-sm", touch)} onClick={onPublish} disabled={publishDisabled}>
        <Rocket className="h-4 w-4" />
        Publicar
      </Button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" size="icon" variant="ghost" className={cn("bw-topbar-btn", touch)} aria-label="Más acciones">
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem className="md:hidden" onSelect={onBack}><ArrowLeft />Volver a proyectos</DropdownMenuItem>
          <DropdownMenuItem className="md:hidden" onSelect={onPreview}><Eye />Vista previa</DropdownMenuItem>
          <DropdownMenuItem className="md:hidden" disabled={validating} onSelect={onValidate}><ShieldCheck />Validar</DropdownMenuItem>
          <DropdownMenuSeparator className="md:hidden" />
          {detached && <DropdownMenuItem onSelect={onUpload}><Upload />Subir actualización</DropdownMenuItem>}
          <DropdownMenuItem disabled={exporting} onSelect={onExport}><Download />Descargar ZIP</DropdownMenuItem>
          <DropdownMenuItem onSelect={onAiPrompt}><Sparkles />Preparar para IA externa</DropdownMenuItem>
          <DropdownMenuItem onSelect={onDeveloper}><Code2 />Modo desarrollador</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
