import { ArrowLeft } from "lucide-react";
import { cn } from "../lib/utils.js";
import { useScrollCollapse } from "../hooks/useScrollCollapse.js";

const EASE = "duration-200 ease-out motion-reduce:transition-none";

// PageHeader with `collapseOnScroll`: shrinks into a single thin row (back,
// title, actions) once the content scrolls past a small threshold, and grows
// back at the top. See PageHeader.jsx for the props.
export function PageHeaderCollapsing({
  title,
  description,
  actions,
  compact,
  onBack,
  backLabel = "Volver",
  loading,
  sticky = false,
  collapsed: controlled,
  className,
}) {
  const external = typeof controlled === "boolean";
  const scroll = useScrollCollapse({ enabled: !external, reserve: sticky });
  const collapsed = external ? controlled : scroll.collapsed;

  // The description fades and collapse to nothing (inert so their
  // controls leave the tab order while hidden).
  const fold = (extra) =>
    cn(
      "min-w-0 overflow-hidden transition-[max-height,opacity]",
      EASE,
      collapsed ? "max-h-0 max-w-0 basis-0 opacity-0" : "max-h-60 basis-full opacity-100",
      extra,
    );

  return (
    <>
      {external ? null : <div ref={scroll.sentinelRef} aria-hidden="true" className="pointer-events-none my-0!" />}
      <header
        ref={scroll.targetRef}
        data-page-header=""
        data-collapsed={collapsed ? "" : undefined}
        className={cn(
          "flex gap-x-4 gap-y-3 border-b border-transparent",
          "transition-[padding,box-shadow,border-color]",
          EASE,
          sticky && "sticky top-0 z-20",
          "pb-4",
          collapsed
            ? "flex-row items-center justify-between"
            : "flex-col sm:flex-row sm:items-center sm:justify-between",
          className,
          (collapsed || (sticky && scroll.stuck)) && "border-[hsl(var(--border))]/60 bg-[hsl(var(--background))]/70 shadow-sm backdrop-blur-xl backdrop-saturate-150",
          collapsed && "py-2",
        )}
      >
        <div className={cn("flex min-w-0 flex-1 flex-wrap gap-x-3", collapsed || compact ? "items-center" : "items-baseline", collapsed ? "gap-y-0" : "gap-y-1")}>
          {onBack ? (
            <div className={collapsed ? "shrink-0" : "basis-full"}>
              <button
                type="button"
                onClick={onBack}
                className="flex items-center gap-1 rounded-md text-xs text-[hsl(var(--muted-foreground))] transition-colors hover:text-[hsl(var(--foreground))]"
              >
                <ArrowLeft size={11} />
                {backLabel}
              </button>
            </div>
          ) : null}
          {loading ? (
            <div className={cn("rounded-lg skeleton relative", collapsed ? "h-5 w-32" : "h-7 w-44")} />
          ) : (
            <h1
              className={cn(
                "min-w-0 tracking-tight text-[hsl(var(--foreground))] transition-[font-size,line-height]",
                EASE,
                collapsed
                  ? "flex-1 basis-0 truncate text-base font-semibold"
                  : cn("text-xl", compact ? "basis-full truncate font-semibold" : "basis-full font-bold sm:max-w-[60%] sm:basis-auto sm:truncate"),
              )}
            >
              {title}
            </h1>
          )}
          {description && !loading ? (
            <div className={fold(cn("text-sm leading-relaxed text-[hsl(var(--muted-foreground))]", !compact && "sm:basis-0 sm:flex-1"))} inert={collapsed}>
              <div className={compact ? "max-w-2xl" : "sm:truncate"} title={typeof description === "string" ? description : undefined}>{description}</div>
            </div>
          ) : null}
        </div>
        {actions ? (
          <div
            className={cn(
              "flex min-w-0 shrink-0 flex-wrap items-center justify-end gap-2 [&>*]:min-w-0",
              !collapsed && !compact && "w-full justify-start sm:w-auto sm:justify-end",
            )}
          >
            {actions}
          </div>
        ) : null}
      </header>
    </>
  );
}
