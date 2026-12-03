// The "@Módulo" chip of the universal input: the search is pinned to one module.
// Removed with its X or with Backspace on an empty input (handled by the input owner).
import { X } from "lucide-react";
import { ModuleNavIcon } from "@runly/ui";

export function ScopeChip({ module, onRemove }) {
  if (!module) return null;
  return (
    <span className="flex h-7 max-w-40 shrink-0 items-center gap-1 rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--muted))] pl-1.5 text-xs font-medium text-[hsl(var(--foreground))] motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 motion-safe:duration-150">
      <ModuleNavIcon name={module.icon} size={13} />
      <span className="truncate">{module.name}</span>
      <button
        type="button"
        aria-label={`Quitar filtro ${module.name}`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onRemove}
        className="flex h-7 w-6 cursor-pointer items-center justify-center rounded-r-md text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
      >
        <X size={12} aria-hidden />
      </button>
    </span>
  );
}
