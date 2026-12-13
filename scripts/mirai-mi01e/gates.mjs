import {spawn} from 'node:child_process';
import {writeFile} from 'node:fs/promises';
const checks=[
 ['privacy','scripts/check-repository-privacy.mjs'],
 ['secrets','scripts/check-repository-privacy.mjs','--secrets'],
 ['company-scope','scripts/check-company-scope.mjs'],
 ['uuid-policy','scripts/enforce-uuid-policy.mjs'],
 ['supabase-schema-ownership','scripts/enforce-supabase-schema-ownership-policy.mjs'],
 ['dependency-policy','scripts/check-dependency-policy.mjs'],
];
const results=[];
for(const [name,...args]of checks){
  const started=performance.now(),child=spawn(process.execPath,args,{windowsHide:true,stdio:['ignore','pipe','pipe']});let output='';
  for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{output+=b;if(output.length>1024*1024)child.kill();});
  const timer=setTimeout(()=>child.kill(),180000),exitCode=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve);});clearTimeout(timer);
  // Only public diagnostic summaries are retained, never raw machine paths or scan findings.
  results.push({name,exitCode,ms:performance.now()-started,summary:output.split(/\r?\n/).filter(x=>/passed|OK|findings|revisados|scanned|leaks|violations|Privacy|privacy/i.test(x)).map(x=>x.replace(/[A-Z]:[\\/][^\s]+/g,'[workspace]')).slice(-6)});
  console.log(name,exitCode,results.at(-1).summary.join(' '));
}
await writeFile('docs/mirai-3/evidence/mi01e-gates.json',JSON.stringify({kind:'repository policy scripts against current tracked/staged candidate; directed ESLint and full Vite build recorded separately',results},null,2)+'\n');
process.exitCode=results.every(x=>x.exitCode===0)?0:1;
