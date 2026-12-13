// Presence only, deliberately never prints env values, endpoints, tenant ids or key lengths.
import { readFile } from 'node:fs/promises';
const keys = ['GROQ_API_KEY','CHAT_MIRAI_MODEL','CHAT_MIRAI_ROUTER_MODEL','MIRAI_CONTEXT_PROFILE',
  'AI_LOCAL_ENABLED','OLLAMA_BASE_URL','AI_CREDENTIAL_KEYS','OPENROUTER_API_KEY','VERCEL_AI_GATEWAY_API_KEY'];
const observations = [];
for (const relative of ['.env','apps/api/.env','infra/installer/.env']) {
  try {
    const raw = await readFile(new URL(`../../${relative}`, import.meta.url), 'utf8');
    const map = new Map([...raw.matchAll(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/gm)].map(m => [m[1],m[2].replace(/^(['"])(.*)\1$/, '$2').trim()]));
    observations.push({ source: relative, present: Object.fromEntries(keys.map(k => [k, Boolean(map.get(k))])) });
  } catch { observations.push({ source: relative, readable: false }); }
}
console.log(JSON.stringify({ classification: 'CONFIRMADA EN CONFIGURACIÓN EFECTIVA solo para presencia en archivos locales; no acredita carga del proceso ni configuración SQL',
  effectiveRuntime: 'PENDIENTE DE VERIFICACIÓN: instance_config + ai_company_config + credenciales + entorno del proceso', observations },null,2));
