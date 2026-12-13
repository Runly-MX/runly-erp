// Disposable API child only. This never changes production transport code.
import {Server} from 'node:net';
import pg from 'pg';
const listen=Server.prototype.listen;
Server.prototype.listen=function(...args){
  if(typeof args[0]==='number'&&args[1]===undefined)args[1]='127.0.0.1';
  return listen.apply(this,args);
};
let measuring=false,stats={queries:0,rows:0,bytes:0,maxRows:0},statements=new Set();
const query=pg.Client.prototype.query;
pg.Client.prototype.query=function(...args){
  const count=measuring;
  if(count){stats.queries++;statements.add(typeof args[0]==='string'?args[0]:args[0]?.text);}
  const record=result=>{if(count){const n=result?.rows?.length??0;stats.rows+=n;stats.maxRows=Math.max(stats.maxRows,n);stats.bytes+=Buffer.byteLength(JSON.stringify(result?.rows??[],(_k,v)=>typeof v==='bigint'?String(v):v));}};
  const last=args.length-1;
  if(typeof args[last]==='function'){
    const callback=args[last];args[last]=function(error,result){if(!error)record(result);return callback.apply(this,arguments);};
  }
  const out=query.apply(this,args);
  return out?.then?out.then(result=>{
    record(result);
    return result;
  }):out;
};
process.on('message',message=>{
  if(message?.type!=='mi01e-metrics')return;
  if(message.action==='begin'){stats={queries:0,rows:0,bytes:0,maxRows:0};statements=new Set();measuring=true;}
  else measuring=false;
  process.send?.({type:'mi01e-metrics',id:message.id,...stats,distinctStatements:statements.size,rss:process.memoryUsage().rss});
});
const local=host=>['127.0.0.1','localhost','[::1]'].includes(host);
const original=globalThis.fetch;
globalThis.fetch=(input,init)=>{
  const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);
  if(!local(url.hostname))throw Error('MI01E_NONLOCAL_FETCH_BLOCKED');
  return original(input,init);
};
