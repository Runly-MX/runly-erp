// Instance AI settings (MirAI 2.0 Block D), non-secret, in instance_config['ai.settings'] as validated JSON.
// No row = the behaviour before Block D (Groq/Ollama from env, no Gateway). Keys never live here (ai-credentials.js).
import { z } from "zod";
import { TASK_PROFILES } from "./ai-task-profiles.js";
import { MODEL_CATALOG } from "./gateway/model-catalog.js";

export const SETTINGS_KEY = "ai.settings";
export const SNAPSHOT_KEY = "ai.catalog.snapshot";
export const DATA_CLASSES = ["general", "business", "financial", "documents", "images", "transcripts"];
export const PRIVACY_LEVELS = ["external", "zdr", "local"];
export const PROFILES = ["economy", "balanced", "advanced", "custom"];
const TASKS = Object.keys(TASK_PROFILES);
const MODEL_KEYS = MODEL_CATALOG.map((e) => e.key);

const validZone = (tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } };

export const aiSettingsSchema = z.object({
  v: z.literal(1).default(1),
  enabled: z.boolean().default(true),
  groq: z.object({ enabled: z.boolean().default(true) }).default({ enabled: true }),
  ollama: z.object({ enabled: z.boolean().default(true) }).default({ enabled: true }),
  gateway: z.object({
    enabled: z.boolean().default(false),
    variant: z.enum(["openrouter", "vercel"]).nullable().default(null),
    zdr: z.boolean().default(true),
    // Block E2: images (MirAI looking at an attached photo) reach the Gateway only with this switch on.
    vision: z.boolean().default(false),
  }).default({ enabled: false, variant: null, zdr: true, vision: false }),
  // D-MT: what companies may do. Only read from the instance settings; a company's own copy ignores it.
  companies: z.object({
    defaultMode: z.enum(["inherit", "disabled"]).default("inherit"),
    allowCustom: z.boolean().default(true),
    allowedGateways: z.array(z.enum(["openrouter", "vercel"])).default(["openrouter", "vercel"]),
    allowOllama: z.boolean().default(true),
  }).default({ defaultMode: "inherit", allowCustom: true, allowedGateways: ["openrouter", "vercel"], allowOllama: true }),
  // MirAI capability policy (routes/chat/mirai-enterprise-catalog.js): keys are action keys or "read:<moduleKey>"; disabled also accepts
  // "module:<moduleKey>". The instance list applies to every company; a company's own disabled list adds to it. Empty = nothing changes.
  capabilities: z.object({
    // Instance only: staged actions / read modules an administrator granted ("module:" wildcards are never granted). A company copy ignores it.
    enabled: z.array(z.string().max(120)).max(500).default([]),
    disabled: z.array(z.string().max(120)).max(500).default([]),
  }).default({ enabled: [], disabled: [] }),
  profile: z.enum(PROFILES).default("economy"),
  budget: z.object({
    monthlyUsd: z.string().regex(/^\d{1,5}(\.\d{1,2})?$/, "Presupuesto no válido").nullable().default(null),
    timeZone: z.string().max(60).refine(validZone, "Zona horaria no válida").default("America/Mexico_City"),
  }).default({ monthlyUsd: null, timeZone: "America/Mexico_City" }),
  privacy: z.object({
    classes: z.partialRecord(z.enum(DATA_CLASSES), z.enum(PRIVACY_LEVELS)).default({}),
  }).default({ classes: {} }),
  advanced: z.object({
    tasks: z.partialRecord(z.enum(TASKS), z.object({
      provider: z.enum(["auto", "groq", "ollama", "gateway"]).default("auto"),
      model: z.enum(MODEL_KEYS).nullable().default(null),
      pinned: z.boolean().default(false),
    })).default({}),
    allowedModels: z.array(z.enum(MODEL_KEYS)).max(MODEL_KEYS.length).nullable().default(null),
    fallback: z.boolean().default(true),
    maxOutputTokens: z.number().int().min(256).max(8000).nullable().default(null),
    contextProfile: z.enum(["reduced", "standard", "extended"]).nullable().default(null),
    routing: z.object({
      // Opt-in only. Existing explicit profiles remain strict even with adaptive context enabled.
      adaptive: z.boolean().default(false),
      contextMode: z.enum(['strict', 'adaptive']).default('strict'),
      adaptiveInputTokens: z.number().int().min(4000).max(48000).default(16000),
      maxAttemptsPerCall: z.number().int().min(1).max(3).default(3),
      maxAttemptsPerOperation: z.number().int().min(1).max(24).default(24),
    }).default({ adaptive: false, contextMode: 'strict', adaptiveInputTokens: 16000, maxAttemptsPerCall: 3, maxAttemptsPerOperation: 24 }),
    modelCapabilities: z.array(z.object({
      provider: z.enum(['groq', 'ollama']), model: z.string().min(1).max(160),
      contextMax: z.number().int().min(1).max(2000000).optional(),
      outputMax: z.number().int().min(1).max(2000000).optional(),
      tools: z.boolean().optional(), structured: z.boolean().optional(), vision: z.boolean().optional(),
      streaming: z.boolean().optional(), multimodal: z.boolean().optional(), reasoning: z.boolean().optional(),
    })).max(40).default([]),
  }).prefault({}),
}).superRefine((s, ctx) => {
  if (s.gateway.enabled && !s.gateway.variant) ctx.addIssue({ code: "custom", path: ["gateway", "variant"], message: "Elige OpenRouter o Vercel AI Gateway." });
  if (s.gateway.enabled && !(Number(s.budget.monthlyUsd) > 0)) ctx.addIssue({ code: "custom", path: ["budget", "monthlyUsd"], message: "El Gateway necesita un presupuesto mensual mayor que cero." });
});

export const administrativeSettingsSchema = aiSettingsSchema.superRefine((s,ctx)=>{
  if(s.profile==='custom') for(const [task,pref] of Object.entries(s.advanced.tasks)) {
    const spec=TASK_PROFILES[task],entry=MODEL_CATALOG.find(m=>m.key===pref.model);
    if(pref.provider==='gateway'&&!spec.gateway)ctx.addIssue({code:'custom',path:['advanced','tasks',task],message:'La tarea no admite Gateway.'});
    if(pref.provider==='ollama'&&!spec.localCapable)ctx.addIssue({code:'custom',path:['advanced','tasks',task],message:'La tarea no admite procesamiento local.'});
    if(entry&&Object.entries(spec.needs).some(([k,v])=>v&&entry[k]!==true))ctx.addIssue({code:'custom',path:['advanced','tasks',task,'model'],message:'El modelo no admite las capacidades de la tarea.'});
    if(pref.model&&s.advanced.allowedModels&&!s.advanced.allowedModels.includes(pref.model))ctx.addIssue({code:'custom',path:['advanced','tasks',task,'model'],message:'El modelo no está autorizado en el catálogo permitido.'});
    if(pref.pinned&&pref.provider==='auto')ctx.addIssue({code:'custom',path:['advanced','tasks',task],message:'Selecciona un proveedor antes de fijar el destino.'});
  }
});

export const DEFAULT_SETTINGS = aiSettingsSchema.parse({});

// Stored JSON -> settings; a damaged row falls back to the defaults (never to a looser configuration than stored:
// the Gateway stays off).
export function readSettings(raw) {
  if (raw == null) return { ...DEFAULT_SETTINGS, stored: false };
  let value = raw;
  if (typeof raw === "string") { try { value = JSON.parse(raw); } catch { value = null; } }
  const parsed = aiSettingsSchema.safeParse(value);
  return parsed.success ? { ...parsed.data, stored: true } : { ...DEFAULT_SETTINGS, stored: true, damaged: true };
}

// The privacy level an instance requires for a data class (default: external, today's behaviour).
export const privacyFor = (settings, dataClass) => settings?.privacy?.classes?.[dataClass] ?? "external";
