import { readdir, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
const sources = ['apps/desktop/src/app/home/conversation/company-scope.js','apps/desktop/index.html','apps/desktop/src/modules/runly.core/components/ai/AiSectionNavigation.jsx','apps/desktop/src/modules/runly.core/components/ai/ai-administration.css','apps/api/src/services/ai/ai-usage-report.js','apps/api/src/services/ai/ai-execution-limits.js','apps/desktop/src/modules/runly.core/components/ai/AiSaveBar.jsx','apps/desktop/src/modules/runly.core/components/ai/AiAdvancedSettings.jsx','apps/desktop/src/modules/runly.core/components/ai/AiSimpleSettings.jsx','apps/desktop/src/modules/runly.core/components/ai/AiUsagePanel.jsx','apps/desktop/src/modules/runly.core/components/ai/AiCompanyMode.jsx','apps/desktop/src/modules/runly.core/components/ai/AiInstanceCompanies.jsx',
'apps/api/src/services/ai/ai-admin-diagnostics.js','apps/api/src/services/ai/ai-admin-activity.js','apps/api/src/routes/ai-diagnostic-routes.js','apps/api/src/routes/ai-admin-routes.js','apps/api/src/routes/ai-company-routes.js','apps/desktop/src/modules/runly.core/components/ai/AiOperations.jsx','apps/desktop/src/modules/runly.core/screens/AiSettingsScreen.jsx','apps/desktop/src/modules/runly.core/components/ai/useAiAdmin.js','packages/sdk/src/domains/ai-admin.js','apps/api/src/services/result-sets/index.js','apps/api/src/services/result-sets/store.js','apps/api/src/services/home-query/index.js',
'apps/api/src/services/home-conversations/memory.js','apps/api/src/services/home-conversations/purge-job.js','apps/api/src/routes/home-query-routes.js','apps/api/src/routes/chat/mirai-query-result.js',
'packages/validators/src/home-conversations.js','packages/sdk/src/domains/home.js','apps/desktop/src/app/home/ResultSetCard.jsx',
'apps/desktop/src/app/home/WorkspaceHome.jsx','apps/desktop/src/app/home/conversation/HomeMessages.jsx','apps/desktop/src/modules/runly.chat/components/MiraiResultCard.jsx',
  'apps/api/src/services/ai/ai-runtime.js',
  'apps/api/src/services/ai/adaptive-routing.js','apps/api/src/services/ai/ai-route-plan.js','apps/api/src/services/ai/ai-settings.js',
  'apps/api/src/services/ai/ai-effective.js','apps/api/src/services/ai/gateway/model-catalog.js','apps/api/src/routes/chat/mirai-scoped-context.js',
  'apps/api/src/services/ai/ai-stop.js','apps/api/src/services/ai/context-admission.js','apps/api/src/services/ai/ai-client.js',
  'apps/api/src/services/ai/ai-router.js','apps/api/src/services/ai/ai-usage.js','apps/api/src/services/ai/context-builder.js',
  'apps/api/src/services/ai/budget.js','apps/api/src/services/ai/attachment-reader.js','apps/api/src/services/vision-service.js',
  'apps/api/src/routes/chat/mirai-home-turn.js','apps/api/src/routes/chat/mirai-service.js','apps/api/src/routes/chat/mirai-tool-loop.js',
  'apps/api/src/routes/chat/mirai-tools.js','apps/api/src/routes/chat/mirai-history-access.js','apps/api/src/routes/chat/mirai-prompts.js',
  'apps/api/src/routes/home-conversations-routes.js','apps/api/src/services/home-conversations/service.js',
];
const hashes = async () => Object.fromEntries(await Promise.all(sources.map(async path => [path,createHash('sha256').update(await readFile(path)).digest('hex')])));
const before = await hashes();
const groups = ['apps/api/src/services/result-sets/__tests__','apps/api/src/services/ai/__tests__','apps/api/src/routes/chat/__tests__',
  'apps/api/src/services/home-conversations/__tests__','apps/api/src/services/home-query/__tests__'];
const files=[];
for(const group of groups) for(const name of await readdir(group)) {
  if(!name.endsWith('.test.js'))continue;
  if(group.includes('/chat/')&&!name.startsWith('mirai-'))continue;
  // Parser/native stress was already executed during the first regression; no parser implementation changed.
  if(name==='pdf-worker-stability.test.js'||name.endsWith('.postgres.test.js'))continue;
  files.push(`${group}/${name}`);
}
files.push('scripts/mirai-mi00/diagnostic.test.mjs');
files.push('apps/api/src/services/__tests__/vision-service.test.js','apps/api/src/services/__tests__/vision-service.describe.test.js');
files.push('apps/desktop/src/app/home/conversation/__tests__/turns.test.js','apps/desktop/src/modules/runly.chat/lib/__tests__/miraiResultBlock.test.js','packages/sdk/src/__tests__/home-stream.test.js');
files.push('scripts/mirai-mi01e/transport.test.mjs','apps/desktop/src/app/home/conversation/__tests__/company-scope.test.js');
const child=spawn(process.execPath,['--test',...files],{stdio:['ignore','pipe','pipe']});
let stdout='',stderr='';
child.stdout.on('data',b=>{stdout+=b;if(stdout.length>4*1024*1024)child.kill();});
child.stderr.on('data',b=>{stderr+=b;if(stderr.length>1024*1024)child.kill();});
const exitCode=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve);});
const count=key=>Number(new RegExp(`^# ${key} (\\d+)$`,'m').exec(stdout)?.[1]??0);
const failures=[...stdout.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map(m=>m[1]);
const summary={kind:'Node tests with simulated providers; no shared DB or real credits',files,exitCode,tests:count('tests'),
  pass:count('pass'),fail:count('fail'),skipped:count('skipped'),failures,stderrPresent:Boolean(stderr),
  sourceStable:JSON.stringify(before)===JSON.stringify(await hashes()),sources:Object.entries(before).map(([path,sha256])=>({path,sha256}))};
if(process.argv.includes('--write'))await writeFile('docs/mirai-3/evidence/mi01e-verification.json',JSON.stringify(summary,null,2)+'\n');
console.log(JSON.stringify({...summary,sources:undefined,files:undefined},null,2));
process.exitCode=exitCode===0&&summary.sourceStable?0:1;
