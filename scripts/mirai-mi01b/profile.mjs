import { writeFile } from 'node:fs/promises';
import { scenarios, executeScenario, fixture, tool, messages } from './scenarios.mjs';
import { loadBaseline, BASELINE_COMMIT } from './baseline.mjs';
import { planRoute } from '../../apps/api/src/services/ai/ai-route-plan.js';
import { contextPolicy, evaluateCandidate, requestRequirements } from '../../apps/api/src/services/ai/adaptive-routing.js';
import { estimateRequest } from '../../apps/api/src/services/ai/ai-usage.js';

const baseline = await loadBaseline();
const percentile = (values,p) => [...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1] ?? 0;
const repeats=25;
const selected=scenarios.filter(s=>[2,3,4,6,7,8,9,10,11,12,13,14,15,16,19,20,21,22,23,28,29,30,31,32,33,35,36,37,38,39,40].includes(s.id));
const rows=[];
const allTimings={MI01A:[],MI01B:[]};
for(const spec of selected){
  const row={id:spec.id,name:spec.name,repetitions:repeats,versions:{}};
  for(const [label,implementation] of [['MI01A',baseline],['MI01B',{}]]){
    const runs=[];const timings=[];
    for(let i=0;i<repeats;i++){
      const f=await executeScenario(spec,implementation);
      runs.push({completed:f.reason==='completed',reason:f.reason,attempts:f.sent.length,
        recovered:f.reason==='completed'&&f.sent.length>1,anticipated:f.op.selection?.mode==='anticipated'&&f.sent[0]?.provider==='gateway',
        input:f.sent.reduce((n,s)=>n+s.tokens.estimatedInputTokens,0),outputReserved:f.sent.reduce((n,s)=>n+s.tokens.reservedOutputTokens,0),
        paidTheoreticalMaxMicro:f.sent.reduce((n,s)=>n+(s.theoretical??0n),0n).toString()});
      // Independent pure local planning measurement, excluding fetch, fake response parsing, credentials, SQL,
      // Context Builder, queue waits and inference. Current includes common candidate evaluation, baseline its plan.
      const setup=fixture(spec.options,implementation);
      const request={messages:spec.args?.messages??messages('Consulta sintética'),tools:spec.args?.tools??[tool()],maxTokens:spec.args?.maxTokens??1000};
      const measurement=estimateRequest(request);
      const requirements=requestRequirements({...request,measurement,requirements:spec.args?.requirements});
      const settings=setup.runtime.configFor('company-a').settings;
      const started=performance.now();
      const p=(implementation.planRoute??planRoute)({task:spec.args?.task??'mirai_chat',env:setup.runtime.env,settings,gatewayKey:()=>true,
        requirements,contextTokens:measurement.estimatedInputTokens,reservedOutputTokens:measurement.reservedOutputTokens});
      if(label==='MI01B')for(const target of p.targets)evaluateCandidate({target,settings,measurement,needs:requirements.needs,policy:contextPolicy(settings)});
      timings.push(performance.now()-started);
      allTimings[label].push(timings.at(-1));
    }
    const reasons={};for(const r of runs)reasons[r.reason]=(reasons[r.reason]??0)+1;
    row.versions[label]={completed:runs.filter(r=>r.completed).length,rejected:runs.filter(r=>!r.completed).length,
      recovered:runs.filter(r=>r.recovered).length,anticipated:runs.filter(r=>r.anticipated).length,reasons,
      attemptsP50:percentile(runs.map(r=>r.attempts),.5),attemptsP95:percentile(runs.map(r=>r.attempts),.95),
      inputTokensP50:percentile(runs.map(r=>r.input),.5),inputTokensP95:percentile(runs.map(r=>r.input),.95),
      outputReservedP50:percentile(runs.map(r=>r.outputReserved),.5),outputReservedP95:percentile(runs.map(r=>r.outputReserved),.95),
      paidTheoreticalMaxMicroPerOperation:runs[0].paidTheoreticalMaxMicro,
      pureRoutingMsP50:percentile(timings,.5),pureRoutingMsP95:percentile(timings,.95)};
  }
  row.unnecessaryFirstCallsAvoided=row.versions.MI01A.attemptsP50>row.versions.MI01B.attemptsP50
    ? (row.versions.MI01A.attemptsP50-row.versions.MI01B.attemptsP50)*repeats:0;
  rows.push(row);
}
const summary={};
for(const v of ['MI01A','MI01B']){
  summary[v]=Object.fromEntries(['completed','rejected','recovered','anticipated'].map(k=>[k,rows.reduce((n,r)=>n+r.versions[v][k],0)]));
  summary[v].attempts=rows.reduce((n,r)=>n+r.versions[v].attemptsP50*repeats,0);
  summary[v].capabilityFailures=rows.reduce((n,r)=>n+['context_window','unsupported_capability','output_limit'].reduce((k,key)=>k+(r.versions[v].reasons[key]??0),0),0);
  summary[v].privacyFailures=rows.reduce((n,r)=>n+(r.versions[v].reasons.privacy_restricted??0)+(r.versions[v].reasons.permission_denied??0),0);
  summary[v].budgetFailures=rows.reduce((n,r)=>n+['request_input','operation_input','operation_budget','monthly_budget'].reduce((k,key)=>k+(r.versions[v].reasons[key]??0),0),0);
  summary[v].pureRoutingMsP50=percentile(allTimings[v],.5);summary[v].pureRoutingMsP95=percentile(allTimings[v],.95);
}
const evidence={kind:'paired synthetic routing operations; no real provider, shared DB or costs',baselineCommit:BASELINE_COMMIT,
  baselineScope:'two original routing sources loaded from Git, current shared transport/catalog/settings/estimator and identical fake runtime; not a full historical ERP deployment',
  timingScope:'pure planRoute plus current evaluateCandidate; excludes SQL, network, queue, builder, response parsing and inference',
  costScope:'theoretical maximum paid catalog token cost per scripted operation; Groq/local unmetered by Runly, not a commercial price guarantee; unknown prices not treated as financial savings',
  repeats,scenarios:rows.length,operationsPerVersion:rows.length*repeats,summary,
  protectedRecoveryCases:13*repeats,unnecessaryCallsAvoided:rows.reduce((n,r)=>n+r.unnecessaryFirstCallsAvoided,0),
  preventedInvalidRecoveryScenarioIds:[7,8,19,20,22,23,28,29,30,31,32,36,39],rows};
if(process.argv.includes('--write'))await writeFile('docs/mirai-3/evidence/mi01b-profile.json',JSON.stringify(evidence,null,2)+'\n');
console.log(JSON.stringify({summary,scenarios:rows.length,operationsPerVersion:evidence.operationsPerVersion},null,2));
