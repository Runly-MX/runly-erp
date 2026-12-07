import { cn } from "../lib/utils.js";
import { segmentedLayout } from "../lib/segmented-layout.js";

// Flat single-choice control for short, fixed option sets
// (e.g. contact type). Keyboard: native buttons in a radiogroup.
// size "lg" gives 44px touch targets (POS screens on tablets and phones).
// variant "subtle": neutral raised active option (dense editor panels).
export function SegmentedControl({ options = [], value, onChange, disabled = false, className, ariaLabel, size = "md", variant = "solid" }) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        "inline-grid w-full gap-1 rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--muted))]/40 p-1",
        segmentedLayout(options),
        className,
      )}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            onClick={() => onChange?.(option.value)}
            className={cn(
              "min-w-0 break-words rounded-sm px-2 text-center text-sm font-medium leading-snug transition-colors",
              variant === "subtle" ? "" : "sm:px-3",
              size === "lg" ? "min-h-11 py-2.5" : "min-h-8 py-1.5",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]",
              active
                ? variant === "subtle"
                  ? "bg-[hsl(var(--card))] text-[hsl(var(--foreground))] shadow-sm ring-1 ring-[hsl(var(--border))]"
                  : "bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)]"
                : "text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
