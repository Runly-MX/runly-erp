// View switcher of Home 2.0. One indicator element moves to the picked tab
// (motion layoutId, transform only), so the selection reads as a single object
// travelling, not two states swapping. Arrow keys move between tabs (WAI-ARIA tabs).
import { useRef } from "react";
import { motion } from "motion/react";
import { Home, LayoutGrid, LayoutPanelLeft } from "lucide-react";
import { cn } from "@runly/ui";
import { SPRING_SNAP } from "../../lib/motion";

export const HOME_TABS = [
  { id: "inicio", label: "Inicio", icon: Home },
  { id: "space", label: "Mi espacio", icon: LayoutPanelLeft },
  { id: "apps", label: "Aplicaciones", shortLabel: "Apps", icon: LayoutGrid },
];

export function HomeViewTabs({ view, onChange, bar = false }) {
  const listRef = useRef(null);

  function onKeyDown(e) {
    const i = HOME_TABS.findIndex((t) => t.id === view);
    const next = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? HOME_TABS.length - 1 : null;
    if (next == null) return;
    e.preventDefault();
    const tab = HOME_TABS[(next + HOME_TABS.length) % HOME_TABS.length];
    onChange(tab.id);
    listRef.current?.querySelector(`[data-tab="${tab.id}"]`)?.focus();
  }

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label="Vistas de Inicio"
      onKeyDown={onKeyDown}
      className={
        bar
          ? "grid grid-cols-3"
          : "inline-flex items-center gap-0.5 rounded-lg border border-[hsl(var(--border))]/70 bg-[hsl(var(--muted))]/70 p-1 shadow-[inset_0_1px_2px_rgb(0_0_0/0.04)]"
      }
    >
      {HOME_TABS.map(({ id, label, shortLabel, icon: Icon }) => {
        const active = id === view;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            data-tab={id}
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(id)}
            className={cn(
              "relative isolate flex cursor-pointer items-center justify-center outline-none transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50",
              bar
                ? cn("min-h-14 flex-col gap-0.5 text-[11px] font-medium active:scale-[0.96] motion-reduce:active:scale-100", active ? "text-(--brand-primary)" : "text-[hsl(var(--muted-foreground))]")
                : cn("h-8 gap-1.5 rounded-md px-3.5 text-sm", active ? "font-medium text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"),
            )}
          >
            {active &&
              (bar ? (
                <motion.span layoutId="home-tab-bar" transition={SPRING_SNAP} aria-hidden className="absolute top-0 h-0.5 w-10 rounded-full bg-(--brand-primary)" />
              ) : (
                <motion.span
                  layoutId="home-tab-pill"
                  transition={SPRING_SNAP}
                  aria-hidden
                  className="absolute inset-0 -z-10 rounded-md bg-[hsl(var(--card))] shadow-[0_1px_2px_rgb(0_0_0/0.08),0_2px_8px_-4px_rgb(0_0_0/0.12)] dark:bg-[hsl(var(--foreground)/0.1)]"
                />
              ))}
            <Icon size={bar ? 20 : 15} strokeWidth={active ? 2.2 : 1.8} aria-hidden className="transition-[stroke-width] duration-150" />
            {bar ? shortLabel ?? label : label}
          </button>
        );
      })}
    </div>
  );
}
