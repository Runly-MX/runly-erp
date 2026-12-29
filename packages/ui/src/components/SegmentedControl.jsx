import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "../lib/utils.js";
import { observeWidth, optionText, segmentedFit, segmentedPresentation } from "../lib/segmented-layout.js";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "./DropdownMenu.jsx";

// Single choice among a few fixed options (docs/developers/componentes.md, docs/RUNLY_UI_ADAPTIVE_CONTROLS.md).
// layout "auto" (default): every option visible in one row while they fit the width the control really gets, a
// compact dropdown (selected value + menu with descriptions) when they do not. Explicit: "row" (always one row),
// "scroll" (one row that scrolls: navigation, view switches, filters), "stack" (all options with their
// descriptions, one per line), "dropdown" (always compact). Fit is measured on an inert hidden copy of the row that
// stays in layout, through one ResizeObserver shared by every instance; changing presentation never calls onChange.
// option: { value, label, description?, icon?, disabled? }. size "lg": 44px touch targets. variant "subtle": neutral
// raised active option for dense panels.
export function SegmentedControl({ options = [], value, onChange, disabled = false, className, ariaLabel, size = "md", variant = "solid", layout = "auto" }) {
  const rootRef = useRef(null);
  const measureRef = useRef(null);
  const fitsRef = useRef(true);
  const refocus = useRef(false);
  const [fits, setFits] = useState(true);
  const [mark, setMark] = useState(null); // where the selected option sits: { x, w, y, h }
  const measured = layout === "auto";
  const labelsKey = options.map(optionText).join("\u0000");

  useLayoutEffect(() => {
    const box = measureRef.current;
    const row = box?.firstElementChild;
    if (!measured || !row) return undefined;
    // box: the width the control gets; row: the options at natural width (changes with fonts and text size).
    const update = () => {
      const pad = parseFloat(getComputedStyle(box).paddingLeft) * 2; // the track's p-1, in the current text size
      const next = row.getBoundingClientRect().width <= box.getBoundingClientRect().width - 2 - pad; // 2 = border
      if (next === fitsRef.current) return;
      refocus.current = rootRef.current?.contains(document.activeElement) ?? false;
      fitsRef.current = next;
      setFits(next);
    };
    update();
    const stopBox = observeWidth(box, update);
    const stopRow = observeWidth(row, update);
    return () => { stopBox(); stopRow(); };
  }, [measured, labelsKey]);

  const presentation = segmentedPresentation(layout, measured ? fits : true);

  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    rootRef.current?.querySelector("[data-focus-target]")?.focus();
  }, [presentation]);

  const { grow } = segmentedFit(options);
  const enabled = options.map((o) => !disabled && !o.disabled);
  const activeIndex = options.findIndex((o) => o.value === value);
  const selected = options[activeIndex];
  const tabStop = activeIndex >= 0 && enabled[activeIndex] ? activeIndex : enabled.indexOf(true);
  const lg = size === "lg";

  // The selection is one element that slides to the chosen option (same look as ChipTabs).
  useLayoutEffect(() => {
    const group = rootRef.current?.querySelector('[role="radiogroup"]');
    const update = () => {
      const node = group?.querySelectorAll('[role="radio"]')[activeIndex];
      const next = node && { x: node.offsetLeft, w: node.offsetWidth, y: node.offsetTop, h: node.offsetHeight };
      setMark((prev) => (prev && next && ["x", "w", "y", "h"].every((k) => prev[k] === next[k]) ? prev : next ?? null));
    };
    update();
    const stops = group ? [group, ...group.querySelectorAll('[role="radio"]')].map((node) => observeWidth(node, update)) : [];
    return () => stops.forEach((stop) => stop());
  }, [activeIndex, presentation, labelsKey, size]);

  const optionPad = cn("px-2", variant === "subtle" ? "" : "sm:px-3");
  const iconOf = (o) => (o.icon ? <o.icon className="h-4 w-4 shrink-0" aria-hidden="true" /> : null);

  const onKeyDown = (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const n = options.length;
    let next = -1;
    if (step) for (let i = 1; i <= n; i++) { const j = (tabStop + step * i + n * n) % n; if (enabled[j]) { next = j; break; } }
    else if (event.key === "Home") next = enabled.indexOf(true);
    else if (event.key === "End") next = enabled.lastIndexOf(true);
    if (next < 0 || tabStop < 0) return;
    event.preventDefault();
    const radio = rootRef.current?.querySelectorAll('[role="radio"]')[next];
    radio?.focus();
    radio?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    if (next !== activeIndex) onChange?.(options[next].value);
  };

  // Full muted track + a raised selected option: the selection must read at a glance in light and dark.
  const track = "rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--muted))]/60 p-1";
  const focusRing = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]";
  const markTone = variant === "subtle"
    ? "bg-[hsl(var(--card))] shadow-sm ring-1 ring-[hsl(var(--foreground)/0.1)] dark:bg-[hsl(var(--foreground)/0.2)] dark:ring-[hsl(var(--foreground)/0.14)]"
    : "bg-[var(--brand-solid,var(--brand-primary))] shadow-md shadow-black/15";
  const activeTone = variant === "subtle" ? "font-semibold text-[hsl(var(--foreground))]" : "font-semibold text-[var(--brand-primary-foreground)]";

  let body;
  if (presentation === "dropdown") {
    body = (
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <button
            type="button"
            data-focus-target=""
            aria-label={ariaLabel ? `${ariaLabel}: ${selected ? optionText(selected) : "sin elegir"}` : undefined}
            className={cn(
              "group flex w-full items-center gap-2 text-left text-sm font-medium text-[hsl(var(--foreground))] transition-colors motion-reduce:transition-none",
              track, "px-3", lg ? "min-h-11 py-2.5" : "min-h-9 py-1.5",
              "hover:bg-[hsl(var(--foreground)/0.06)] data-[state=open]:bg-[hsl(var(--foreground)/0.06)]",
              focusRing, "disabled:cursor-not-allowed disabled:opacity-50",
            )}
          >
            {selected && iconOf(selected)}
            <span className="min-w-0 flex-1 break-words">{selected ? selected.label : <span className="text-[hsl(var(--muted-foreground))]">Elegir</span>}</span>
            <ChevronDown className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))] transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" aria-label={ariaLabel} className="min-w-[var(--radix-dropdown-menu-trigger-width)]">
          <DropdownMenuRadioGroup value={activeIndex >= 0 ? String(activeIndex) : ""} onValueChange={(i) => onChange?.(options[Number(i)].value)}>
            {options.map((option, index) => (
              <DropdownMenuRadioItem key={option.value} value={String(index)} disabled={!enabled[index]} className={cn("items-start", lg ? "min-h-11 py-2.5" : "py-2")}>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex items-center gap-2 font-medium">{iconOf(option)}{option.label}</span>
                  {option.description && <span className="whitespace-normal text-xs leading-snug text-[hsl(var(--muted-foreground))]">{option.description}</span>}
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  } else {
    const stack = presentation === "stack";
    const scroll = layout === "scroll";
    body = (
      <div
        role="radiogroup"
        aria-label={ariaLabel}
        aria-disabled={disabled || undefined}
        onKeyDown={onKeyDown}
        className={cn(
          "relative flex w-full gap-1", track,
          stack && "flex-col",
          scroll && "snap-x overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        )}
      >
        {mark && (
          <span
            aria-hidden="true"
            className={cn("pointer-events-none absolute left-0 top-0 rounded-xl transition-[transform,width,height] duration-250 ease-out motion-reduce:transition-none", markTone, disabled && "opacity-50")}
            style={{ width: mark.w, height: mark.h, transform: `translate(${mark.x}px, ${mark.y}px)` }}
          />
        )}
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
              data-focus-target={index === tabStop ? "" : undefined}
              onClick={() => onChange?.(option.value)}
              style={layout === "row" ? { flex: `${grow[index]} 1 0%` } : undefined}
              className={cn(
                "relative z-10 min-w-0 break-words rounded-xl text-sm font-medium leading-snug transition-colors motion-reduce:transition-none",
                optionPad, lg ? "min-h-11 py-2.5" : "min-h-8 py-1.5",
                stack ? "px-3 text-left" : "text-center",
                // scroll: fill the row while the options fit, never shrink below their label (then the row scrolls)
                scroll ? "flex-auto shrink-0 snap-start whitespace-nowrap" : layout === "row" ? "" : "flex-auto",
                focusRing, "disabled:cursor-not-allowed disabled:opacity-50",
                active ? cn(activeTone, !mark && markTone) : "text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--foreground)/0.06)] hover:text-[hsl(var(--foreground))]",
              )}
            >
              {option.icon && <option.icon className="mr-1.5 inline h-4 w-4 align-[-3px]" aria-hidden="true" />}
              {option.label}
              {stack && option.description && <span className={cn("mt-0.5 block text-xs font-normal", active && variant !== "subtle" ? "opacity-90" : "text-[hsl(var(--muted-foreground))]")}>{option.description}</span>}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div ref={rootRef} data-presentation={presentation} className={cn("inline-flex w-full min-w-0 max-w-full flex-col align-middle", className)}>
      {measured && (
        // Same row at natural width, laid out but invisible and inert. Its width is the control's, never its content's.
        <div ref={measureRef} aria-hidden="true" inert className="pointer-events-none invisible h-0 overflow-hidden whitespace-nowrap border border-transparent px-1">
          <div className="flex w-max gap-1">
          {options.map((option) => {
            // Text labels are drawn by ::before so the copy adds no text nodes (getByText in E2E scripts stays unique).
            const text = typeof option.label === "string" || typeof option.label === "number";
            return (
              <button
                key={option.value}
                type="button"
                tabIndex={-1}
                data-label={text ? String(option.label) : undefined}
                className={cn("flex-none text-sm font-semibold leading-snug", optionPad, text && "before:content-[attr(data-label)]")}
              >
                {option.icon && <option.icon className="mr-1.5 inline h-4 w-4 align-[-3px]" aria-hidden="true" />}
                {text ? null : option.label}
              </button>
            );
          })}
          </div>
        </div>
      )}
      {body}
      {presentation !== "stack" && selected?.description && (
        <p className="mt-1.5 text-sm text-[hsl(var(--muted-foreground))]">{selected.description}</p>
      )}
    </div>
  );
}
