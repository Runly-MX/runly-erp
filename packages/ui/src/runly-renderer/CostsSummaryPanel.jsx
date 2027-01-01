// How a cost splits between labour and parts. The amounts themselves are fields of the same
// section, so this only adds the proportion, and nothing while there is no cost.
export function CostsSummaryPanel({ laborCost = 0, partsCost = 0 }) {
  const labor = Math.max(0, Number(laborCost ?? 0) || 0);
  const parts = Math.max(0, Number(partsCost ?? 0) || 0);
  const total = labor + parts;
  if (total <= 0) return null;

  const laborPct = Math.round((labor / total) * 100);
  const shares = [
    { label: "Mano de obra", pct: laborPct, color: "var(--brand-primary)" },
    {
      label: "Refacciones",
      pct: 100 - laborPct,
      color: "color-mix(in srgb, var(--brand-primary) 35%, hsl(var(--card)))",
    },
  ];

  return (
    <div className="mt-4 space-y-2">
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden>
        {shares.map((share) =>
          share.pct > 0 ? (
            <div key={share.label} style={{ width: `${share.pct}%`, backgroundColor: share.color }} />
          ) : null,
        )}
      </div>
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[hsl(var(--muted-foreground))]">
        {shares.map((share) => (
          <div key={share.label} className="flex items-center gap-1.5">
            <span aria-hidden className="h-2 w-2 rounded-full" style={{ backgroundColor: share.color }} />
            <dt>{share.label}</dt>
            <dd className="font-medium tabular-nums text-[hsl(var(--foreground))]">{share.pct}%</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
