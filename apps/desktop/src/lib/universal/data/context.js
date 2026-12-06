// The dataset context of a work session (plan on screen, column corrections) is only valid for the company, person and
// permissions it was built with: any change of those drops it. Pure, unit-tested.
export function contextKey({ companyId, userId, permissions }) {
  const list = Array.isArray(permissions) ? permissions : permissions && typeof permissions === "object" ? Object.keys(permissions).filter((k) => permissions[k]) : [];
  let h = 5381;
  for (const ch of [...list].sort().join("|")) h = ((h << 5) + h + ch.charCodeAt(0)) | 0;
  return `${companyId ?? "-"}:${userId ?? "-"}:${list.length}:${(h >>> 0).toString(36)}`;
}

// Values of a column for a lookup in other sources: distinct (case-insensitive), non-empty, at most `max`.
export function lookupValues(ds, col, max = 20) {
  const seen = new Set();
  const out = [];
  let more = 0;
  for (const r of ds.rows) {
    const v = String(r[col] ?? "").trim();
    const k = v.toLowerCase();
    if (!v || seen.has(k)) continue;
    seen.add(k);
    if (out.length < max) out.push(v); else more += 1;
  }
  return { values: out, more };
}
