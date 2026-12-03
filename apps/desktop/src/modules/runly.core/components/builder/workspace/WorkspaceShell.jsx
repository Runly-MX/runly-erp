// Builder workspace — fullscreen layout: top bar, grouped navigation (resizable,
// collapsible; icon rail on tablet; sheet on phones), flexible content area and an
// optional right inspector (prepared for Phase 2, nothing renders while it is null).
// The shell owns no definition state: sections receive it from ModuleBuilderEditor.
import { useCallback, useRef, useState } from "react";
import { Button, Sheet, SheetContent, SheetHeader, SheetTitle, cn } from "@runly/ui";
import { PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from "lucide-react";
import { BUILDER_ICON, sectionById } from "../../../lib/builderWorkspaceNav";
import { WorkspaceNav } from "./WorkspaceNav";
import { NAV_MAX, NAV_MIN, useMediaQuery, useWorkspaceLayout } from "./useWorkspaceLayout";
import { useBuilderAccent } from "./BuilderScope";

export function WorkspaceShell({ topBar, section, onSelectSection, counts, issues, inspector = null, inspectorTitle = "Propiedades", inspectorWide = false, compactInspectorOpen = false, onCompactInspectorChange, fullBleed = false, navOpen, onNavOpenChange, children }) {
  const [layout, patchLayout] = useWorkspaceLayout();
  const isPhone = useMediaQuery("(max-width: 767px)");
  const isTablet = useMediaQuery("(min-width: 768px) and (max-width: 1023px)");
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const compact = isTablet || (!isPhone && layout.navCollapsed);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef(null);

  useBuilderAccent();

  const startDrag = useCallback((event) => {
    event.preventDefault();
    dragRef.current = { x: event.clientX, width: layout.navWidth };
    setDragging(true);
    const move = (e) => patchLayout({ navWidth: Math.min(NAV_MAX, Math.max(NAV_MIN, dragRef.current.width + e.clientX - dragRef.current.x)) });
    const up = () => { setDragging(false); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }, [layout.navWidth, patchLayout]);

  const onHandleKey = (event) => {
    if (event.key === "ArrowLeft") patchLayout({ navWidth: Math.max(NAV_MIN, layout.navWidth - 16) });
    if (event.key === "ArrowRight") patchLayout({ navWidth: Math.min(NAV_MAX, layout.navWidth + 16) });
  };

  const navProps = { section, counts, issues };
  const BuilderIcon = BUILDER_ICON;
  return (
    <div className="builder-ws flex h-full min-h-0 flex-col">
      {topBar}
      <div className="flex min-h-0 flex-1">
        {!isPhone && (
          <aside
            className="relative flex shrink-0 flex-col border-r border-[hsl(var(--border))] bg-[hsl(var(--card))]"
            style={{ width: compact ? 56 : layout.navWidth }}
          >
            <div className="min-h-0 flex-1 overflow-y-auto">
              <WorkspaceNav {...navProps} compact={compact} onSelect={onSelectSection} />
            </div>
            {!isTablet && (
              <div className={cn("flex border-t border-[hsl(var(--border))] p-1.5", compact ? "justify-center" : "justify-end")}>
                <Button type="button" size="icon" variant="ghost" aria-label={compact ? "Expandir navegación" : "Plegar navegación"} onClick={() => patchLayout({ navCollapsed: !layout.navCollapsed })}>
                  {compact ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
                </Button>
              </div>
            )}
            {!compact && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Ajustar ancho de la navegación"
                aria-valuenow={layout.navWidth}
                aria-valuemin={NAV_MIN}
                aria-valuemax={NAV_MAX}
                tabIndex={0}
                onPointerDown={startDrag}
                onKeyDown={onHandleKey}
                className={cn("absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none hover:bg-[var(--builder-accent-soft)] focus-visible:bg-[var(--builder-accent-soft)] focus-visible:outline-none", dragging && "bg-[var(--builder-accent-soft)]")}
              />
            )}
          </aside>
        )}

        <main id="builder-workspace-main" tabIndex={-1} className={cn("min-w-0 flex-1 focus:outline-none", fullBleed ? "flex flex-col overflow-hidden" : "overflow-y-auto overscroll-contain")}>
          {fullBleed ? <><h1 className="sr-only">{sectionById(section)?.label}</h1>{children}</> : <div className="mx-auto w-full max-w-6xl p-4 pb-[calc(6rem+var(--sab))] md:p-6 md:pb-[calc(1.5rem+var(--sab))]">{children}</div>}
        </main>

        {inspector && isDesktop && (
          layout.inspectorOpen ? (
            <aside aria-label={inspectorTitle} className={cn("flex shrink-0 flex-col border-l border-[hsl(var(--border))] bg-[hsl(var(--card))]", inspectorWide ? "w-96" : "w-80")}>
              <div className="flex h-11 items-center justify-between border-b border-[hsl(var(--border))] px-3">
                <h2 className="text-sm font-semibold">{inspectorTitle}</h2>
                <Button type="button" size="icon" variant="ghost" aria-label="Plegar propiedades" onClick={() => patchLayout({ inspectorOpen: false })}><PanelRightClose className="h-4 w-4" /></Button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-3 pb-24 pr-[4.5rem]">{inspector}</div>
            </aside>
          ) : (
            <div className="border-l border-[hsl(var(--border))] bg-[hsl(var(--card))] p-1.5">
              <Button type="button" size="icon" variant="ghost" aria-label="Mostrar propiedades" onClick={() => patchLayout({ inspectorOpen: true })}><PanelRightOpen className="h-4 w-4" /></Button>
            </div>
          )
        )}
      </div>

      {inspector && !isDesktop && (
        <Sheet open={compactInspectorOpen} onOpenChange={onCompactInspectorChange}>
          <SheetContent side={isPhone ? "bottom" : "right"} className={cn("builder-ws p-0", isPhone ? "max-h-[85dvh]" : "w-[26rem] max-w-full")}>
            <SheetHeader className="px-4 pt-1"><SheetTitle>{inspectorTitle}</SheetTitle></SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto p-3 pb-[calc(1rem+var(--sab))]">{inspector}</div>
          </SheetContent>
        </Sheet>
      )}

      {isPhone && (
        <Sheet open={Boolean(navOpen)} onOpenChange={onNavOpenChange}>
          <SheetContent side="left" className="builder-ws p-0">
            <SheetHeader className="px-4 pt-1">
              <SheetTitle className="flex items-center gap-2"><BuilderIcon className="h-4 w-4 text-[var(--builder-accent-text)]" aria-hidden="true" />Secciones</SheetTitle>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <WorkspaceNav {...navProps} onSelect={(id) => { onSelectSection(id); onNavOpenChange?.(false); }} />
            </div>
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
