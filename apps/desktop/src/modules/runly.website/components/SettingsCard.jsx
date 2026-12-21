const TONES = {
  blue: 'bg-sky-500/12 text-sky-600 dark:text-sky-400',
  violet: 'bg-blue-500/12 text-blue-600 dark:text-blue-400',
  emerald: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
  amber: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
}

const SCOPE = { company: 'Toda la empresa', site: 'Solo este sitio' }

// Settings section: title, purpose, where the setting applies (company-wide or this site) and an optional status.
// `icon` and `tone` are accepted for older call sites and ignored.
export function SettingsCard({ title, description, status, scope, children }) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))]">
      <header className="flex flex-wrap items-start gap-3 border-b border-[hsl(var(--border))] p-4 md:p-5">
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">{title}{scope && <span className="rounded-full bg-[hsl(var(--muted))] px-2 py-0.5 text-[11px] font-medium text-[hsl(var(--muted-foreground))]">{SCOPE[scope]}</span>}</h2>
          {description && <p className="mt-0.5 text-sm text-[hsl(var(--muted-foreground))]">{description}</p>}
        </div>
        {status && <div className="shrink-0">{status}</div>}
      </header>
      <div className="p-4 md:p-5">{children}</div>
    </section>
  )
}
