// A MirAI answer that carries data (metadata.resultBlocks, written by show_query_result):
// a short table, a total or a grouped list, with a button that opens the full list in its
// module. The server already applied the person's permissions; this only draws it.
import { useNavigate } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { ModuleNavIcon, cn } from "@runly/ui";

const fmt = (n) => new Intl.NumberFormat("es-MX").format(n ?? 0);

export function MiraiResultCard({ block, className }) {
  const navigate = useNavigate();
  const { source } = block;
  const many = source.noun?.[1] ?? "registros";
  const open = (to) => navigate(to);
  return (
    <section aria-label={block.title} className={cn("w-full max-w-[34rem] overflow-hidden rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] text-sm", className)}>
      <header className="flex items-center gap-2 px-3.5 pt-3">
        <ModuleNavIcon name={source.icon} size={16} />
        <h4 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[hsl(var(--foreground))]">{block.title}</h4>
        {block.total != null && <span className="shrink-0 text-xs text-[hsl(var(--muted-foreground))]">{fmt(block.total)} {block.total === 1 ? source.noun?.[0] ?? "registro" : many}</span>}
      </header>
      {block.kind === "number" && (
        <p className="px-3.5 py-3 text-2xl font-semibold tabular-nums text-[hsl(var(--foreground))]">{fmt(block.total)}<span className="ml-2 text-sm font-normal text-[hsl(var(--muted-foreground))]">{source.countLabel}</span></p>
      )}
      {block.rows?.length > 0 && (
        <ul className="mt-2 divide-y divide-[hsl(var(--border))]">
          {block.rows.map((row) => {
            const [first, ...rest] = source.columns;
            const to = source.record ? source.record.replace("{id}", row.id) : null;
            const subtitle = rest.map((c) => row[c.key]).filter(Boolean).join(" · ");
            return (
              <li key={row.id}>
                <button type="button" disabled={!to} onClick={() => to && open(to)} className="flex w-full cursor-pointer flex-col items-start gap-0.5 px-3.5 py-2 text-left outline-none transition-colors hover:bg-[hsl(var(--foreground)/0.04)] focus-visible:bg-[hsl(var(--foreground)/0.06)] disabled:cursor-default">
                  <span className="max-w-full truncate font-medium text-[hsl(var(--foreground))]">{row[first.key] ?? "Sin nombre"}</span>
                  {subtitle && <span className="max-w-full truncate text-xs text-[hsl(var(--muted-foreground))]">{subtitle}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {block.groups?.length > 0 && (
        <ul className="mt-2 divide-y divide-[hsl(var(--border))]">
          {block.groups.map((g) => (
            <li key={g.label} className="flex items-center justify-between gap-3 px-3.5 py-2">
              <span className="min-w-0 truncate text-[hsl(var(--foreground))]">{g.label}</span>
              <span className="shrink-0 font-medium tabular-nums">{fmt(g.count)}</span>
            </li>
          ))}
        </ul>
      )}
      <footer className="flex items-center justify-between gap-2 px-3.5 py-2.5">
        <span className="text-xs text-[hsl(var(--muted-foreground))]">{block.more ? `Se muestran ${block.rows?.length ?? block.groups?.length} de ${fmt(block.total ?? 0)}` : ""}</span>
        <button type="button" onClick={() => open(source.path)} className="flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-(--brand-primary)/10 px-3.5 text-xs font-semibold text-(--brand-primary) outline-none transition-[background-color,transform] duration-150 hover:bg-(--brand-primary)/15 focus-visible:ring-2 focus-visible:ring-(--brand-primary)/45 active:scale-[0.97]">
          Ver en {source.label} <ArrowRight size={13} aria-hidden />
        </button>
      </footer>
    </section>
  );
}
