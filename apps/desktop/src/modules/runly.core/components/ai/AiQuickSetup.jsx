import { CheckCircle2, CircleAlert, CircleDashed } from "lucide-react";
import { SectionCard, StatusPill } from "@runly/ui";
import { usd } from "./useAiAdmin.js";

// Quick configuration of the Summary: what answers, what backs it up, what it costs and what is blocked (with the step to fix it).
// Four different facts, never mixed: credential configured, catalog verified, real operation seen, and (elsewhere) the connection test.
const PROVIDER = { groq: "Groq", ollama: "Ollama local", "gateway:openrouter": "OpenRouter", "gateway:vercel": "Vercel AI Gateway" };
const when = (v) => new Date(v).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" });

function problems(data) {
  const d = data.diagnostics, out = [];
  const add = (title, action) => out.push({ title, action });
  if (!d.enabled) add("La IA está desactivada.", "Actívala en Configuración rápida.");
  const live = d.providers.filter((p) => p.enabled && p.configured);
  if (d.enabled && !live.length) add("Ningún proveedor tiene credencial.", "Agrega la clave del proveedor en la pestaña Proveedores.");
  for (const p of live) {
    if (p.circuitOpen) add(`${PROVIDER[p.key]} está en pausa temporal por fallos recientes.`, "Se reintenta solo en unos minutos; revisa Actividad para ver la causa.");
    else if (p.operational === "unverified") add(`${PROVIDER[p.key]} aún no ha atendido ninguna operación real.`, "Envía un mensaje a MirAI desde Inicio y revisa Actividad.");
    else if (p.lastErrorAt && (!p.lastVerifiedAt || p.lastErrorAt > p.lastVerifiedAt)) add(`La última operación de ${PROVIDER[p.key]} falló.`, "Revisa el motivo en Actividad.");
    if (p.budgetState === "blocked") add("El presupuesto de IA está agotado.", "Aumenta el presupuesto mensual en Presupuesto.");
  }
  const gw = live.find((p) => p.key.startsWith("gateway:"));
  const models = data.catalog?.models ?? [];
  if (gw && models.length && models.every((m) => m.gateways?.[gw.key.split(":")[1]]?.availability === "unverified")) add("El catálogo de modelos no está verificado.", "Pulsa «Verificar catálogo» en Proveedores.");
  const zdr = data.settings?.gateway?.zdr, variant = data.settings?.gateway?.variant;
  if (zdr && variant) for (const [task, pref] of Object.entries(data.settings?.advanced?.tasks ?? {})) {
    const m = models.find((x) => x.key === pref?.model);
    if (m?.noZdr?.includes(variant)) add(`${m.key} no tiene retención cero en ${PROVIDER[`gateway:${variant}`]} (${task}).`, "Con retención cero activa Runly usa otro modelo compatible; elige uno distinto si quieres evitarlo.");
  }
  for (const t of d.tasks.filter((x) => x.pin)) add(`${t.label}: la variable ${t.pin.variable} del servidor fuerza Groq.`, "Quien administra el servidor debe quitar esa variable y reiniciar la API.");
  for (const c of data.capabilities?.diagnosis ?? []) add(`${c.count} capacidades: ${c.title.toLowerCase()}.`, c.action);
  return out;
}

export function AiQuickSetup({ data }) {
  const d = data.diagnostics, b = data.budget, chat = d.tasks.find((t) => t.key === "mirai_chat");
  const sel = chat?.selected, backup = chat?.candidates?.filter((c) => c.admitted)[1] ?? null;
  const name = (c) => (c ? `${PROVIDER[c.gateway ? `gateway:${c.gateway}` : c.provider] ?? c.provider}${c.model ? ` · ${c.model}` : ""}` : null);
  const cap = data.capabilities, list = problems(data);
  const variantsAvail = (key) => { const v = key.split(":")[1]; return v ? (data.catalog?.models ?? []).filter((m) => m.gateways?.[v]?.availability === "available").length : null; };
  return (
    <SectionCard title="Configuración rápida" description="Lo esencial para saber si MirAI responde. El detalle está en las demás pestañas.">
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
        {[["Responde con", name(sel) ?? "Ningún proveedor disponible"], ["Respaldo", name(backup) ?? "Sin respaldo disponible"],
          ["Presupuesto", b ? `${usd(b.availableUsd)} disponibles de ${usd(b.limitUsd)}` : "No aplica"],
          ["Perfil de capacidades", cap ? `${cap.profileLabel} · ${cap.active} de ${cap.configurable} activas` : "No disponible"]].map(([k, v]) => (
          <div key={k} className="min-w-0"><dt className="text-xs text-[hsl(var(--muted-foreground))]">{k}</dt><dd className="mt-1 text-sm font-medium break-words">{v}</dd></div>
        ))}
      </dl>
      <div className="mt-5 divide-y divide-[hsl(var(--border))]">
        {d.providers.filter((p) => p.enabled).map((p) => {
          const n = variantsAvail(p.key);
          return (
            <div key={p.key} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <p className="text-sm font-medium">{PROVIDER[p.key]}</p>
              <div className="flex flex-wrap gap-1.5">
                <StatusPill size="sm" tone={p.configured ? "success" : "danger"}>{p.configured ? "Credencial configurada" : "Sin credencial"}</StatusPill>
                {n != null && <StatusPill size="sm" tone={n ? "success" : "warning"}>{n ? `Catálogo verificado (${n})` : "Catálogo sin verificar"}</StatusPill>}
                <StatusPill size="sm" tone={p.operational === "verified" ? "success" : p.operational === "unverified" ? "neutral" : "warning"}>
                  {p.operational === "verified" ? `Operación real comprobada · ${when(p.lastVerifiedAt)}` : p.operational === "unverified" ? "Sin operación real aún" : "En pausa temporal"}
                </StatusPill>
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-4 space-y-2" aria-label="Diagnóstico">
        {list.length === 0 ? <p className="flex items-center gap-2 text-sm"><CheckCircle2 className="h-4 w-4 text-[hsl(var(--success,142_70%_35%))]" aria-hidden />Sin problemas detectados.</p>
          : list.map((x) => <p key={x.title} className="flex items-start gap-2 text-sm"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--warning,38_92%_45%))]" aria-hidden /><span><strong>{x.title}</strong> <span className="text-[hsl(var(--muted-foreground))]">{x.action}</span></span></p>)}
        {cap?.neverActivatable > 0 && <p className="flex items-start gap-2 text-xs text-[hsl(var(--muted-foreground))]"><CircleDashed className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{cap.neverActivatable} capacidades más no se pueden activar por seguridad (restringidas, bloqueadas o sin certificar).</p>}
      </div>
    </SectionCard>
  );
}
