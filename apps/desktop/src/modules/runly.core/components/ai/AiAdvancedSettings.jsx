import { AiSaveBar } from "./AiSaveBar.jsx";
import { useMutation } from "@tanstack/react-query";
import { Button, CheckboxField, DataTable, SectionCard, SelectField, StatusPill, SwitchField, TextField } from "@runly/ui";
import { BookOpen, ListChecks, Route, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { runly } from "../../../../lib/runly.js";
import { useAiSettingsForm, VARIANT_LABEL } from "./useAiAdmin.js";

// Requirements as the administrator reads them (the router still works with the technical names).
const NEEDS = { tools: "herramientas", structured: "respuesta estructurada", vision: "imágenes", streaming: "respuesta en vivo", multimodal: "contenido mixto", reasoning: "razonamiento" };
const CLASSES = [
  ["general", "Texto general"], ["business", "Datos de la empresa (inventario, registros)"], ["financial", "Información financiera"],
  ["documents", "Documentos"], ["images", "Imágenes"], ["transcripts", "Transcripciones de llamadas"],
];
const PRIVACY = [
  { value: "external", label: "Cualquier proveedor autorizado" },
  { value: "zdr", label: "Solo retención cero o local" },
  { value: "local", label: "Solo en el servidor (Ollama)" },
];
const AVAIL = { available: ["success", "Disponible"], unverified: ["neutral", "Sin verificar"], unavailable: ["danger", "No disponible"], "price-changed": ["warning", "Precio cambió"], unsupported: ["neutral", "No ofrecido"] };
const caps = (m) => [m.tools && "herramientas", m.vision && "visión", m.structured && "JSON", m.reasoning && "razonamiento"].filter(Boolean).join(", ");

export function AiAdvancedSettings({ data, token, onData, api = runly.aiAdmin, company = false }) {
  const editor = useAiSettingsForm(data, token, onData, api);
  const { form, set } = editor;
  const locked = company ? data.locked : null;
  const variant = form.gateway.variant;
  const models = data.catalog.models;
  const refresh = useMutation({ mutationFn: () => api.refreshCatalog(token), onSuccess: (next) => { onData(next); toast.success("Catálogo verificado."); }, onError: (e) => toast.error(e.message) });
  const allowed = form.advanced.allowedModels;
  const toggleModel = (key, on) => {
    const current = allowed ?? models.map((m) => m.key);
    const next = on ? [...new Set([...current, key])] : current.filter((k) => k !== key);
    set("advanced.allowedModels", next.length === models.length ? null : next);
  };
  const modelOptions = [{ value: "auto", label: "Automático (según perfil)" }, ...models.map((m) => ({ value: m.key, label: `${m.key} (${m.tier === "economy" ? "económico" : m.tier === "standard" ? "estándar" : "avanzado"})` }))];
  const columns = [
    { accessorKey: "key", header: "Modelo", cell: ({ row }) => <div><p className="font-medium">{row.original.key}</p><p className="text-xs text-[hsl(var(--muted-foreground))]">{variant ? row.original.gateways[variant].id : ""}</p></div> },
    { id: "price", header: "Entrada / salida (USD por millón)", cell: ({ row }) => (variant ? `${row.original.gateways[variant].inputUsdPerM} / ${row.original.gateways[variant].outputUsdPerM}` : "—") },
    { id: "ctx", header: "Contexto", cell: ({ row }) => `${Math.round(row.original.contextMax / 1000)}k` },
    { id: "caps", header: "Capacidades", cell: ({ row }) => caps(row.original) },
    { id: "state", header: "Estado", cell: ({ row }) => { const [tone, label] = AVAIL[variant ? row.original.gateways[variant].availability : "unverified"]; return <StatusPill tone={tone} size="sm">{label}</StatusPill>; } },
  ];

  return (
    <div className="space-y-4">
      <SectionCard title="Rutas por funcionalidad" icon={Route} description="Se aplican con el perfil Personalizado. Automático usa el perfil; un modelo elegido aquí debe estar autorizado abajo.">
        <div className="divide-y divide-[hsl(var(--border))]">
          {(data.diagnostics?.tasks ?? []).map(({key:task,label,pin,needs}) => {
            const t = form.advanced.tasks?.[task] ?? { provider: "auto", model: null };
            const off = form.profile !== "custom";
            const needText = Object.keys(needs).filter(k=>needs[k]).map(k=>NEEDS[k]??k);
            return (
              <div key={task} className="grid gap-x-6 gap-y-3 py-4 first:pt-0 last:pb-0 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{label}</p>
                  <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">{pin?`${pin.variable} fuerza Groq; cambiar requiere infraestructura.`:needText.length?`Necesita: ${needText.join(', ')}`:'Sin requisitos especiales'}</p>
                </div>
                <div className="min-w-0 space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <SelectField label="Proveedor" value={t.provider} onValueChange={(v) => set(`advanced.tasks.${task}`, { ...t, provider: v })} disabled={off}
                      options={[{ value: "auto", label: "Automático" }, { value: "groq", label: "Groq" }, { value: "ollama", label: "Ollama" }, { value: "gateway", label: "Gateway" }]} />
                    <SelectField label="Modelo del Gateway" value={t.model ?? "auto"} onValueChange={(v) => set(`advanced.tasks.${task}`, { ...t, model: v === "auto" ? null : v })} disabled={off} options={modelOptions.map(o=>({...o,disabled:o.value!=='auto'&&Object.entries(needs).some(([k,v])=>v&&models.find(m=>m.key===o.value)?.[k]!==true)}))} />
                  </div>
                  <SwitchField id={`pin-${task}`} label="Fijar destino sin respaldo" checked={t.pinned===true} disabled={off} onChange={v=>set(`advanced.tasks.${task}`,{...t,pinned:v})}/>
                </div>
              </div>
            );
          })}
        </div>
      </SectionCard>

      <SectionCard title="Límites y respaldo" icon={ListChecks}>
        <div className="space-y-4">
          <SwitchField id="ai-fallback" label="Usar otro proveedor autorizado si el primero falla" description="Nunca después de cancelar, nunca con una clave inválida y nunca hacia un proveedor que la política de privacidad no permite." checked={form.advanced.fallback} onChange={(v) => set("advanced.fallback", v)} />
          <SwitchField id="ai-adaptive" label="Selección adaptativa autorizada" description="Puede preferir el gateway para requisitos avanzados; conserva presupuesto y privacidad." checked={form.advanced.routing.adaptive} onChange={v=>set('advanced.routing.adaptive',v)}/>
          <SelectField label="Política de contexto" value={form.advanced.routing.contextMode} onValueChange={v=>set('advanced.routing.contextMode',v)} options={[{value:'strict',label:'Límite estricto'},{value:'adaptive',label:'Adaptable dentro del máximo autorizado'}]}/>
          <div className="grid gap-3 sm:grid-cols-2"><TextField id="ai-adaptive-input" label="Máximo de entrada adaptable (tokens)" type="number" min="4000" max="48000" value={form.advanced.routing.adaptiveInputTokens} onChange={e=>set('advanced.routing.adaptiveInputTokens',Number(e.target.value))}/><TextField id="ai-attempts-call" label="Máximo de intentos por llamada" type="number" min="1" max="3" value={form.advanced.routing.maxAttemptsPerCall} onChange={e=>set('advanced.routing.maxAttemptsPerCall',Number(e.target.value))}/></div>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">Un perfil de contexto explícito sigue siendo estricto. El trabajo acumulado y el presupuesto nunca se amplían con esta opción.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField id="ai-maxout" label="Máximo de tokens de salida por consulta" inputMode="numeric" value={form.advanced.maxOutputTokens ?? ""} placeholder="Sin límite adicional" onChange={(e) => set("advanced.maxOutputTokens", e.target.value === "" ? null : Number(e.target.value.replace(/\D/g, "")) || null)} />
            <SelectField label="Contexto de MirAI" value={form.advanced.contextProfile ?? "default"} onValueChange={(v) => set("advanced.contextProfile", v === "default" ? null : v)}
              options={[{ value: "default", label: "Según el servidor" }, { value: "reduced", label: "Reducido (unos 4k tokens)" }, { value: "standard", label: "Estándar (unos 8k)" }, { value: "extended", label: "Extendido (unos 16k)" }]} />
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Privacidad por tipo de dato" icon={ShieldCheck} description="Poder consultar un dato en Runly no autoriza enviarlo a un tercero. Cada tipo de dato solo va a los proveedores que esta política permite, también en el respaldo.">
        <div className="grid gap-3 sm:grid-cols-2">
          {CLASSES.map(([key, label]) => (
            <SelectField key={key} label={label} value={form.privacy.classes?.[key] ?? "external"} onValueChange={(v) => set(`privacy.classes.${key}`, v)} options={PRIVACY}
              {...(locked?.privacy?.[key] ? { hint: `La instancia exige como mínimo: ${PRIVACY.find((o) => o.value === locked.privacy[key])?.label}.` } : {})} />
          ))}
        </div>
      </SectionCard>

      <SectionCard title="Catálogo de modelos" icon={BookOpen}
        description={`Catálogo verificado el ${data.catalog.version}. ${variant ? data.catalog.otherCharges[variant] : ""} Runly solo usa estos modelos; un modelo nuevo nunca se adopta solo.`}
        action={company ? null : <Button type="button" variant="outline" size="sm" onClick={() => refresh.mutate()} disabled={!variant || refresh.isPending}>{refresh.isPending ? "Verificando..." : `Verificar en ${variant ? VARIANT_LABEL[variant] : "el Gateway"}`}</Button>}>
        <div className="space-y-3">
          {data.status.snapshot && <p className="text-xs text-[hsl(var(--muted-foreground))]">Última verificación: {new Date(data.status.snapshot.fetchedAt).toLocaleString("es-MX")} en {VARIANT_LABEL[data.status.snapshot.variant]}.</p>}
          <DataTable mobileCards columns={columns} data={models} getRowId={(r) => r.key} pageSize={20} emptyTitle="Sin modelos" />
          <div className="grid gap-2 sm:grid-cols-3">
            {models.map((m) => (
              <CheckboxField key={m.key} id={`ai-allow-${m.key}`} label={m.key} disabled={Boolean(locked?.allowedModels && !locked.allowedModels.includes(m.key))} checked={!allowed || allowed.includes(m.key)} onChange={(v) => toggleModel(m.key, Boolean(v?.target ? v.target.checked : v))} />
            ))}
          </div>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">Modelos autorizados para el router automático y las rutas personalizadas.</p>
        </div>
      </SectionCard>

      <AiSaveBar editor={editor} />
    </div>
  );
}
