import {readFile,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {gzipSync} from 'node:zlib';
import {performance} from 'node:perf_hooks';
import {adminFixture} from '../../apps/api/src/services/ai/__tests__/mi01d-fixture.js';
import {simulateRouting,effectiveDiagnostics} from '../../apps/api/src/services/ai/ai-admin-diagnostics.js';
import {TASK_PROFILES} from '../../apps/api/src/services/ai/ai-task-profiles.js';
const require=createRequire(new URL('../../packages/module-compiler/package.json',import.meta.url)),{transform}=require('esbuild');
const modules=[];
for(const name of ['AiOperations','AiSaveBar']){const src=await readFile(`apps/desktop/src/modules/runly.core/components/ai/${name}.jsx`,'utf8');const out=await transform(src,{loader:'jsx',jsx:'automatic',minify:true,format:'esm'});modules.push({name,sourceBytes:Buffer.byteLength(src),minifiedModuleBytes:Buffer.byteLength(out.code),gzipModuleBytes:gzipSync(out.code).length});}
const f=await adminFixture(),times=[];
for(let repeat=0;repeat<50;repeat++)for(const task of Object.keys(TASK_PROFILES)){const t=performance.now();simulateRouting({runtime:f.runtime,input:{task}});times.push(performance.now()-t);}
times.sort((a,b)=>a-b);
const diagnostics=await effectiveDiagnostics({runtime:f.runtime});
const output={kind:'bounded synthetic pure planning; module transpilation only, not production bundle or remote latency',modules,planning:{samples:times.length,p50Ms:times[Math.ceil(times.length*0.5)-1],p95Ms:times[Math.ceil(times.length*0.95)-1]},effectiveJsonBytes:Buffer.byteLength(JSON.stringify(diagnostics)),effects:f.effects,limitations:['module bytes exclude imported packages, CSS and bundler chunk sharing','no full ERP production build performed','planning excludes SQL/network/inference; real API page metrics are separate']};
if(process.argv.includes('--write'))await writeFile('docs/mirai-3/evidence/mi01d-profile.json',JSON.stringify(output,null,2)+'\n');console.log(JSON.stringify(output,null,2));
