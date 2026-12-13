import {readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const root='docs/mirai-3/evidence',read=async n=>JSON.parse(await readFile(`${root}/mi01e-${n}.json`,'utf8'));
const verification=await read('verification'),resources=await read('resources'),build=await read('build'),product=await read('integration'),browsers=await read('browsers');
assert.equal(resources.cleanupVerified,true);assert.equal(product.errors.length,0);assert.equal(verification.sourceStable,true);assert.equal(verification.fail,0);
assert.equal(resources.sourceBlock,build.sourceBlock);
const sources=[];
for(const item of verification.sources){const sha256=createHash('sha256').update(await readFile(item.path)).digest('hex');assert.equal(sha256,item.sha256,item.path);sources.push({path:item.path,sha256});}
const drift=execFileSync('git',['diff','--name-only',resources.sourceBlock,'HEAD','--',...sources.map(x=>x.path)],{encoding:'utf8'}).trim();assert.equal(drift,'');
for(const name of ['chromium','firefox','webkit'])assert.equal(browsers.results.find(x=>x.browser===name)?.checks.length,16);
assert.ok(browsers.results.some(x=>x.realDualMembershipUiSwitch));
const artifacts=[];
for(const name of (await readdir(root)).filter(n=>n.startsWith('mi01e-')&&n.endsWith('.json')&&n!=='mi01e-source-manifest.json').sort()){
  const data=await readFile(`${root}/${name}`);artifacts.push({path:`${root}/${name}`,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')});
}
await writeFile(`${root}/mi01e-source-manifest.json`,JSON.stringify({kind:'final native runtime/frontend source witness; documentation and harness commits can follow without changing these production blobs',base:'8a1e22cf7006529470293e4cc9fc73f6c9c7fb21',functionalSource:resources.sourceBlock,buildSource:build.sourceBlock,sources,artifacts},null,2)+'\n');
console.log('Frozen source witness',resources.sourceBlock,sources.length,'production files',artifacts.length,'evidence artifacts');
