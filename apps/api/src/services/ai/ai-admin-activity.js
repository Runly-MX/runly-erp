import { z } from 'zod';
import { STOP_REASONS } from './ai-stop.js';
import { Prisma } from '@prisma/client';
import {TASK_PROFILES} from './ai-task-profiles.js';
import {microToUsd} from './gateway/money.js';
const safe = (v, allowed) => allowed.includes(v) ? v : null;
const n = v => Number.isFinite(v) && v >= 0 ? v : null;
const provider = v => safe(v,['groq','ollama','gateway']);
const token = v => typeof v==='string' && /^[a-zA-Z0-9_./:-]{1,160}$/.test(v) ? v : null;
export const activitySchema=z.object({page:z.coerce.number().int().min(1).max(10000).default(1),limit:z.coerce.number().int().min(1).max(50).default(20),from:z.string().date().optional(),to:z.string().date().optional(),provider:z.enum(['groq','ollama','gateway']).optional(),feature:z.enum(['home','direct','panel','mention']).optional(),task:z.enum(Object.keys(TASK_PROFILES)).optional(),stopReason:z.enum(STOP_REASONS).optional(),model:z.string().regex(/^[a-zA-Z0-9_./:-]{1,160}$/).optional(),recovered:z.enum(['true','false']).optional(),status:z.enum(['completed','interrupted','unknown']).optional()}).strict();

// Closed projection. Never return tool_calls, errors, actor/conversation IDs, arbitrary context, or business results.
export function operationView(r) {
  const ctx=r.context ?? {},sel=ctx.selection ?? {},stop=safe(ctx.stop?.stopReason,STOP_REASONS);
  const calls=Array.isArray(r.aiCalls)?r.aiCalls.slice(0,128):[];
  const outcome=ctx.outcome ?? {};
  const sumCost=key=>{const values=calls.map(c=>c[key]).filter(v=>typeof v==='string'&&/^\d{1,20}$/.test(v));return values.length?microToUsd(values.reduce((a,b)=>a+BigInt(b),0n)):null;};
  const fallbackCalls=calls.filter(c=>['groq','ollama','gateway:openrouter','gateway:vercel'].includes(c.fallbackFrom));
  return {id:r.id,at:r.createdAt,task:token(r.feature),provider:provider(r.provider),gateway:r.provider==='gateway'?safe(calls.filter(c=>c.provider==='gateway').at(-1)?.gateway??sel.selected?.gateway,['openrouter','vercel']):null,model:token(r.model),profile:safe(sel.profile,['economy','balanced','advanced','custom','legacy']),initialProvider:provider(calls[0]?.fallbackFrom?.split(':')[0] ?? calls[0]?.provider),finalProvider:provider(r.provider),attempts:n(sel.attempts),fallbacks:fallbackCalls.length,rounds:n(r.iterations),latencyMs:n(r.latencyMs),inputTokens:n(r.inputTokens),outputTokens:n(r.outputTokens),estimatedInputTokens:n(r.estimatedInputTokens),stopReason:stop,status:stop?stop==='completed'?'completed':'interrupted':'unknown',recovered:sel.mode==='recovery'||fallbackCalls.length>0,queryState:safe(outcome.queryState,['completed','partial','unknown','unavailable']),generationState:stop?stop==='completed'?'completed':'interrupted':'unknown',resultState:safe(outcome.resultState,['available','partial','unknown','unavailable']),partialResults:typeof ctx.stop?.partialResultsAvailable==='boolean'?ctx.stop.partialResultsAvailable:null,
    applicableLimit:n(ctx.stop?.applicableLimit),operationInputUsed:n(ctx.stop?.operationInputUsed),reservedOutputTokens:n(ctx.stop?.reservedOutputTokens),costUsd:null,costSource:'ledger_separate',estimatedCostUsd:sumCost('costEstimatedMicro'),reportedCostUsd:sumCost('costReportedMicro'),costCoverage:'known_call_fragments_only',calls:calls.map(c=>({task:token(c.task),provider:provider(c.provider),gateway:safe(c.gateway,['openrouter','vercel']),model:token(c.model),fallbackFrom:safe(c.fallbackFrom,['groq','ollama','gateway:openrouter','gateway:vercel']),attempts:n(c.attempts),inputTokens:n(c.usage?.input),outputTokens:n(c.usage?.output),stopReason:safe(c.stop?.stopReason,STOP_REASONS)}))};
}

export function createAiActivity({prisma}) {
  return async ({companyId=null,input={},id=null})=>{
    const q=activitySchema.parse(input),where={...(companyId?{companyId}:{}),...(id?{id}:{}),...(q.provider?{provider:q.provider}:{}),...(q.feature?{feature:q.feature}:{}),...(q.model?{model:q.model}:{}),...(q.from||q.to?{createdAt:{...(q.from?{gte:new Date(`${q.from}T00:00:00Z`)}:{}),...(q.to?{lt:new Date(Date.parse(`${q.to}T00:00:00Z`)+86400000)}:{})}}:{})};
    if(q.from&&q.to&&(q.to<q.from||Date.parse(q.to)-Date.parse(q.from)>366*86400000))throw Object.assign(new Error('Periodo no válido; máximo un año.'),{status:400});
    const and=[];
    if(q.task)and.push({aiCalls:{array_contains:[{task:q.task}]}});
    if(q.stopReason)and.push({context:{path:['stop','stopReason'],equals:q.stopReason}});
    if(q.status==='completed')and.push({context:{path:['stop','stopReason'],equals:'completed'}});
    if(q.status==='interrupted')and.push({context:{path:['stop','stopReason'],string_starts_with:''}},{NOT:{context:{path:['stop','stopReason'],equals:'completed'}}});
    if(q.recovered){const recovered={OR:[{context:{path:['selection','mode'],equals:'recovery'}},...['groq','ollama','gateway:openrouter','gateway:vercel'].map(fallbackFrom=>({aiCalls:{array_contains:[{fallbackFrom}]}}))]};and.push(q.recovered==='true'?recovered:{NOT:recovered});}
    if(q.status==='unknown')and.push({OR:[{context:{equals:Prisma.DbNull}},{context:{path:['stop','stopReason'],equals:Prisma.JsonNull}}]});
    if(and.length)where.AND=and;
    const [rows,total]=await Promise.all([prisma.chatMiraiRun.findMany({where,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:id?0:(q.page-1)*q.limit,take:id?1:q.limit,select:{id:true,createdAt:true,feature:true,provider:true,model:true,context:true,aiCalls:true,iterations:true,latencyMs:true,inputTokens:true,outputTokens:true,estimatedInputTokens:true}}),prisma.chatMiraiRun.count({where})]);
    return {items:rows.map(operationView),total,page:q.page,limit:q.limit,telemetry:'best_effort',externalBalanceUsd:null};
  };
}
