// Shared header of every site section: title, one line of purpose and the section's primary actions. Flat on purpose:
// the context bar above already names the site, so no tile, tint or banner repeats it. `icon` and `tone` are accepted
// for older call sites and ignored.
export function SiteSectionHeader({ title, description, actions, meta }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-[hsl(var(--border))] pb-4">
      <div className="min-w-0 flex-1 basis-64">
        <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-[hsl(var(--muted-foreground))]">{description}</p>}
        {meta && <div className="mt-2 flex flex-wrap items-center gap-2">{meta}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}
