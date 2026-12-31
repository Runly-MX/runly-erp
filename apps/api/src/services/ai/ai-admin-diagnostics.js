// Administrative projections only. Never serialize a runtime target or an environment object.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { TASK_PROFILES } from './ai-task-profiles.js';
import { aiSettingsSchema, DATA_CLASSES } from './ai-settings.js';
import { resolveCompanyConfig } from './ai-effective.js';
import { planRoute, privacyAllows } from './ai-route-plan.js';
import { contextPolicy, evaluateCandidate, candidateCapabilities, recoveryDecision, requestRequirements } from './adaptive-routing.js';
import { maxCallCostMicro, MODEL_CATALOG, availabilityOf } from './gateway/model-catalog.js';
import { microToUsd,usdToMicro } from './gateway/money.js';
import {HOME_TOOL_ROUNDS,CHAT_TOOL_ROUNDS} from './ai-execution-limits.js';

export const settingsRevision = (instance, row = null) => createHash('sha256').update(JSON.stringify([instance, row])).digest('hex');
export async function refreshAdministrativeRuntime(runtime) {
  await runtime.reload();
  if(runtime.ensureFresh && await runtime.ensureFresh()===false)throw Object.assign(new Error('No se pudo verificar la configuración vigente.'),{status:503});
}
export const TASK_LABELS = { mirai_chat:'Conversación', mirai_classify:'Clasificación', mirai_web:'Búsqueda web', builder_draft:'Diseño de módulos', help_assistant:'Ayuda', pfm_vision:'Lectura de comprobantes', mirai_vision:'Visión', transcript_analysis:'Análisis de transcripciones', ledger_import_text:'Interpretación contable' };
export const simulationSchema = z.object({
  task: z.enum(Object.keys(TASK_PROFILES)).default('mirai_chat'),
  inputTokens: z.number().int().min(0).max(2000000).default(1000),
  outputTokens: z.number().int().min(0).max(128000).default(1000),
  operationInputUsed: z.number().int().min(0).max(2000000).default(0),
  advanced: z.boolean().default(false), tools:z.boolean().optional(), vision:z.boolean().optional(), structured:z.boolean().optional(),
  dataClasses:z.array(z.enum(DATA_CLASSES)).max(6).default([]),
  unavailable:z.array(z.enum(['groq','ollama','gateway:openrouter','gateway:vercel'])).max(4).default([]),
  failure:z.enum(['rate','provider_unavailable','timeout','context_window','provider_credits','monthly_budget']).optional(),
  availableUsd:z.string().regex(/^\d{1,6}(\.\d{1,6})?$/).optional(),
  proposed:aiSettingsSchema.optional(),
}).strict();

export function simulateRouting({ runtime, companyId = null, company = false, input }) {
  const args = simulationSchema.parse(input);
  const instance = runtime.settings();
  const row = company ? runtime.companyRow(companyId) : null;
  // A proposal cannot remove instance governance, or turn a disabled company into an enabled one.
  const cfg = company ? {...resolveCompanyConfig(instance, args.proposed && row?.mode === 'custom' ? {...row,settings:args.proposed} : row),companyId} : {settings:args.proposed ?? instance,source:'instance'};
  const operationalScope=company&&cfg.mode==='custom'?{...cfg,source:'custom',companyId}:cfg;
  const settings = cfg.settings;
  const cc = operationalScope.source === 'custom' ? companyId : null;
  const profile = TASK_PROFILES[args.task];
  const requirements = requestRequirements({tools:(args.tools ?? profile.needs.tools)?[{}]:[],jsonMode:args.structured ?? profile.needs.structured,measurement:{sections:{images:(args.vision ?? profile.needs.vision)?1:0}},requirements:{advancedReasoning:args.advanced}});
  const {needs}=requirements;
  const measurement = {estimatedInputTokens:args.inputTokens,reservedOutputTokens:Math.min(args.outputTokens,settings.advanced.maxOutputTokens ?? args.outputTokens)};
  const circuit = p => args.unavailable.includes(p) || runtime.circuitOpen(p,operationalScope);
  const route = planRoute({task:args.task,env:runtime.env,settings,snapshot:runtime.snapshot(),groqKey:runtime.credentials.keyForSync('groq',cc) ?? (cc ? null : undefined),gatewayKey:v=>runtime.credentials.hasKeySync(v,cc),circuitOpen:circuit,contextTokens:args.inputTokens,reservedOutputTokens:measurement.reservedOutputTokens,requirements});
  const policy = contextPolicy(settings,runtime.env,{fallbackProfile:route.targets[0]?.paid?'standard':null});
  if (!args.task.startsWith('mirai_')) { policy.requestInputLimit=null; policy.operationInputLimit=null; }
  const exclusions=['groq','ollama','gateway'].map(provider=>{
    const reasons=[];
    if(!settings.enabled)reasons.push('disabled');
    if(route.pin)reasons.push('pin_limits_plan');
    if(provider==='gateway') {
      const v=settings.gateway.variant;
      if(!settings.gateway.enabled)reasons.push('disabled');
      if(!v)reasons.push('no_gateway_variant');
      if(!profile.gateway)reasons.push('task_not_supported');
      if(profile.gatewaySwitch&&!settings.gateway[profile.gatewaySwitch])reasons.push('vision_not_authorized');
      if(!runtime.credentials.hasKeySync(v,cc))reasons.push('missing_credential');
      if(circuit(`gateway:${v}`))reasons.push('circuit_open');
    } else {
      if(!settings[provider].enabled)reasons.push('disabled');
      if(provider==='ollama'&&(!profile.localCapable||!runtime.status().ollama.configured))reasons.push('local_not_available_for_task');
      if(provider==='groq'&&!runtime.credentials.hasKeySync('groq',cc))reasons.push('missing_credential');
      if(circuit(provider))reasons.push('circuit_open');
    }
    const privacy=provider==='ollama'?'local':provider==='gateway'&&settings.gateway.zdr?'external-zdr':'external';
    if(![profile.dataClass,...args.dataClasses].every(c=>privacyAllows(settings.privacy.classes[c]??'external',privacy)))reasons.push('privacy_restricted');
    if(!route.targets.some(t=>t.provider===provider)&&!reasons.length)reasons.push('model_unavailable_incompatible_or_outside_strategy');
    return {provider,reasons};
  });
  const models=MODEL_CATALOG.map(m=>({key:m.key,compatible:Object.entries(needs).every(([k,v])=>!v||m[k]===true)&&m.contextMax>=args.inputTokens+measurement.reservedOutputTokens&&m.outputMax>=measurement.reservedOutputTokens,allowed:!settings.advanced.allowedModels||settings.advanced.allowedModels.includes(m.key),availability:settings.gateway.variant?availabilityOf(m,settings.gateway.variant,runtime.snapshot()):'unsupported',contextMax:m.contextMax,outputMax:m.outputMax}));
  const candidates = route.targets.map(target=>{
    const decision=evaluateCandidate({target,settings,measurement,needs,policy,operationInputUsed:args.operationInputUsed,task:args.task,policyAllowed:args.dataClasses.every(c=>privacyAllows(settings.privacy.classes[c] ?? 'external',target.privacy))});
    const cost=target.paid ? maxCallCostMicro(target.entry,target.gateway,{inputTokens:args.inputTokens,maxOutputTokens:measurement.reservedOutputTokens},runtime.snapshot()) : 0n;
    const budgetBlocked=target.paid && args.availableUsd!==undefined && Number(microToUsd(cost))>Number(args.availableUsd);
    const caps=candidateCapabilities(target,settings);
    const knownModel=target.entry||caps||Object.values(TASK_PROFILES).some(p=>p.groqDefaultModel===target.model);
    return {provider:target.provider,gateway:target.gateway ?? null,model:knownModel?target.model:null,paid:target.paid,privacy:target.privacy,admitted:decision.admitted&&!budgetBlocked,stopReason:budgetBlocked?'monthly_budget':decision.stopReason,capabilityState:decision.capabilityState ?? (caps?'known':'unknown'),contextMax:caps?.contextMax ?? null,outputMax:caps?.outputMax ?? null,estimatedMaximumUsd:cost==null?null:microToUsd(cost)};
  });
  const preferred=candidates[0] ?? null;
  const selected=candidates.find(c=>c.admitted) ?? null;
  const fallback=selected && !route.pin && settings.advanced.fallback ? candidates.slice(candidates.indexOf(selected)+1).filter(c=>c.admitted) : [];
  return {v:1,simulation:true,sideEffects:false,task:args.task,profile:settings.profile,source:cfg.source,selection:route.selection ?? null,pin:route.pin===true,override:route.override ?? 'none',reason:route.reason,policy,measurement,requirements,candidates,preferred,selected,fallback,
    unavailable:route.diagnostics ?? {},exclusions,models,
    recovery:args.failure ? recoveryDecision({reason:args.failure,fallback:!route.pin&&settings.advanced.fallback,nextPaid:fallback[0]?.paid===true,nextAvailable:fallback.length>0}) : null,
    budgetEvidence:args.availableUsd!==undefined?'hypothetical':'not_checked',
    warning:'Simulación determinista: no verifica saldo, disponibilidad remota ni contenido empresarial.'};
}

// Real operations seen in the last 30 days per provider key: the only proof that a provider works in this instance.
// Gateways come from ai_spend (it knows the variant); Groq and Ollama from chat_mirai_run. Counts only; no content.
export async function providerEvidence(prisma, companyId = null) {
  const out = {};
  if (!prisma?.$queryRawUnsafe) return out;
  const scope = companyId ? ' AND company_id = $1::uuid' : '', args = companyId ? [companyId] : [];
  const rows = (sql) => prisma.$queryRawUnsafe(sql, ...args).catch(() => []);
  const [runs, spend] = await Promise.all([
    rows(`SELECT provider AS key, max(created_at) FILTER (WHERE error IS NULL AND NOT cancelled) AS ok, max(created_at) FILTER (WHERE error IS NOT NULL AND NOT cancelled) AS bad, count(*)::int AS calls
      FROM chat_mirai_run WHERE created_at > now() - interval '30 days' AND provider IN ('groq','ollama')${scope} GROUP BY 1`),
    rows(`SELECT 'gateway:' || gateway AS key, max(created_at) FILTER (WHERE failure IS NULL) AS ok, max(created_at) FILTER (WHERE failure IS NOT NULL) AS bad, count(*)::int AS calls
      FROM ai_spend WHERE created_at > now() - interval '30 days' AND gateway IS NOT NULL${scope} GROUP BY 1`),
  ]);
  for (const r of [...runs, ...spend]) out[r.key] = { lastOkAt: r.ok ? new Date(r.ok).toISOString() : null, lastErrorAt: r.bad ? new Date(r.bad).toISOString() : null, calls: Number(r.calls) };
  return out;
}

export async function effectiveDiagnostics({runtime,companyId=null,company=false,budgetState=undefined,prisma=null}) {
  const evidence = await providerEvidence(prisma, company ? companyId : null);
  const instance=runtime.settings(), row=company?runtime.companyRow(companyId):null;
  const cfg=company?runtime.configFor(companyId):{settings:instance,source:'instance'};
  const operationalScope=company&&cfg.mode==='custom'?{...cfg,source:'custom',companyId}:cfg;
  const settings=cfg.settings;
  let available=null;
  try {
    if(company&&cfg.source==='disabled') available=null;
    else if(company&&cfg.source==='inherit') {
      const shared=await runtime.budget.state();available=shared.availableMicro ?? 0n;
      if(cfg.quotaUsd){const quota=budgetState ?? await runtime.budget.state({kind:'quota',companyId,limit:{limitMicro:usdToMicro(cfg.quotaUsd),timeZone:instance.budget.timeZone}});const quotaAvailable=quota.availableMicro??0n;if(quotaAvailable<available)available=quotaAvailable;}
    }else {
      const b=budgetState ?? (company&&cfg.source==='custom'?await runtime.budget.state({kind:'company',companyId,limit:{limitMicro:settings.budget.monthlyUsd?usdToMicro(settings.budget.monthlyUsd):null,timeZone:settings.budget.timeZone}}):await runtime.budget.state());
      available=b.availableMicro ?? 0n;
    }
  }catch{available=null;/* Unknown ledger is reported as unknown, never fabricated as zero. */}
  const tasks=Object.entries(TASK_PROFILES).map(([task,p])=>{
    const vars=Array.isArray(p.envOverrideVar)?p.envOverrideVar:[p.envOverrideVar];
    const pin=vars.find(v=>v&&runtime.env[v]);
    const sim=simulateRouting({runtime,companyId,company,input:{task,...(available!==null?{availableUsd:microToUsd(available)}:{})}});
    return {key:task,label:TASK_LABELS[task] ?? task,needs:p.needs,dataClass:p.dataClass,gateway:p.gateway,local:p.localCapable,preference:settings.advanced.tasks[task] ?? null,pin:pin?{source:'infrastructure',variable:pin,provider:'groq',requiresRestart:true}:null,selected:sim.selected,candidates:sim.candidates,reason:sim.reason,override:sim.override};
  });
  const providers=['groq','ollama','gateway:openrouter','gateway:vercel'].map(key=>{
    const provider=key.split(':')[0],variant=key.split(':')[1];
    const enabled=provider==='gateway'?settings.gateway.enabled&&settings.gateway.variant===variant:settings[provider].enabled;
    const cc=operationalScope.source==='custom'?companyId:null;
    const configured=provider==='ollama'?runtime.status().ollama.configured:runtime.credentials.hasKeySync(variant ?? provider,cc);
    const open=runtime.circuitOpen(key,operationalScope);
    return {key,enabled,configured,circuitOpen:open,operational:open?'temporarily_unavailable':evidence[key]?.lastOkAt?'verified':'unverified',calls30d:evidence[key]?.calls ?? 0,lastErrorAt:evidence[key]?.lastErrorAt ?? null,budgetState:provider==='gateway'&&settings.enabled?(available===null?'unknown':available===0n?'blocked':'available'):'not_applicable',lastVerifiedAt:evidence[key]?.lastOkAt ?? null,externalBalanceUsd:null,tasks:tasks.filter(t=>t.candidates.some(c=>c.provider===provider&&(!variant||c.gateway===variant))).map(t=>t.key)};
  });
  // Company view reveals effective routing and governing restrictions, never the shared budget, keys or endpoints.
  return {v:1,at:new Date().toISOString(),scope:company?'company':'instance',revision:settingsRevision(instance,row),source:cfg.source,profile:settings.profile,enabled:settings.enabled,context:contextPolicy(settings,runtime.env,{fallbackProfile:tasks.find(t=>t.key==='mirai_chat')?.candidates[0]?.paid?'standard':null}),execution:{homeToolRounds:HOME_TOOL_ROUNDS,chatToolRounds:CHAT_TOOL_ROUNDS,policy:'strict'},fallback:settings.advanced.fallback,routing:settings.advanced.routing,privacy:settings.privacy.classes,tasks,providers,resultSets:{ttlSeconds:86400,maxMembers:20000,perOwner:32,perCompany:128,revalidation:'all_members',certification:'MI01-E'},telemetry:{source:'best_effort',coverage:'MirAI runs only; historical fields may be unknown'}};
}
