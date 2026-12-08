import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Alert, AlertDescription, Button, ConfirmDialog, PasswordField, SectionCard, SegmentedControl, StatusPill, SwitchField, TextField } from "@runly/ui";
import { Bot, Building2, Gauge, KeyRound, PlugZap, Server } from "lucide-react";
import { toast } from "sonner";
import { runly } from "../../../../lib/runly.js";
import { ENV_VAR, useAiSettingsForm, usd, VARIANT_LABEL } from "./useAiAdmin.js";

const PROFILES = [
  { value: "economy", label: "Económico", help: "Groq u Ollama primero; el Gateway solo cuando ellos no pueden hacer la tarea." },
  { value: "balanced", label: "Equilibrado", help: "Proveedor base para el día a día; el Gateway para análisis largos (transcripciones, importaciones, borradores)." },
  { value: "advanced", label: "Avanzado", help: "El Gateway primero para las tareas pesadas, con modelos de mejor calidad dentro del presupuesto." },
  { value: "custom", label: "Personalizado", help: "Eliges proveedor y modelo por funcionalidad en la sección Avanzado." },
];

function ProviderRow({ id, title, description, configured, checked, onChange, disabled }) {
  return (
    <div className="flex flex-col-reverse gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
      <SwitchField id={id} label={title} description={description} checked={checked} onChange={onChange} disabled={disabled} className="flex-1" />
      <StatusPill tone={configured ? "success" : "neutral"} className="self-start">{configured ? "Configurado" : "Sin configurar"}</StatusPill>
    </div>
  );
}

// api: instance admin client, or the company adapter (which also can deactivate a key without deleting it).
export function GatewayKey({ data, variant, token, onData, api = runly.aiAdmin, company = false }) {
  const [key, setKey] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [test, setTest] = useState(null);
  const cred = data.credentials[variant];
  const done = (msg) => (next) => { onData(next); setKey(""); toast.success(msg); };
  const save = useMutation({ mutationFn: () => api.saveKey(variant, key.trim(), token), onSuccess: done("Clave guardada cifrada."), onError: (e) => toast.error(e.message) });
  const remove = useMutation({ mutationFn: () => api.removeKey(variant, token), onSuccess: done("Clave eliminada."), onError: (e) => toast.error(e.message) });
  const probe = useMutation({ mutationFn: () => api.test(variant, token), onSuccess: setTest, onError: (e) => toast.error(e.message) });
  const toggle = useMutation({ mutationFn: (enabled) => api.toggleKey(variant, enabled, token), onSuccess: (next) => { onData(next); toast.success("Clave actualizada."); }, onError: (e) => toast.error(e.message) });
  const storage = data.status.credentialStorage;
  return (
    <div className="space-y-3">
      <p className="text-sm text-[hsl(var(--muted-foreground))]">
        {cred.source === "stored" ? `Clave guardada cifrada (huella ${cred.fingerprint}).` : cred.source === "env" ? `Clave tomada de la variable de entorno del servidor (huella ${cred.fingerprint}). Una clave guardada aquí tiene prioridad.` : cred.enabled === false ? `Clave desactivada (huella ${cred.fingerprint}): no se usa hasta que la actives.` : company ? "Esta empresa no tiene clave propia: no se usa la de la instancia." : "Sin clave."}
        {cred.unreadable ? " La clave guardada no se puede abrir con las llaves maestras actuales: vuelve a capturarla." : ""}
      </p>
      {!storage ? (
        <Alert variant="warning"><AlertDescription>Este servidor no tiene configurado el cifrado de claves (AI_CREDENTIAL_KEYS). {company ? "Pide al administrador de la instancia que lo configure." : `Puedes usar la variable de entorno ${ENV_VAR[variant]} mientras tanto.`}</AlertDescription></Alert>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <PasswordField id={`ai-key-${variant}`} label={`Clave de ${VARIANT_LABEL[variant]}`} value={key} onChange={(e) => setKey(e.target.value)} placeholder={cred.source ? "Captura una nueva para reemplazarla" : "Pega aquí la clave de API"} autoComplete="off" className="flex-1" />
          <Button type="button" onClick={() => save.mutate()} disabled={key.trim().length < 16 || save.isPending}>{save.isPending ? "Guardando..." : "Guardar clave"}</Button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => probe.mutate()} disabled={!cred.source || probe.isPending}><PlugZap className="h-4 w-4 mr-1.5" />{probe.isPending ? "Probando..." : "Probar conexión"}</Button>
        {company && cred.id && <Button type="button" variant="outline" onClick={() => toggle.mutate(cred.enabled === false)} disabled={toggle.isPending}>{cred.enabled === false ? "Activar clave" : "Desactivar clave"}</Button>}
        {cred.id && <Button type="button" variant="outline" onClick={() => setConfirm(true)}>Eliminar clave guardada</Button>}
      </div>
      {test && (
        <Alert variant={test.ok ? "success" : "destructive"}>
          <AlertDescription>
            {test.ok
              ? variant === "groq" ? "Conexión correcta. La clave puede consultar la lista de modelos de Groq."
                : variant === "openrouter"
                ? `Conexión correcta. Límite de la clave: ${test.limitUsd == null ? "sin límite" : usd(test.limitUsd)}${test.reset ? ` (${test.reset === "monthly" ? "se renueva cada mes" : test.reset})` : ""}; disponible: ${test.remainingUsd == null ? "desconocido" : usd(test.remainingUsd)}; usado este mes: ${test.usedUsd == null ? "desconocido" : usd(test.usedUsd)}.`
                : `Conexión correcta. Saldo de créditos: ${test.balanceUsd == null ? "desconocido" : usd(test.balanceUsd)}; usado: ${test.usedUsd == null ? "desconocido" : usd(test.usedUsd)}.`
              : test.reason === "auth" ? "La clave no es válida o fue revocada." : test.reason === "missing" ? "No hay clave configurada." : "No se pudo contactar al Gateway. Inténtalo más tarde."}
            {" "}La prueba no hace consultas al modelo y no tiene costo.
          </AlertDescription>
        </Alert>
      )}
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="Eliminar la clave guardada" description="MirAI dejará de usar este Gateway hasta que captures otra clave (o uses la de la variable de entorno, si existe)." confirmLabel="Eliminar" onConfirm={() => { setConfirm(false); remove.mutate(); }} />
    </div>
  );
}

export function AiSimpleSettings({ data, token, onData, api = runly.aiAdmin, company = false }) {
  const { form, set, save, dirty, reset } = useAiSettingsForm(data, token, onData, api);
  const st = data.status;
  const variant = form.gateway.variant;
  const b = data.budget;
  // Company scope: what the instance policy allows or forces (the server applies it on every request anyway).
  const policy = data.policy;
  const gateways = company ? [{ value: "openrouter", label: "OpenRouter" }, { value: "vercel", label: "Vercel AI Gateway" }].filter((o) => policy.allowedGateways.includes(o.value)) : [{ value: "openrouter", label: "OpenRouter" }, { value: "vercel", label: "Vercel AI Gateway" }];
  const zdrLocked = company && data.locked.zdr;
  const visionLocked = company && data.locked.vision;
  return (
    <div className="space-y-4">
      {data.damaged && <Alert variant="warning"><AlertDescription>La configuración guardada estaba dañada; se muestran los valores seguros por defecto (Gateway apagado).</AlertDescription></Alert>}
      <SectionCard title="IA generativa" icon={Bot} description="Sin IA generativa, Runly conserva todas sus funciones: consultas, historial, archivos y reconocimiento de texto.">
        <SwitchField id="ai-enabled" label="Activar IA generativa" description="MirAI, análisis de transcripciones, borradores e importaciones con IA." checked={form.enabled} onChange={(v) => set("enabled", v)} />
      </SectionCard>

      <SectionCard title="Proveedores base" icon={Server} description={company ? "Groq usa la clave propia de esta empresa; Ollama es el servidor local de la instancia, si el administrador lo autoriza." : "Se configuran en el servidor con variables de entorno (GROQ_API_KEY, AI_LOCAL_ENABLED) o con una clave guardada aquí."}>
        <div className="space-y-3">
          <ProviderRow id="ai-groq" title="Groq" description="Rápido y económico; se factura en tu cuenta de Groq." configured={st.groq.configured} checked={form.groq.enabled} onChange={(v) => set("groq.enabled", v)} disabled={!form.enabled} />
          {(company || data.status.credentialStorage) && form.groq.enabled && <GatewayKey data={data} variant="groq" token={token} onData={onData} api={api} company={company} />}
          {(!company || policy.allowOllama) && <ProviderRow id="ai-ollama" title="Ollama (local)" description="Modelos en tu propio servidor; los datos no salen de la instalación." configured={st.ollama.configured} checked={form.ollama.enabled} onChange={(v) => set("ollama.enabled", v)} disabled={!form.enabled} />}
        </div>
      </SectionCard>

      <SectionCard title="Gateway de IA avanzada (opcional)" icon={KeyRound} description="Una sola cuenta da acceso a muchos modelos. Cada consulta se cobra en créditos de esa cuenta, dentro del presupuesto mensual de abajo.">
        <div className="space-y-4">
          <SegmentedControl ariaLabel="Gateway" value={variant ?? ""} onChange={(v) => set("gateway.variant", v)} variant="subtle"
            options={gateways} />
          {variant && <GatewayKey data={data} variant={variant} token={token} onData={onData} api={api} company={company} />}
          <SwitchField id="ai-gateway" label="Usar el Gateway" description="Requiere clave y presupuesto mensual." checked={form.gateway.enabled} onChange={(v) => set("gateway.enabled", v)} disabled={!form.enabled || !variant} />
          <SwitchField id="ai-zdr" label="Exigir retención cero de datos" description={zdrLocked ? "La instancia lo exige: no se puede desactivar." : "Solo se usan proveedores que no guardan los datos enviados. En Vercel requiere un plan con créditos comprados."} checked={zdrLocked || form.gateway.zdr} onChange={(v) => set("gateway.zdr", v)} disabled={zdrLocked} />
          <SwitchField id="ai-vision" label="Permitir imágenes en el Gateway" description="Cuando una pregunta a MirAI necesita mirar una foto adjunta, también puede usar el Gateway. Apagado, las fotos solo van a Groq si está configurado. La privacidad de la clase «imágenes» sigue aplicando." checked={!visionLocked && (form.gateway.vision ?? false)} onChange={(v) => set("gateway.vision", v)} disabled={visionLocked} />
        </div>
      </SectionCard>

      <SectionCard title="Presupuesto y perfil" icon={Gauge} description="El presupuesto limita lo que Runly gasta en el Gateway; nunca recarga créditos ni sube el límite por su cuenta.">
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField id="ai-budget" label={company ? "Presupuesto mensual propio (USD)" : "Presupuesto mensual (USD)"} inputMode="decimal" value={form.budget.monthlyUsd ?? ""} onChange={(e) => set("budget.monthlyUsd", e.target.value.trim() === "" ? null : e.target.value.trim())} placeholder="Por ejemplo 5" />
            <TextField id="ai-tz" label="Zona horaria del periodo" value={form.budget.timeZone} onChange={(e) => set("budget.timeZone", e.target.value)} />
          </div>
          {b?.limitUsd && <p className="text-sm text-[hsl(var(--muted-foreground))]">Periodo {b.period}: usado {usd(b.committedUsd)} de {usd(b.limitUsd)}; disponible {usd(b.availableUsd)}.</p>}
          <SegmentedControl ariaLabel="Perfil" value={form.profile} onChange={(v) => set("profile", v)} options={PROFILES.map(({ value, label, help }) => ({ value, label, description: help }))} />
        </div>
      </SectionCard>


      {!company && (
        <SectionCard title="Empresas de la instancia" icon={Building2} description="Qué puede hacer cada empresa con la IA. Una empresa con configuración propia usa sus claves y su presupuesto; nunca las de la instancia. Estas reglas no se pueden relajar desde una empresa.">
          <div className="space-y-4">
            <SegmentedControl ariaLabel="Modo predeterminado de las empresas" value={form.companies.defaultMode} onChange={(v) => set("companies.defaultMode", v)} variant="subtle"
              options={[
                { value: "inherit", label: "Heredar configuración", description: "Las empresas heredan la configuración compartida de la instancia." },
                { value: "disabled", label: "Requerir autorización", description: "Las empresas no usan IA hasta que las autorices." },
              ]} />
            <SwitchField id="ai-allow-custom" label="Permitir configuración propia" description="Cada empresa puede usar sus claves, presupuesto y modelos, dentro de las reglas de esta pantalla." checked={form.companies.allowCustom} onChange={(v) => set("companies.allowCustom", v)} />
            <SwitchField id="ai-allow-ollama" label="Permitir Ollama a las empresas con configuración propia" description="Usan el servidor local de la instancia; los datos no salen de la instalación." checked={form.companies.allowOllama} onChange={(v) => set("companies.allowOllama", v)} />
            <div className="flex flex-wrap gap-4">
              {[["openrouter", "OpenRouter"], ["vercel", "Vercel AI Gateway"]].map(([g, label]) => (
                <SwitchField key={g} id={`ai-allow-gw-${g}`} label={`Permitir ${label}`} checked={form.companies.allowedGateways.includes(g)}
                  onChange={(v) => set("companies.allowedGateways", v ? [...new Set([...form.companies.allowedGateways, g])] : form.companies.allowedGateways.filter((x) => x !== g))} />
              ))}
            </div>
          </div>
        </SectionCard>
      )}

      <div className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-[hsl(var(--border))] bg-[hsl(var(--background))] py-3">
        <Button type="button" variant="outline" onClick={reset} disabled={!dirty || save.isPending}>Descartar cambios</Button>
        <Button type="submit" onClick={() => save.mutate(form)} disabled={!dirty || save.isPending}>{save.isPending ? "Guardando..." : "Guardar configuración"}</Button>
      </div>
    </div>
  );
}
