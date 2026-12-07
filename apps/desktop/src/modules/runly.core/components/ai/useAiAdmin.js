import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { runly } from "../../../../lib/runly.js";

// Editable copy of the stored settings plus a save mutation that replaces the cached admin view.
// api: the instance admin client by default, or the company adapter (see AiSettingsScreen).
export function useAiSettingsForm(data, token, onData, api = runly.aiAdmin) {
  const [form, setForm] = useState(() => structuredClone(data.settings));
  const save = useMutation({
    mutationFn: (settings) => api.save(settings, token),
    onSuccess: (next) => { onData(next); setForm(structuredClone(next.settings)); toast.success("Configuración de IA guardada."); },
    onError: (err) => toast.error(err.message),
  });
  // set("gateway.variant", "vercel")
  const set = (path, value) => setForm((prev) => {
    const next = structuredClone(prev);
    const keys = path.split(".");
    let o = next;
    for (const k of keys.slice(0, -1)) o = o[k] ??= {};
    o[keys.at(-1)] = value;
    return next;
  });
  const dirty = JSON.stringify(form) !== JSON.stringify(data.settings);
  return { form, set, save, dirty, reset: () => setForm(structuredClone(data.settings)) };
}

export const VARIANT_LABEL = { openrouter: "OpenRouter", vercel: "Vercel AI Gateway", groq: "Groq" };
export const ENV_VAR = { openrouter: "OPENROUTER_API_KEY", vercel: "AI_GATEWAY_API_KEY", groq: "GROQ_API_KEY" };
export const usd = (v) => (v == null ? "—" : `$${Number(v).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} USD`);
