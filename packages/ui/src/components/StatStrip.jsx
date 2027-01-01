import * as LucideIcons from "lucide-react";
import { cn } from "../lib/utils.js";

function StatIcon({ name, className }) {
  const Icon = name && LucideIcons[name];
  if (!Icon) return null;
  return <Icon className={className} aria-hidden="true" />;
}

// sm:/lg: column counts keyed by actual item count (capped at 6) so a strip
// with e.g. 3-4 items fills its row instead of leaving a mostly-empty one
// sized for the 6-item case.
const SM_COLS_BY_COUNT = { 1: "sm:grid-cols-1", 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-2", 5: "sm:grid-cols-3", 6: "sm:grid-cols-3" };
const LG_COLS_BY_COUNT = { 1: "lg:grid-cols-1", 2: "lg:grid-cols-2", 3: "lg:grid-cols-3", 4: "lg:grid-cols-4", 5: "lg:grid-cols-5", 6: "lg:grid-cols-6" };

function responsiveColsClass(count) {
  const n = Math.max(1, Math.min(count, 6));
  return `${n === 1 ? "grid-cols-1" : "grid-cols-2"} ${SM_COLS_BY_COUNT[n]} ${LG_COLS_BY_COUNT[n]}`;
}

function StatBody({ item }) {
  return (
    <div className="flex h-full min-w-0 flex-col justify-center gap-1 px-5 py-4">
      <span className="flex items-center gap-1.5 text-xs text-[hsl(var(--muted-foreground))]">
        <StatIcon name={item.icon} className="h-3 w-3 shrink-0" />
        {item.label}
      </span>
      <span className="truncate text-xl font-bold tracking-tight tabular-nums text-[hsl(var(--foreground))]">
        {item.value}
      </span>
      {item.hint ? <span className="text-xs text-[hsl(var(--muted-foreground))]">{item.hint}</span> : null}
    </div>
  );
}

const LINK_CLASS = "block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] focus-visible:ring-inset";

// Responsive key-figures strip.
//   items: [{ key, label, value (ReactNode), hint, icon (lucide name), href }]
// One bordered card with the items as divided columns; 2 columns on phones.
//   bare: when true, renders as flat divided columns with no outer card,
//         for callers (HeroContainer) that place this beneath a `bare`
//         DetailHero inside one shared outer card.
export function StatStrip({ items, className, bare = false }) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (list.length === 0) return null;
  if (bare) {
    return (
      <div
        className={cn(
          "grid divide-x divide-y divide-[hsl(var(--border))] border-t border-[hsl(var(--border))] sm:divide-y-0",
          responsiveColsClass(list.length),
          className,
        )}
      >
        {list.map((item) =>
          item.href ? (
            <a key={item.key} href={item.href} className={cn(LINK_CLASS, "transition-colors hover:bg-[hsl(var(--muted))]/30")}>
              <StatBody item={item} />
            </a>
          ) : (
            <div key={item.key}><StatBody item={item} /></div>
          ),
        )}
      </div>
    );
  }

  // Each cell paints its own right and bottom hairline; the outer ones fall
  // outside the card and are clipped. Items grow, so a wrapped last row is filled.
  return (
    <div className={cn("surface-card flex flex-wrap overflow-hidden rounded-xl", className)}>
      {list.map((item) => {
        const cell = "min-w-0 grow basis-[40%] shadow-[1px_1px_0_0_hsl(var(--border))] sm:basis-40";
        return item.href ? (
          <a key={item.key} href={item.href} className={cn(LINK_CLASS, cell, "transition-colors hover:bg-[hsl(var(--muted))]")}>
            <StatBody item={item} />
          </a>
        ) : (
          <div key={item.key} className={cell}><StatBody item={item} /></div>
        );
      })}
    </div>
  );
}
