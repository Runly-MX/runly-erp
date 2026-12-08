import { useRef } from "react";
import { cn } from "../lib/utils.js";
import { segmentedBasis, segmentedFit } from "../lib/segmented-layout.js";

// Single-choice control for short, fixed option sets (e.g. contact type). WAI-ARIA radiogroup: one tab stop, arrows /
// Home / End move and select. Adapts to the width it actually gets (pure CSS, no observers): options share one row
// when their labels fit and stack one per line when they do not; resizing never changes the value.
// size "lg" gives 44px touch targets (POS screens on tablets and phones).
// variant "subtle": neutral raised active option (dense editor panels).
// layout "auto" (default) | "row" (always one row, labels wrap inside) | "stack" (always one option per line).
// option.disabled disables a single option.
export function SegmentedControl({ options = [], value, onChange, disabled = false, className, ariaLabel, size = "md", variant = "solid", layout = "auto" }) {
  const groupRef = useRef(null);
  const { rowEm, grow } = segmentedFit(options);
  const basis = segmentedBasis(layout, rowEm);
  const enabled = options.map((o) => !disabled && !o.disabled);
  const activeIndex = options.findIndex((o) => o.value === value);
  const tabStop = activeIndex >= 0 && enabled[activeIndex] ? activeIndex : enabled.indexOf(true);

  const onKeyDown = (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const n = options.length;
    let next = -1;
    if (step) for (let i = 1; i <= n; i++) { const j = (tabStop + step * i + n * n) % n; if (enabled[j]) { next = j; break; } }
    else if (event.key === "Home") next = enabled.indexOf(true);
    else if (event.key === "End") next = enabled.lastIndexOf(true);
    if (next < 0 || tabStop < 0) return;
    event.preventDefault();
    groupRef.current?.querySelectorAll('[role="radio"]')[next]?.focus();
    if (next !== activeIndex) onChange?.(options[next].value);
  };

  return (
    <div
      ref={groupRef}
      role="radiogroup"
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      onKeyDown={onKeyDown}
      className={cn(
        "inline-flex w-full flex-wrap gap-1 rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--muted))]/40 p-1",
        className,
      )}
    >
      {options.map((option, index) => {
        const active = index === activeIndex;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={!enabled[index]}
            tabIndex={index === tabStop ? 0 : -1}
            onClick={() => onChange?.(option.value)}
            style={{ flexGrow: grow[index], flexShrink: 1, flexBasis: basis }}
            className={cn(
              "min-w-0 break-words rounded-sm px-2 text-center text-sm font-medium leading-snug transition-colors motion-reduce:transition-none",
              variant === "subtle" ? "" : "sm:px-3",
              size === "lg" ? "min-h-11 py-2.5" : "min-h-8 py-1.5",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]",
              "disabled:cursor-not-allowed disabled:opacity-50",
              active
                ? variant === "subtle"
                  ? "bg-[hsl(var(--card))] text-[hsl(var(--foreground))] shadow-sm ring-1 ring-[hsl(var(--border))]"
                  : "bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)]"
                : "text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--card))]/60 hover:text-[hsl(var(--foreground))]",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
