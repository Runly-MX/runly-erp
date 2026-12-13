import { performance } from 'node:perf_hooks';
import { writeFile } from 'node:fs/promises';
import { createAiRouter } from '../../apps/api/src/services/ai/ai-router.js';
import { createOperation } from '../../apps/api/src/services/ai/budget.js';
import { buildContext } from '../../apps/api/src/services/ai/context-builder.js';
import { estimateRequest, estimateRequestTokens } from '../../apps/api/src/services/ai/ai-usage.js';
import { compactRequest, evaluateAdmission } from '../../apps/api/src/services/ai/context-admission.js';

const tool = size => ({type:'function',function:{name:'synthetic_tool',description:'d'.repeat(size),parameters:{type:'object',properties:{value:{type:'string'}}}}});
const base = [{role:'system',content:'Reglas de seguridad sintéticas. '.repeat(10)},{role:'user',content:'Analiza el conjunto autorizado.'}];
const pair = (n,size) => [{role:'assistant',tool_calls:[{id:`c${n}`,function:{name:'synthetic_tool',arguments:'{}'}}]}, {role:'tool',tool_call_id:`c${n}`,content:JSON.stringify({text:'d'.repeat(size),serial:'DEMO-00001'})}];
const cases = [
  {name:'brief'}, {name:'one_tool',tools:1,rounds:2}, {name:'module_discovery',tools:1,growth:300,rounds:3},
  {name:'three_rounds',tools:1,rounds:3},{name:'five_rounds',tools:1,rounds:5},
  {name:'history_10',history:10},{name:'history_20',history:20},
  {name:'small_document',document:600},{name:'six_page_document',document:9000},
  {name:'extensive_document',document:30000},{name:'multiple_documents',document:18000},
  {name:'image',image:true},{name:'small_results',result:150,rounds:3,tools:1},
  {name:'large_results',result:14000,rounds:2,tools:1},{name:'dynamic_tools',tools:1,growth:14000,rounds:2},
  {name:'operation_limit',document:8500,rounds:5},{name:'individual_limit',document:13000},
  {name:'small_model_context',candidate:{contextMax:500,outputMax:1000}},{name:'cancelled',cancelled:true},
  {name:'duplicate_instructions',duplicates:true,rounds:5},
];
const quantile=(xs,q)=>[...xs].sort((a,b)=>a-b)[Math.max(0,Math.ceil(xs.length*q)-1)]??null;
const results=[];
for(const scenario of cases){
  const samples=[];
  for(let trial=0;trial<25;trial++){
    let messages=structuredClone(base), tools=scenario.tools?[tool(80)]:null;
    if(scenario.history) messages=buildContext({requiredTools:true,instructions:[base[0].content],current:base[1].content,
      recent:Array.from({length:scenario.history},(_,i)=>({role:i%2?'assistant':'user',content:'historial '.repeat(100)}))}).messages;
    if(scenario.document) messages.push(...pair(0,scenario.document));
    if(scenario.image) messages.push({role:'user',content:[{type:'image_url',image_url:{url:'data:image/png;base64,c3ludGhldGlj'}}]});
    if(scenario.duplicates) messages=[{role:'system',content:'s'.repeat(6500)},{role:'system',content:'s'.repeat(6500)},base[1]];
    const op=createOperation();let dispatched=0,stopReason='completed',recoveredTokens=0,admissionMs=0;
    const router=createAiRouter({env:{GROQ_API_KEY:'synthetic'},fetchImpl:async()=>{dispatched++;return new Response(JSON.stringify({choices:[{message:{content:'Resultado sintético.'}}]}));}});
    const estimates=[];
    for(let round=0;round<(scenario.rounds??1);round++){
      if(round){messages.push(...pair(round,scenario.result??100));if(scenario.growth)tools=[tool(scenario.growth)];}
      const start=performance.now(),compact=compactRequest({messages,tools});
      const measured=estimateRequest({...compact,maxTokens:1000});
      const gate=evaluateAdmission({...measured,requestInputLimit:4000,operationInputLimit:12000,operationInputUsed:op.tokenBudget?.spent??0,
        candidate:scenario.candidate,cancelled:scenario.cancelled??false});
      admissionMs+=performance.now()-start;recoveredTokens+=compact.report.recoveredTokens;
      estimates.push(measured.estimatedInputTokens);
      if(!gate.admitted){stopReason=gate.stopReason;break;}
      try{await router.runTask({task:'mirai_chat',messages,tools,operation:op,maxTokens:1000});}catch(e){stopReason=e.stop?.stopReason??'internal_error';break;}
    }
    samples.push({input:estimates,dispatched,stopReason,recoveredTokens,admissionMs,
      sections:estimateRequest(compactRequest({messages,tools})).sections,rawSections:estimateRequest({messages,tools}).sections,
      exactDuplicateFraction:recoveredTokens/(estimates.reduce((a,b)=>a+b,0)+recoveredTokens),
      historicalUncompactFiveRoundInput:scenario.duplicates?estimateRequestTokens([{role:'system',content:'s'.repeat(6500)},{role:'system',content:'s'.repeat(6500)},base[1]])*5:null});
  }
  const values=samples.flatMap(s=>s.input);
  results.push({scenario:scenario.name,trials:25,estimatedInputP50:quantile(values,.5),estimatedInputP95:quantile(values,.95),
    completedOperations:samples.filter(s=>s.stopReason==='completed').length,
    stoppedOperations:samples.filter(s=>s.stopReason!=='completed').length,
    admissionMsP50:quantile(samples.map(s=>s.admissionMs),.5),admissionMsP95:quantile(samples.map(s=>s.admissionMs),.95),
    ...samples[0],input:undefined});
}
const report={kind:'synthetic-scripted-payloads-and-simulated-provider; no business data or paid calls',
  tokenEstimate:'UTF-16 chars/3 plus framing, schemas, tool choice, JSON mode and flat image allowance; never exact provider tokens',
  sectionSample:'last attempted request: sections after compaction, rawSections before compaction',
  p50p95Population:'input: all attempted requests pooled across 25 scripted operations per scenario; timing: per-operation compact+evaluate only; excludes builder, policy SQL, queue, network and inference',results};
if(process.argv.includes('--write')) await writeFile('docs/mirai-3/evidence/mi01a-profile.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
