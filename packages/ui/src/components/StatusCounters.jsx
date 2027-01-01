import { Skeleton } from "./Skeleton.jsx";
import { cn } from "../lib/utils.js";

const NEUTRAL = "hsl(var(--muted-foreground))";

// One compact row of counters above a list; each one is a filter toggle.
//   items  [{ value, label, count, color?, percent? }]
//   active value of the applied filter; onSelect(value) on click
export function StatusCounters({ items = [], active = null, onSelect, isLoading = false, skeletonCount = 4, className }) {
  return (
    <div
      role="group"
      aria-label="Contadores"
      className={cn("flex h-10 shrink-0 items-center gap-2 overflow-x-auto px-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden", className)}
    >
      {isLoading
        ? Array.from({ length: skeletonCount }).map((_, i) => <Skeleton key={i} className="h-9 w-28 shrink-0 rounded-md" />)
        : items.map((item) => {
            const pressed = active === item.value;
            const color = item.color ?? NEUTRAL;
            return (
              <button
                key={item.value}
                type="button"
                aria-pressed={pressed}
                onClick={() => onSelect?.(item.value)}
                className={cn(
                  "flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 text-xs pointer-coarse:h-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--ring))]",
                  !pressed && "hover:bg-[hsl(var(--muted))]/50",
                )}
                style={pressed ? { borderColor: color, backgroundColor: `color-mix(in srgb, ${color} 12%, hsl(var(--card)))` } : undefined}
              >
                <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                <span className="text-[hsl(var(--muted-foreground))]">{item.label}</span>
                <span className="text-sm font-semibold tabular-nums text-[hsl(var(--foreground))]">{item.count}</span>
                {item.percent != null ? <span className="tabular-nums text-[hsl(var(--muted-foreground))]">{item.percent}%</span> : null}
              </button>
            );
          })}
    </div>
  );
}
