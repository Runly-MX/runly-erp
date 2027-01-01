import { Skeleton } from "./Skeleton.jsx";
import { cn } from "../lib/utils.js";

const NEUTRAL = "hsl(var(--muted-foreground))";

// Counters above a list, like the smart lists of iOS Reminders: big figure,
// name below, and its share of the total as a thin bar. Each one is a filter toggle.
//   items  [{ value, label, count, color?, percent? }]
//   active value of the applied filter; onSelect(value) on click
export function StatusCounters({ items = [], active = null, onSelect, isLoading = false, skeletonCount = 4, className }) {
  return (
    <div
      role="group"
      aria-label="Contadores"
      className={cn("-mx-1 flex shrink-0 items-stretch gap-2.5 overflow-x-auto px-1 pb-2 pt-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden", className)}
    >
      {isLoading
        ? Array.from({ length: skeletonCount }).map((_, i) => <Skeleton key={i} className="h-[4.25rem] w-36 shrink-0 rounded-xl" />)
        : items.map((item) => {
            const pressed = active === item.value;
            const color = item.color ?? (pressed ? "var(--brand-primary)" : NEUTRAL);
            return (
              <button
                key={item.value}
                type="button"
                aria-pressed={pressed}
                onClick={() => onSelect?.(item.value)}
                className={cn(
                  "surface-card surface-lift relative flex h-[4.25rem] min-w-32 shrink-0 flex-col justify-center overflow-hidden whitespace-nowrap rounded-xl px-4 text-left active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--ring))]",
                )}
                style={pressed ? {
                  borderColor: `color-mix(in srgb, ${color} 55%, transparent)`,
                  background: `color-mix(in srgb, ${color} 15%, hsl(var(--card) / 0.85))`,
                } : undefined}
              >
                <span className="flex items-baseline gap-2">
                  <span className="text-[1.375rem] font-bold leading-7 tracking-tight tabular-nums text-[hsl(var(--foreground))]">{item.count}</span>
                  {item.percent != null ? <span className="text-xs tabular-nums text-[hsl(var(--muted-foreground))]">{item.percent}%</span> : null}
                </span>
                <span className={cn("flex items-center gap-1.5 text-xs", pressed ? "font-semibold text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))]")}>
                  <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                  {item.label}
                </span>
                {item.percent != null ? (
                  <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[3px] bg-[hsl(var(--foreground))]/5">
                    <span className="block h-full rounded-r-full" style={{ width: `${item.percent}%`, backgroundColor: color }} />
                  </span>
                ) : null}
              </button>
            );
          })}
    </div>
  );
}
