import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { runly } from "../../../../lib/runly.js";
import {registerNavigationGuard,commitNavigation} from '../../../../lib/navigation-guard.js';

// Editable copy of the stored settings plus a save mutation that replaces the cached admin view.
// api: the instance admin client by default, or the company adapter (see AiSettingsScreen).
export function useAiSettingsForm(data, token, onData, api = runly.aiAdmin) {
  const [base, setBase] = useState(data);
  const [form, setForm] = useState(() => structuredClone(data.settings));
  const dirty = JSON.stringify(form) !== JSON.stringify(base.settings);
  const [preview, setPreview] = useState(null);
  const [navigation,setNavigation]=useState(null);
  useEffect(()=>dirty?registerNavigationGuard(action=>setNavigation(()=>action)):undefined,[dirty]);
  const inspect = useMutation({mutationFn:settings=>api.preview(settings,base.diagnostics?.revision,token),onSuccess:setPreview,onError:e=>toast.error(e.message)});
  useEffect(()=>{if(!dirty){setBase(data);setForm(structuredClone(data.settings));}},[data,dirty]);
  useEffect(()=>{if(!dirty)return;const warn=e=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[dirty]);
  useEffect(()=>{if(!dirty)return;const click=e=>{const link=e.target.closest?.('a[href]');if(!link||link.target==='_blank'||e.ctrlKey||e.metaKey||link.origin!==window.location.origin)return;e.preventDefault();e.stopPropagation();setNavigation(()=>()=>window.location.assign(link.href));};document.addEventListener('click',click,true);return()=>document.removeEventListener('click',click,true);},[dirty]);
  const save = useMutation({
    mutationFn: async (settings) => {
      if(!preview){await inspect.mutateAsync(settings);return null;}
      return api.save(settings, token,base.diagnostics?.revision);
    },
    onSuccess: (next) => { if(!next)return;const limited=preview?.changes.some(c=>c.restricted||['profile','advanced'].includes(c.property)&&next.diagnostics?.tasks.some(t=>t.pin));onData(next);setBase(next);setPreview(null);setForm(structuredClone(next.settings));if(limited)toast.warning('Configuración guardada con restricciones: revisa la política efectiva y los pins que conservan prioridad.');else toast.success("Configuración guardada. Revisa la configuración efectiva y los pins de infraestructura."); },
    onError: (err) => toast.error(err.message),
  });
  // set("gateway.variant", "vercel")
  const set = (path, value) => setForm((prev) => {
    setPreview(null);
    const next = structuredClone(prev);
    const keys = path.split(".");
    let o = next;
    for (const k of keys.slice(0, -1)) o = o[k] ??= {};
    o[keys.at(-1)] = value;
    return next;
  });
  return { form, set, save, dirty, preview, navigation, cancelNavigation:()=>setNavigation(null), confirmNavigation:()=>{const action=navigation;setNavigation(null);if(action)commitNavigation(action);}, reset: () => {setBase(data);setForm(structuredClone(data.settings));setPreview(null);} };
}

export const VARIANT_LABEL = { openrouter: "OpenRouter", vercel: "Vercel AI Gateway", groq: "Groq" };
export const ENV_VAR = { openrouter: "OPENROUTER_API_KEY", vercel: "AI_GATEWAY_API_KEY", groq: "GROQ_API_KEY" };
export const usd = (v) => (v == null ? "No disponible" : `$${Number(v).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 6 })} USD`);
