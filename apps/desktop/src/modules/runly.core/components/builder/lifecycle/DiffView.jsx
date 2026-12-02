// Semantic diff between two definitions (API: GET .../diff). Grouped by area, with the impact of each change.
import { Badge } from "@runly/ui";
import { AREA_LABEL, IMPACT_META, KIND_LABEL } from "../../../lib/draftConflict";

export function ImpactBadge({ impact }) {
  const meta = IMPACT_META[impact] ?? IMPACT_META.none;
  return <Badge variant={meta.tone} title={meta.hint}>{meta.label}</Badge>;
}

export function DiffView({ diff }) {
  if (!diff) return null;
  if (!diff.changes?.length) return <p className="text-sm text-[hsl(var(--muted-foreground))]">No hay diferencias.</p>;
  const groups = new Map();
  for (const change of diff.changes) groups.set(change.area, [...(groups.get(change.area) ?? []), change]);
  return (
    <div className="space-y-4" data-testid="semantic-diff">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">Impacto general:</span><ImpactBadge impact={diff.impact} />
        <span className="text-[hsl(var(--muted-foreground))]">{diff.summary.total} cambios{diff.summary.preflight ? ` · ${diff.summary.preflight} requieren revisar datos existentes` : ""}</span>
      </div>
      {[...groups].map(([area, items]) => (
        <section key={area} className="space-y-1">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">{AREA_LABEL[area] ?? area}</h4>
          <ul className="divide-y divide-[hsl(var(--border))] rounded-md border border-[hsl(var(--border))]">
            {items.map((change, i) => (
              <li key={`${change.path}:${i}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0"><span className="font-medium">{KIND_LABEL[change.kind] ?? change.kind}</span> · {change.label}{change.entity ? <span className="text-[hsl(var(--muted-foreground))]"> ({change.entity})</span> : null}{change.from ? <span className="text-[hsl(var(--muted-foreground))]"> {change.from} → {change.to}</span> : null}
                  {change.detail ? <span className="block text-xs text-[hsl(var(--muted-foreground))]">{change.detail}</span> : null}</span>
                <ImpactBadge impact={change.impact} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
