// A MirAI answer that carries data (metadata.resultBlocks, written by show_query_result):
// a short table, a total or a grouped list, with a button that opens the full list in its
// module. The card stores only its plan (v2): the data is asked again when the card comes into
// view, through the same engine and the person's current permissions, so an old conversation
// never shows records the person can no longer see. Cards from before keep only their title.
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { ModuleNavIcon, Skeleton, cn } from "@runly/ui";
import { runly } from "../../../lib/runly";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { useInView } from "./media/mediaUtils";
import { cardFrom, isLiveBlock } from "../lib/miraiResultBlock";
import { liveQueries } from "../../../app/home/conversation/turns";
import ResultSetCard from '../../../app/home/ResultSetCard';

const fmt = (n) => new Intl.NumberFormat("es-MX").format(n ?? 0);

function Note({ children }) {
  return <p className="px-3.5 py-3 text-xs text-[hsl(var(--muted-foreground))]">{children}</p>;
}

export function MiraiResultCard({ block, className }) {
  if(block.v===3&&block.resultSetId)return <ResultSetCard resultSetId={block.resultSetId} conversationId={block.conversationId} title={block.title}/>;
  return <LegacyResultCard block={block} className={className}/>;
}
function LegacyResultCard({ block, className }) {
  const navigate = useNavigate();
  const { session } = useAuth();
  const { activeCompanyId } = useActiveCompany();
  const token = session?.access_token;
  const [ref, inView] = useInView();
  const live = isLiveBlock(block);
  const { source } = block;
  const many = source.noun?.[1] ?? "registros";
  const q = useQuery({
    queryKey: ["mirai-card", activeCompanyId, block.plan],
    queryFn: ({ signal }) => liveQueries(() => runly.home.query(block.plan, token, signal), signal),
    enabled: live && inView && Boolean(token && activeCompanyId),
    staleTime: 60_000,
    retry: false,
    select: (response) => cardFrom(block, response),
  });
  const card = q.data?.state === "ok" ? q.data : null;
  const open = (to) => navigate(to);
  return (
    <section ref={ref} aria-label={block.title} aria-busy={q.isFetching} className={cn("w-full max-w-[34rem] overflow-hidden rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] text-sm", className)}>
      <header className="flex items-center gap-2 px-3.5 pt-3">
        <ModuleNavIcon name={source.icon} size={16} />
        <h4 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[hsl(var(--foreground))]">{block.title}</h4>
        {card?.total != null && <span className="shrink-0 text-xs text-[hsl(var(--muted-foreground))]">{fmt(card.total)} {card.total === 1 ? source.noun?.[0] ?? "registro" : many}</span>}
      </header>
      {!live && <Note>Resultado de una consulta anterior. Ábrelo en {source.label} para ver los datos actuales.</Note>}
      {live && q.isError && <Note>{q.error?.message || "No se pudo actualizar este resultado."}</Note>}
      {live && q.data?.state === "changed" && <Note>Esta consulta ya no coincide con los catálogos actuales. Ábrela en {source.label}.</Note>}
      {live && !q.data && !q.isError && <div className="space-y-2 px-3.5 py-3"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-4 w-1/2" /></div>}
      {card?.kind === "number" && (
        <p className="px-3.5 py-3 text-2xl font-semibold tabular-nums text-[hsl(var(--foreground))]">{fmt(card.total)}<span className="ml-2 text-sm font-normal text-[hsl(var(--muted-foreground))]">{source.countLabel}</span></p>
      )}
      {card?.rows?.length > 0 && (
        <ul className="mt-2 divide-y divide-[hsl(var(--border))]">
          {card.rows.map((row) => {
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
      {card?.groups?.length > 0 && (
        <ul className="mt-2 divide-y divide-[hsl(var(--border))]">
          {card.groups.map((g) => (
            <li key={g.label} className="flex items-center justify-between gap-3 px-3.5 py-2">
              <span className="min-w-0 truncate text-[hsl(var(--foreground))]">{g.label}</span>
              <span className="shrink-0 font-medium tabular-nums">{fmt(g.count)}</span>
            </li>
          ))}
        </ul>
      )}
      <footer className="flex items-center justify-between gap-2 px-3.5 py-2.5">
        <span className="text-xs text-[hsl(var(--muted-foreground))]">{card?.more ? `Se muestran ${card.rows?.length ?? card.groups?.length} de ${fmt(card.total ?? 0)}` : ""}</span>
        <button type="button" onClick={() => open(source.path)} className="flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-(--brand-primary)/10 px-3.5 text-xs font-semibold text-(--brand-primary) outline-none transition-[background-color,transform] duration-150 hover:bg-(--brand-primary)/15 focus-visible:ring-2 focus-visible:ring-(--brand-primary)/45 active:scale-[0.97]">
          Ver en {source.label} <ArrowRight size={13} aria-hidden />
        </button>
      </footer>
    </section>
  );
}
