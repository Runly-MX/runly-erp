// View switcher of Home 2.0 (Runly Fluid Design). A floating glass capsule; the
// selection is one soft lens that travels between tabs (motion layoutId, transform
// only) and takes each tab's own size. Arrow keys move between tabs (WAI-ARIA tabs).
// `bar`: the phone dock variant (icon over label, compact under 360 px).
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

export function HomeViewTabs({ view, onChange, bar = false, className }) {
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
      className={cn("fluid-glass relative inline-flex items-center rounded-full p-1", bar ? "w-full max-w-[22rem] justify-between" : "gap-0.5", className)}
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
              "relative isolate flex cursor-pointer items-center justify-center rounded-full outline-none transition-[color,transform] duration-200 ease-out focus-visible:ring-2 focus-visible:ring-(--brand-primary)/45 active:scale-[0.96] motion-reduce:active:scale-100",
              bar ? "h-[3.25rem] flex-1 flex-col gap-0.5 text-[11px] font-medium max-[359px]:h-11 max-[359px]:text-[0px]" : "h-9 gap-1.5 px-4 text-sm",
              active ? "font-medium text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]",
            )}
          >
            {active && <motion.span layoutId={bar ? "home-tab-bar" : "home-tab-pill"} transition={SPRING_SNAP} aria-hidden className="fluid-pill absolute inset-0 -z-10 rounded-full" />}
            <Icon
              size={bar ? 20 : 15}
              strokeWidth={active ? 2.2 : 1.8}
              aria-hidden
              className={cn("transition-[stroke-width,color] duration-200", active && bar && "text-(--brand-primary-text) dark:text-(--brand-primary-on-dark)")}
            />
            {/* Under 360 px the dock keeps icons only; the label stays for screen readers. */}
            <span className={bar ? "max-[359px]:sr-only" : undefined}>{bar ? shortLabel ?? label : label}</span>
          </button>
        );
      })}
    </div>
  );
}
