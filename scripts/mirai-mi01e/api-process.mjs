import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

export async function secondApi(env) {
  const reserve=createServer();await new Promise(r=>reserve.listen(0,'127.0.0.1',r));const port=reserve.address().port;await new Promise(r=>reserve.close(r));
  const child=spawn(process.execPath,['--import',pathToFileURL(resolve('scripts/mirai-mi01e/egress.mjs')).href,'apps/api/src/index.js'],{env:{...env,RUNLY_API_PORT:String(port)},windowsHide:true,stdio:['ignore','pipe','pipe']});
  let logs='';for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{logs+=b;if(logs.length>1024*1024)logs=logs.slice(-512*1024);});
  const close=async()=>{if(child.exitCode!==null||child.signalCode!==null)return;const stopped=new Promise(r=>child.once('exit',r));child.kill();await stopped;child.stdout.destroy();child.stderr.destroy();};
  try{
    for(let i=0;;i++){try{if((await fetch(`http://127.0.0.1:${port}/health`,{signal:AbortSignal.timeout(1000)})).ok)break;}catch{}if(child.exitCode!==null||i===90)throw Error(`Second API startup failed: ${logs.slice(-1500)}`);await delay(300);}
    return {url:`http://127.0.0.1:${port}`,close};
  }catch(e){await close();throw e;}
}
