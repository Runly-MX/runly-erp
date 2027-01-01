import { ArrowLeft } from "lucide-react";
import { cn } from "../lib/utils.js";
import { PageHeaderCollapsing } from "./PageHeaderCollapsing.jsx";

// context           what this screen belongs to when the breadcrumb does not
//                   say it (event, course, role); drawn before the description.
// collapseOnScroll  shrinks into one thin row (back, title, actions) while
//                   the content scrolls; full header again at the top.
//                   Default: on for detail/form screens (headers with
//                   `onBack`), off elsewhere. Pass false to opt out.
// sticky            with collapseOnScroll: sticks to the top of its scroll
//                   container and reserves the lost height (no layout jump).
//                   Default: on when collapseOnScroll was turned on by default.
// collapsed         with collapseOnScroll: controlled state for a header that
//                   sits above a separate scroll pane (see useScrollCollapse).
export function PageHeader({
  eyebrow,
  title,
  description: descriptionProp,
  context = null,
  actions,
  compact,
  onBack,
  backLabel = "Volver",
  loading,
  className,
  collapseOnScroll,
  sticky,
  collapsed,
}) {
  const description = context ? (
    <>
      <span className="mr-2 font-medium text-[hsl(var(--foreground))]">{context}</span>
      {descriptionProp}
    </>
  ) : descriptionProp;
  const autoCollapse = collapseOnScroll === undefined && Boolean(onBack);
  if (collapseOnScroll || autoCollapse) {
    return (
      <PageHeaderCollapsing
        title={title} description={description} actions={actions} compact={compact}
        onBack={onBack} backLabel={backLabel} loading={loading} sticky={sticky ?? autoCollapse} collapsed={collapsed} className={className}
      />
    );
  }

  const backButton = onBack && (
    <button
      type="button"
      onClick={onBack}
      className="flex items-center gap-1 text-xs text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] mb-1.5 transition-colors"
    >
      <ArrowLeft size={11} />
      {backLabel}
    </button>
  );

  if (compact) {
    return (
      <div
        data-page-header=""
        className={cn(
          "flex items-center justify-between gap-4 pb-4",
          className,
        )}
      >
        <div className="min-w-0">
          {backButton}
          {(context || eyebrow) && (
            <p className="text-xs text-[hsl(var(--muted-foreground))] mb-0.5 truncate">
              {context || eyebrow}
            </p>
          )}
          {loading ? (
            <div className="h-6 w-40 rounded-lg bg-[hsl(var(--muted))] animate-pulse" />
          ) : (
            <h1 className="text-xl font-semibold tracking-tight text-[hsl(var(--foreground))] truncate">
              {title}
            </h1>
          )}
        </div>
        {actions && (
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 [&>*]:min-w-0">
            {actions}
          </div>
        )}
      </div>
    );
  }

  // `eyebrow` is not drawn here: it names the module, which the breadcrumb already does.
  return (
    <div
      data-page-header=""
      className={cn(
        "flex flex-col gap-3 pb-4 sm:flex-row sm:items-center sm:justify-between",
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        {backButton}
        {loading ? (
          <div className="h-7 w-44 rounded-md bg-[hsl(var(--muted))] animate-pulse" />
        ) : (
          <div className="flex min-w-0 flex-col gap-x-3 sm:flex-row sm:items-baseline">
            <h1 className="min-w-0 text-xl font-bold tracking-tight text-[hsl(var(--foreground))] sm:max-w-[60%] sm:shrink-0 sm:truncate">
              {title}
            </h1>
            {description && (
              <p
                className="min-w-0 text-sm text-[hsl(var(--muted-foreground))] sm:truncate"
                title={typeof description === "string" ? description : undefined}
              >
                {description}
              </p>
            )}
          </div>
        )}
      </div>
      {actions && (
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:justify-end [&>*]:min-w-0">
          {actions}
        </div>
      )}
    </div>
  );
}
