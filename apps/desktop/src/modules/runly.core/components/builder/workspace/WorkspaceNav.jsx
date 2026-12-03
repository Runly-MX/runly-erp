// Builder workspace — grouped section navigation. `compact` shows icons only
// (tablet rail / collapsed). Rows are plain buttons: flat fill for the active one.
import { cn } from "@runly/ui";
import { SECTION_GROUPS } from "../../../lib/builderWorkspaceNav";

export function WorkspaceNav({ section, onSelect, counts = {}, issues = {}, compact = false, className }) {
  return (
    <nav aria-label="Secciones de la aplicación" className={cn("flex flex-col gap-4 py-3", compact ? "items-center px-1.5" : "px-2.5", className)}>
      {SECTION_GROUPS.map((group) => (
        <div key={group.id} className="flex flex-col gap-0.5" role="group" aria-label={group.label}>
          {!compact && <p className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">{group.label}</p>}
          {compact && <span className="mx-auto mb-0.5 h-px w-5 bg-[hsl(var(--border))] first:hidden" aria-hidden="true" />}
          {group.sections.map((item) => {
            const Icon = item.icon;
            const active = item.id === section;
            const count = counts[item.id];
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "page" : undefined}
                aria-label={compact ? item.label : undefined}
                title={compact ? item.label : undefined}
                onClick={() => onSelect(item.id)}
                className={cn(
                  "bw-nav-item flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md text-sm font-medium transition-colors [@media(pointer:coarse)]:min-h-11",
                  compact ? "h-10 w-10 justify-center" : "w-full px-2.5 py-1.5 text-left",
                  active ? "" : "text-[hsl(var(--foreground))]/80 hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {!compact && <span className="min-w-0 flex-1 truncate">{item.label}</span>}
                {!compact && issues[item.id] > 0 && <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" role="img" aria-label={`${issues[item.id]} problema(s)`} />}
                {!compact && count > 0 && <span className="shrink-0 rounded-full bg-[hsl(var(--muted))] px-1.5 text-[11px] font-medium tabular-nums text-[hsl(var(--muted-foreground))]">{count}</span>}
              </button>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
