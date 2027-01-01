import { Activity, Grid3X3, Images, LayoutList, Rows3 } from "lucide-react";
import { cn } from "../lib/utils.js";

const VIEW_META = {
  table: { Icon: Rows3, label: "Tabla" },
  cards: { Icon: LayoutList, label: "Tarjetas" },
  grid: { Icon: Grid3X3, label: "Cuadrícula" },
  gallery: { Icon: Images, label: "Galería" },
  timeline: { Icon: Activity, label: "Línea de tiempo" },
};

/**
 * ViewModeSwitch — segmented control for Tabla / Cards / Cuadrícula view modes.
 * Persists selection in localStorage when `storageKey` is provided.
 */
export function ViewModeSwitch({
  modes = ["table", "cards", "grid"],
  value,
  onChange,
  storageKey,
}) {
  function handleChange(mode) {
    if (storageKey) {
      try {
        localStorage.setItem(`runly-view-mode-${storageKey}`, mode);
      } catch {}
    }
    onChange(mode);
  }

  const shown = modes.filter((mode) => VIEW_META[mode]);
  const index = shown.indexOf(value);
  return (
    <div className="relative inline-flex w-fit shrink-0 rounded-(--button-radius,var(--radius-md)) bg-[hsl(var(--foreground))]/[0.07] p-0.5">
      {index >= 0 ? (
        <span
          aria-hidden="true"
          className="absolute inset-y-0.5 left-0.5 rounded-sm bg-[hsl(var(--card))] shadow-[0_1px_3px_rgba(15,23,42,0.18),0_0_0_1px_rgba(15,23,42,0.04)] transition-transform duration-250 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none dark:bg-[hsl(var(--foreground))]/20"
          style={{ width: `calc((100% - 0.25rem) / ${shown.length})`, transform: `translateX(${index * 100}%)` }}
        />
      ) : null}
      {shown.map((mode) => {
        const { Icon, label } = VIEW_META[mode];
        const active = value === mode;
        return (
          <button
            key={mode}
            type="button"
            onClick={() => handleChange(mode)}
            title={label}
            aria-label={label}
            aria-pressed={active}
            className={cn(
              "relative h-9 w-10 sm:h-8 sm:w-9 flex items-center justify-center rounded-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]",
              active
                ? "text-(--brand-primary)"
                : "text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]",
            )}
          >
            <Icon className="h-4 w-4" />
          </button>
        );
      })}
    </div>
  );
}

/** Read the persisted view mode for a module from localStorage. */
export function getStoredViewMode(storageKey, defaultMode = "cards") {
  if (!storageKey) return defaultMode;
  try {
    return localStorage.getItem(`runly-view-mode-${storageKey}`) ?? defaultMode;
  } catch {
    return defaultMode;
  }
}
