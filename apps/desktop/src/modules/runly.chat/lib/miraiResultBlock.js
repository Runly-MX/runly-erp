// MirAI result cards (metadata.resultBlocks). A v2 card stores only its plan and is drawn from a fresh run of that
// plan (POST /home/query), so it always reflects the person's current permissions and records. Anything else is a
// card from before Home 3: its stored rows are never drawn (they could outlive a permission), only a way to ask again.
export const CARD_ROWS = 8;

export const isLiveBlock = (block) => block?.v === 2 && Boolean(block.plan?.module && block.plan?.entity);

// Engine response -> what the card draws (the same cut the server used to store before v2).
export function cardFrom(block, response) {
  if (response?.status !== "ok") return { state: "changed" };
  const { result } = response;
  const columns = block.source?.columns ?? [];
  const out = { state: "ok", kind: result.kind, total: result.total ?? null, more: Boolean(result.more) };
  if (result.kind === "list") {
    out.rows = (result.rows ?? []).slice(0, CARD_ROWS).map((r) => ({ id: r.id, ...Object.fromEntries(columns.map((c) => [c.key, r[c.key] ?? null])) }));
  } else if (result.groups) {
    out.groups = result.groups.slice(0, CARD_ROWS).map((g) => ({ label: g.label, count: g.count }));
    out.more = result.groups.length > CARD_ROWS || out.more;
  }
  return out;
}
