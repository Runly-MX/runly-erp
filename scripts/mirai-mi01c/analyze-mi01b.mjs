import {readFile,writeFile} from 'node:fs/promises';
import {scenarios} from '../mirai-mi01b/scenarios.mjs';
const historical=JSON.parse(await readFile('docs/mirai-3/evidence/mi01b-profile.json','utf8'));
const group={7:'negative_deliberate',8:'negative_deliberate',15:'budget_expected',16:'incompatible_expected',19:'context_exhausted',20:'negative_deliberate',
  22:'cancelled_expected',23:'cancelled_expected',28:'security_expected',29:'security_expected',30:'privacy_expected',31:'privacy_expected',32:'context_exhausted',35:'negative_deliberate',36:'budget_expected',39:'budget_expected'};
const categories={security_expected:0,privacy_expected:0,budget_expected:0,cancelled_expected:0,incompatible_expected:0,negative_deliberate:0,context_exhausted:0,recoverable_error:0,unexpected_defect:0,insufficient_information:0};
let compliant=0;const rejected=[];
for(const row of historical.rows){const expected=scenarios.find(s=>s.id===row.id)?.expected;
  for(const [reason,count]of Object.entries(row.versions.MI01B.reasons)){
    if(reason===expected)compliant+=count;
    if(reason==='completed')continue;
    const category=reason!==expected?'unexpected_defect':group[row.id]??'insufficient_information';categories[category]+=count;
    rejected.push({scenarioId:row.id,reason,count,category,expectationMatched:reason===expected});
  }
}
const result={kind:'interpretation of retained MI01-B synthetic evidence; no historical metrics rewritten',operations:historical.operationsPerVersion,
  completed:historical.summary.MI01B.completed,rejected:historical.summary.MI01B.rejected,
  grossCompletionRate:historical.summary.MI01B.completed/historical.operationsPerVersion,
  expectationCompliance:{matched:compliant,total:historical.operationsPerVersion,rate:compliant/historical.operationsPerVersion},
  note:'Completion rate is not linguistic or enterprise accuracy. Categories are mutually exclusive primary outcomes; negative tests can additionally exercise pins, 413 and unavailable destinations.',categories,rows:rejected};
if(process.argv.includes('--write'))await writeFile('docs/mirai-3/evidence/mi01c-mi01b-analysis.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
