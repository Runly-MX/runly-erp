import {spawnSync,execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {resolve,dirname,relative} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {isolatedEnv} from '../fixtures/studio/isolated-env.mjs';
import assert from 'node:assert/strict';

if(!process.argv.includes('--isolated')){
  const env=isolatedEnv({NODE_ENV:'production',DATABASE_URL:'postgresql://127.0.0.1/unused_build',SUPABASE_URL:'http://127.0.0.1',VITE_BASE_PATH:'/'});
  const result=spawnSync(process.execPath,['--max-old-space-size=4096',...process.argv.slice(1),'--isolated'],{env,windowsHide:true,stdio:'inherit'});process.exit(result.status??1);
}
const desktop=createRequire(new URL('../../apps/desktop/package.json',import.meta.url));
const {build}=await import(pathToFileURL(desktop.resolve('vite')));
const outDir=resolve('.git/agent-sessions/mi01e-build'),envDir=resolve('.git/agent-sessions/mi01e-work');await mkdir(envDir,{recursive:true});
assert.equal(outDir,resolve('.git','agent-sessions','mi01e-build'),'Only this session disposable build output may be emptied');
const sourceBlock=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),started=performance.now();
await build({root:resolve('apps/desktop'),configFile:resolve('apps/desktop/vite.config.js'),envDir,build:{outDir,emptyOutDir:true,manifest:true,reportCompressedSize:false},logLevel:'warn'});
const files=[];
async function walk(dir){for(const entry of await readdir(dir,{withFileTypes:true})){const p=resolve(dir,entry.name);if(entry.isDirectory())await walk(p);else{const b=await readFile(p);files.push({file:relative(outDir,p).replaceAll('\\','/'),bytes:b.length,...(p.endsWith('.js')?{gzipBytes:gzipSync(b).length}:{})});}}}
await walk(outDir);
const manifest=JSON.parse(await readFile(resolve(outDir,'.vite/manifest.json'),'utf8'));
const initial=new Set();function visit(key){if(initial.has(key))return;initial.add(key);for(const child of manifest[key]?.imports??[])visit(child);}visit('index.html');
const initialFiles=[...initial].map(k=>manifest[k]?.file).filter(Boolean).map(n=>files.find(f=>f.file===n)).filter(Boolean);
const result={kind:'complete production Vite configuration; only envDir/output directory differ, no historical full-build comparison',sourceBlock,durationMs:performance.now()-started,artifactFiles:files.length,totalBytes:files.reduce((n,f)=>n+f.bytes,0),javascriptBytes:files.filter(f=>f.file.endsWith('.js')).reduce((n,f)=>n+f.bytes,0),entryStaticClosure:initialFiles,administrationChunks:files.filter(f=>/Ai(Settings|Operations|Advanced|Simple|Usage)/.test(f.file)),homeChunks:files.filter(f=>/WorkspaceHome|HomeMessages|ResultSetCard/.test(f.file)),largestJavascript:files.filter(f=>f.file.endsWith('.js')).sort((a,b)=>b.bytes-a.bytes).slice(0,10),limitations:['gzip computed independently per file; actual deployment compression/chunk sharing differ','entry static closure excludes lazy application/auth/shell/Home chunks; browser network measurement is separate','no API/worker Docker image built; API executes source JavaScript in the native integration']};
await writeFile('docs/mirai-3/evidence/mi01e-build.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
