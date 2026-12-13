// Administrative projections only. Never serialize a runtime target or an environment object.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { TASK_PROFILES } from './ai-task-profiles.js';
import { aiSettingsSchema, DATA_CLASSES } from './ai-settings.js';
import { resolveCompanyConfig } from './ai-effective.js';
import { planRoute, privacyAllows } from './ai-route-plan.js';
import { contextPolicy, evaluateCandidate, candidateCapabilities, recoveryDecision } from './adaptive-routing.js';
import { maxCallCostMicro, MODEL_CATALOG, availabilityOf } from './gateway/model-catalog.js';
import { microToUsd } from './gateway/money.js';

export const settingsRevision = (instance, row = null) => createHash('sha256').update(JSON.stringify([instance, row])).digest('hex');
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
  const cfg = company ? resolveCompanyConfig(instance, args.proposed && row?.mode === 'custom' ? {...row,settings:args.proposed} : row) : {settings:args.proposed ?? instance,source:'instance'};
  const settings = cfg.settings;
  const cc = cfg.source === 'custom' ? companyId : null;
  const profile = TASK_PROFILES[args.task];
  const needs = {...profile.needs,...Object.fromEntries(['tools','vision','structured'].filter(k=>args[k]!==undefined).map(k=>[k,args[k]]))};
  const requirements = {needs,advanced:args.advanced};
  const measurement = {estimatedInputTokens:args.inputTokens,reservedOutputTokens:Math.min(args.outputTokens,settings.advanced.maxOutputTokens ?? args.outputTokens)};
  const policy = contextPolicy(settings,runtime.env);
  if (!args.task.startsWith('mirai_')) { policy.requestInputLimit=null; policy.operationInputLimit=null; }
  const circuit = p => args.unavailable.includes(p) || runtime.circuitOpen(p,cfg);
  const route = planRoute({task:args.task,env:runtime.env,settings,snapshot:runtime.snapshot(),groqKey:runtime.credentials.keyForSync('groq',cc) ?? (cc ? null : undefined),gatewayKey:v=>runtime.credentials.hasKeySync(v,cc),circuitOpen:circuit,contextTokens:args.inputTokens,reservedOutputTokens:measurement.reservedOutputTokens,requirements});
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
    return {provider:target.provider,gateway:target.gateway ?? null,model:target.model,paid:target.paid,privacy:target.privacy,admitted:decision.admitted&&!budgetBlocked,stopReason:budgetBlocked?'monthly_budget':decision.stopReason,capabilityState:decision.capabilityState ?? (caps?'known':'unknown'),contextMax:caps?.contextMax ?? null,outputMax:caps?.outputMax ?? null,estimatedMaximumUsd:cost==null?null:microToUsd(cost)};
  });
  const preferred=candidates[0] ?? null;
  const selected=candidates.find(c=>c.admitted) ?? null;
  const fallback=selected && !route.pin && settings.advanced.fallback ? candidates.slice(candidates.indexOf(selected)+1).filter(c=>c.admitted) : [];
  return {v:1,simulation:true,sideEffects:false,task:args.task,profile:settings.profile,source:cfg.source,selection:route.selection ?? null,pin:route.pin===true,override:route.override ?? 'none',reason:route.reason,policy,measurement,requirements,candidates,preferred,selected,fallback,
    unavailable:route.diagnostics ?? {},exclusions,models,
    recovery:args.failure ? recoveryDecision({reason:args.failure,fallback:!route.pin&&settings.advanced.fallback,nextPaid:fallback[0]?.paid===true}) : null,
    budgetEvidence:args.availableUsd!==undefined?'hypothetical':'not_checked',
    warning:'Simulación determinista: no verifica saldo, disponibilidad remota ni contenido empresarial.'};
}

export async function effectiveDiagnostics({runtime,companyId=null,company=false}) {
  const instance=runtime.settings(), row=company?runtime.companyRow(companyId):null;
  const cfg=company?runtime.configFor(companyId):{settings:instance,source:'instance'};
  const settings=cfg.settings;
  const tasks=Object.entries(TASK_PROFILES).map(([task,p])=>{
    const vars=Array.isArray(p.envOverrideVar)?p.envOverrideVar:[p.envOverrideVar];
    const pin=vars.find(v=>v&&runtime.env[v]);
    const sim=simulateRouting({runtime,companyId,company,input:{task}});
    return {key:task,label:TASK_LABELS[task] ?? task,needs:p.needs,dataClass:p.dataClass,gateway:p.gateway,local:p.localCapable,preference:settings.advanced.tasks[task] ?? null,pin:pin?{source:'infrastructure',variable:pin,provider:'groq',requiresRestart:true}:null,selected:sim.selected,candidates:sim.candidates,reason:sim.reason,override:sim.override};
  });
  const providers=['groq','ollama','gateway:openrouter','gateway:vercel'].map(key=>{
    const provider=key.split(':')[0],variant=key.split(':')[1];
    const enabled=provider==='gateway'?settings.gateway.enabled&&settings.gateway.variant===variant:settings[provider].enabled;
    const cc=cfg.source==='custom'?companyId:null;
    const configured=provider==='ollama'?runtime.status().ollama.configured:runtime.credentials.hasKeySync(variant ?? provider,cc);
    const open=runtime.circuitOpen(key,cfg);
    return {key,enabled,configured,circuitOpen:open,operational:open?'temporarily_unavailable':'unverified',lastVerifiedAt:null,externalBalanceUsd:null,tasks:tasks.filter(t=>t.candidates.some(c=>c.provider===provider&&(!variant||c.gateway===variant))).map(t=>t.key)};
  });
  // Company view reveals effective routing and governing restrictions, never the shared budget, keys or endpoints.
  return {v:1,at:new Date().toISOString(),scope:company?'company':'instance',revision:settingsRevision(instance,row),source:cfg.source,profile:settings.profile,enabled:settings.enabled,context:contextPolicy(settings,runtime.env),fallback:settings.advanced.fallback,routing:settings.advanced.routing,privacy:settings.privacy.classes,tasks,providers,resultSets:{ttlSeconds:86400,maxMembers:20000,perOwner:32,perCompany:128,revalidation:'all_members',certification:'MI01-E'},telemetry:{source:'best_effort',coverage:'MirAI runs only; historical fields may be unknown'}};
}
