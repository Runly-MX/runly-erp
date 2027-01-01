import { useState } from "react";
import { ChevronRight, Loader2, MoreHorizontal, Share2 } from "lucide-react";
import { cn } from "../lib/utils.js";
import { useScrollCollapse } from "../hooks/useScrollCollapse.js";
import { Button } from "./Button.jsx";
import { RecordShareDialog } from "./RecordShareDialog.jsx";
import { recordShareUrl } from "../lib/record-share.js";
import { soloMenuAction } from "../lib/record-actions.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./DropdownMenu.jsx";

// Sticky header of a record screen (detail / create / edit): breadcrumb,
// title + subtitle and the action buttons. It wraps instead of overflowing, so
// it works in narrow windows and split panes.
//
// crumbs   [{ label, onClick?, href? }]  last one is the current page
// actions  [{ key, label, icon?, onClick?, type?, form?, variant?, loading?,
//             disabled?, hidden?, destructive?, placement? }]
//   placement "bar" (default): button always visible.
//             "collapse": ghost button from `sm` up, inside "Más acciones" below it.
//             "menu": always inside "Más acciones" (destructive ones go last).
// share    { title, url?, content? } adds "Compartir". url undefined: the current
//   page; null: no internal link. content: the module's links without an account.
// collapseOnScroll  default on (with sticky): once the content scrolls, the
//   breadcrumb and subtitle fold away and the header becomes one thin row.
//   Pass false to keep the full header.
// titleOnScroll  for screens whose content already opens with the title: crumbs
//   and actions share one row, and the title takes the crumbs' place on scroll.
export function RecordHeader({
  crumbs = [],
  title,
  subtitle = null,
  badge = null,
  actions = [],
  share = null,
  sticky = true,
  bleed = false,
  collapseOnScroll = true,
  titleOnScroll = false,
  className,
}) {
  const scroll = useScrollCollapse({ enabled: collapseOnScroll && sticky, reserve: true });
  const collapsed = scroll.collapsed;
  const fold = cn(
    "overflow-hidden transition-[max-height,opacity] duration-200 ease-out motion-reduce:transition-none",
    collapsed ? "max-h-0 opacity-0" : "max-h-24 opacity-100",
  );
  const [shareOpen, setShareOpen] = useState(false);
  const allActions = share && !actions.some((action) => action?.key === "share")
    ? [...actions, { key: "share", label: "Compartir", icon: <Share2 className="h-4 w-4" />, placement: "collapse", onClick: () => setShareOpen(true) }]
    : actions;
  const visible = allActions.filter((action) => action && !action.hidden);
  const bar = visible.filter((a) => (a.placement ?? "bar") === "bar");
  const collapse = visible.filter((a) => a.placement === "collapse");
  const menu = visible.filter((a) => a.placement === "menu");
  const safeMenu = menu.filter((a) => !a.destructive);
  const dangerMenu = menu.filter((a) => a.destructive);
  const hasMenu = collapse.length + menu.length > 0;
  const solo = soloMenuAction(menu);

  const renderMenuItem = (action, extraClass) => (
    <DropdownMenuItem
      key={action.key ?? action.label}
      disabled={action.disabled || action.loading}
      onSelect={() => action.onClick?.()}
      className={cn(action.destructive && "text-red-600 focus:text-red-600", extraClass)}
    >
      {action.icon ? <span className="mr-2 inline-flex">{action.icon}</span> : null}
      {action.label}
    </DropdownMenuItem>
  );

  const crumbNav = crumbs.length > 0 ? (
    <nav aria-label="Ruta" className={cn("flex min-w-0 flex-wrap items-center gap-1 text-xs text-[hsl(var(--muted-foreground))]", !titleOnScroll && "mb-1")}>
      {crumbs.map((crumb, index) => {
        const last = index === crumbs.length - 1;
        const interactive = !last && (crumb.onClick || crumb.href);
        const text = "max-w-[16rem] truncate";
        return (
          <span key={`${crumb.label}-${index}`} className="flex min-w-0 items-center gap-1">
            {index > 0 ? <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" /> : null}
            {interactive ? (
              <a
                href={crumb.href ?? "#"}
                onClick={(event) => {
                  if (!crumb.onClick) return;
                  event.preventDefault();
                  crumb.onClick();
                }}
                className={cn(text, "hover:text-[hsl(var(--foreground))] hover:underline")}
              >
                {crumb.label}
              </a>
            ) : (
              <span className={cn(text, last && "text-[hsl(var(--foreground))]")} aria-current={last ? "page" : undefined}>
                {crumb.label}
              </span>
            )}
          </span>
        );
      })}
    </nav>
  ) : null;

  return (
    <>
    {collapseOnScroll && sticky ? <div ref={scroll.sentinelRef} aria-hidden="true" className="pointer-events-none my-0!" /> : null}
    <header
      ref={scroll.targetRef}
      data-record-header=""
      data-collapsed={collapsed ? "" : undefined}
      className={cn(
        "border-b border-transparent",
        // One constant height with titleOnScroll, so the content never jumps.
        titleOnScroll ? "py-2" : "py-3",
        collapseOnScroll && "transition-[padding,box-shadow] duration-200 ease-out motion-reduce:transition-none",
        sticky && "sticky top-0 z-20",
        // Its glass needs some air around the text; on phones the page margin is enough.
        bleed ? "-mx-4 px-4 md:-mx-6 md:px-6" : "-mx-2 rounded-b-xl px-2 md:-mx-3 md:px-3",
        className,
        scroll.stuck && "border-[hsl(var(--border))]/60 bg-[hsl(var(--background))]/70 shadow-sm backdrop-blur-xl backdrop-saturate-150",
        collapsed && !titleOnScroll && "py-1.5",
      )}
    >
      {!titleOnScroll && crumbNav ? (
        <div className={collapseOnScroll ? fold : undefined} inert={collapsed}>
          {crumbNav}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {titleOnScroll ? (
          <div className="flex min-h-9 min-w-0 flex-1 items-center gap-2">
            {collapsed ? (
              // The page already has this heading; here it is only a visual echo.
              <div aria-hidden="true" className="flex min-w-0 items-center gap-2">
                <span className="truncate text-base font-semibold tracking-tight text-[hsl(var(--foreground))]">{title}</span>
                {badge}
              </div>
            ) : crumbNav}
          </div>
        ) : (
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <h1
                className={cn(
                  "truncate font-semibold tracking-tight text-[hsl(var(--foreground))]",
                  collapseOnScroll && "transition-[font-size,line-height] duration-200 ease-out motion-reduce:transition-none",
                  collapsed ? "text-base" : "text-xl",
                )}
              >
                {title}
              </h1>
              {badge}
            </div>
            {subtitle ? (
              <div className={collapseOnScroll ? fold : undefined} inert={collapsed}>
                <p className="truncate text-sm text-[hsl(var(--muted-foreground))]">{subtitle}</p>
              </div>
            ) : null}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {collapse.map((action) => (
            <Button
              key={action.key ?? action.label}
              type="button"
              variant="ghost"
              size="sm"
              disabled={action.disabled || action.loading}
              onClick={() => action.onClick?.()}
              className="hidden sm:inline-flex"
            >
              {action.icon}
              {action.label}
            </Button>
          ))}
          {solo ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={solo.disabled || solo.loading}
              onClick={() => solo.onClick?.()}
              className={cn("hidden sm:inline-flex", solo.destructive && "text-red-600 hover:text-red-600")}
            >
              {solo.icon}
              {solo.label}
            </Button>
          ) : null}
          {hasMenu ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label="Más acciones"
                  className={cn((menu.length === 0 || solo) && "sm:hidden")}
                >
                  <MoreHorizontal className="h-4 w-4" />
                  <span className="hidden sm:inline">Más acciones</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {collapse.map((action) => renderMenuItem(action, "sm:hidden"))}
                {safeMenu.map((action) => renderMenuItem(action))}
                {dangerMenu.length > 0 && collapse.length + safeMenu.length > 0 ? <DropdownMenuSeparator /> : null}
                {dangerMenu.map((action) => renderMenuItem(action))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {bar.map((action) => (
            <Button
              key={action.key ?? action.label}
              type={action.type ?? "button"}
              form={action.form}
              size="sm"
              variant={action.variant ?? (action.type === "submit" ? "default" : "outline")}
              disabled={action.disabled || action.loading}
              onClick={action.onClick ? () => action.onClick() : undefined}
            >
              {action.loading ? <Loader2 className="animate-spin" /> : action.icon}
              {action.label}
            </Button>
          ))}
        </div>
      </div>
    </header>
    {share && shareOpen ? (
      <RecordShareDialog
        open={shareOpen}
        onOpenChange={setShareOpen}
        title={share.title}
        url={share.url === null ? null : recordShareUrl(share.url ?? window.location.href, window.location.origin)}
      >
        {share.content}
      </RecordShareDialog>
    ) : null}
    </>
  );
}
