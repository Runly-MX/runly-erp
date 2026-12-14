// Unique test executable names avoid Windows image locks after deliberate aborts; dependencies stay in one target tree.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readdirSync, existsSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..','src-tauri')
const target=resolve(process.env.CARGO_TARGET_DIR??join(root,'target-pos-lab'))
const args=process.argv.slice(2)
const tests=args.includes('--all')
  ? readdirSync(join(root,'tests'),{withFileTypes:true}).filter(entry=>entry.isFile()&&entry.name.endsWith('.rs')).map(entry=>entry.name.slice(0,-3)).sort()
  : args.filter(arg=>arg!=='--online')
if(args.includes('--all')&&args.some(arg=>!['--all','--online'].includes(arg)))throw new Error('--all cannot be combined with target names')
if(!tests.length||tests.some((t)=>!/^[a-z][a-z0-9_]*$/.test(t)||!existsSync(join(root,'tests',`${t}.rs`))))throw new Error('Pass the affected integration target names, e.g. edge_refund store refund')
const suffix=`-owned-${process.pid}-${randomUUID().slice(0,8)}`
const temp=mkdtempSync(join(tmpdir(),'runly-native-tests-'))
writeFileSync(join(temp,'.runly-lab-owner'),JSON.stringify({owner:'test-native-integration',pid:process.pid,purpose:'native integration tests',expires:new Date(Date.now()+3600000).toISOString()}))
const env={...process.env,RUNLY_LR_APP_ID:'runly.pos',CARGO_TARGET_DIR:target}
let failed=false
const relocated=[]
try{
  for(const test of tests){
    const build=spawnSync('cargo',['rustc','--locked','--features','lab',...(args.includes('--online')?[]:['--offline']),'--test',test,'--','-C',`extra-filename=${suffix}`],{cwd:root,env,stdio:'inherit'})
    if(build.error||build.status!==0){failed=true;console.error(`BUILD FAILED ${test}`);continue}
    const name=`${test}${suffix}${process.platform==='win32'?'.exe':''}`
    let exe=join(target,'debug','deps',name)
    // A build target or cargo config can move the profile directory; locate this invocation's unique file instead.
    if(!existsSync(exe)){const found=existsSync(target)?readdirSync(target,{recursive:true}).find(entry=>basename(String(entry))===name):null;if(found){exe=join(target,String(found));relocated.push(exe)}else console.error(`EXECUTABLE NOT FOUND ${exe}; target tree top level: ${existsSync(target)?readdirSync(target).join(','):'missing'}`)}
    const r=spawnSync(exe,['--test-threads=1'],{cwd:root,env:{...env,TEMP:temp,TMP:temp,TMPDIR:temp},stdio:'inherit'})
    if(r.error||r.status!==0){failed=true;console.error(`TEST FAILED ${test} (exit ${r.status===null?'none':'0x'+(r.status>>>0).toString(16)}${r.signal?`, signal ${r.signal}`:''}${r.error?`, ${r.error.code??r.error.message}`:''})`)}
  }
}finally{
  // Only files from this invocation are removed; old locked executables and other sessions' targets are untouched.
  for(const file of relocated)rmSync(file,{force:true,maxRetries:10,retryDelay:500})
  const deps=resolve(target,'debug','deps')
  for(const name of (existsSync(deps)?readdirSync(deps):[]).filter((n)=>tests.some((t)=>n.startsWith(`${t}${suffix}.`)))){
    const file=resolve(deps,name);if(!file.startsWith(deps+sep))throw new Error('CLEANUP_SCOPE')
    rmSync(file,{force:true,maxRetries:10,retryDelay:500})
  }
  if(!resolve(temp).startsWith(resolve(tmpdir())+sep)||!existsSync(join(temp,'.runly-lab-owner')))throw new Error('CLEANUP_SCOPE')
  rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:500})
  console.log('Owned test executables and temporary test data removed.')
}
process.exitCode=failed?1:0
