// Human-readable difference of a settings change (one line per value that changes). The raw JSON stays one click away.
const LABELS = {
  enabled: "IA activada", profile: "Perfil", "gateway.enabled": "Gateway activado", "gateway.variant": "Gateway", "gateway.zdr": "Retención cero de datos",
  "gateway.vision": "Gateway para visión", "groq.enabled": "Groq activado", "ollama.enabled": "Ollama activado", "budget.monthlyUsd": "Presupuesto mensual (USD)",
  "advanced.fallback": "Respaldo entre proveedores", "advanced.maxOutputTokens": "Máximo de tokens de salida", "advanced.contextProfile": "Perfil de contexto", "advanced.allowedModels": "Modelos autorizados",
};
const TASKS = { mirai_chat: "Conversación", mirai_classify: "Clasificación", mirai_web: "Búsqueda web", builder_draft: "Diseño de módulos", help_assistant: "Ayuda", pfm_vision: "Comprobantes", mirai_vision: "Visión", transcript_analysis: "Transcripciones", ledger_import_text: "Interpretación contable" };
const WORDS = { provider: "proveedor", model: "modelo", pinned: "fijado" };

function flatten(value, path = "", out = {}) {
  if (value && typeof value === "object" && !Array.isArray(value)) Object.entries(value).forEach(([k, v]) => flatten(v, path ? `${path}.${k}` : k, out));
  else out[path] = value;
  return out;
}
const show = (v) => (v == null || v === "" ? "—" : v === true ? "Sí" : v === false ? "No" : Array.isArray(v) ? (v.length ? v.join(", ") : "ninguno") : String(v));
function label(path) {
  if (LABELS[path]) return LABELS[path];
  const task = path.match(/^advanced\.tasks\.([^.]+)\.(.+)$/);
  if (task) return `${TASKS[task[1]] ?? task[1]}: ${WORDS[task[2]] ?? task[2]}`;
  return path;
}

export function changeLines(previous, proposed) {
  const a = flatten(previous ?? {}), b = flatten(proposed ?? {});
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => ({ path: k, label: label(k), from: show(a[k]), to: show(b[k]) }));
}

export function AiChangeDiff({ change }) {
  const lines = changeLines(change.previous, change.proposed);
  return (
    <div className="text-xs break-words">
      <strong>{change.property}{change.restricted ? " · limitada por la instancia" : ""}</strong>
      {lines.length ? <ul className="mt-1 space-y-0.5">{lines.map((l) => <li key={l.path}>{l.label}: <span className="text-[hsl(var(--muted-foreground))]">{l.from}</span> → <strong>{l.to}</strong></li>)}</ul> : <p className="mt-1 text-[hsl(var(--muted-foreground))]">Sin diferencias visibles.</p>}
      <details className="mt-1"><summary className="cursor-pointer text-[hsl(var(--muted-foreground))]">Detalle técnico</summary>
        <p>Antes: {JSON.stringify(change.previous)}</p><p>Propuesto: {JSON.stringify(change.proposed)}</p><p>Efectivo: {JSON.stringify(change.effective)}</p></details>
    </div>
  );
}
