import {createServer} from 'node:http';

export async function providerSimulator() {
  let mode='answer',expectedKey=null,epoch=0;const calls=[],timers=new Set();
  const server=createServer(async(req,res)=>{
    const chunks=[];for await(const c of req)chunks.push(c);
    if(!req.url.includes('/chat/completions')){
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data:{limit:10,usage:0,total_credits:10,total_usage:0}}));return;
    }
    const body=JSON.parse(Buffer.concat(chunks).toString());
    const provider=req.url.startsWith('/groq')?'groq':'gateway';
    const toolId=`mi01e-read-once-${epoch}`;
    const hasResult=body.messages?.some(m=>m.role==='tool'&&m.tool_call_id===toolId);
    calls.push({provider,model:body.model,stream:Boolean(body.stream),toolCount:body.tools?.length??0,expectedCredential:expectedKey?req.headers.authorization===`Bearer ${expectedKey}`:null,toolResults:body.messages?.filter(m=>m.role==='tool').map(m=>m.tool_call_id)??[],toolOutcomes:body.messages?.filter(m=>m.role==='tool').map(m=>{try{const v=JSON.parse(m.content);return {keys:Object.keys(v),error:typeof v.error==='string'?v.error.slice(0,160):null};}catch{return {unstructured:true};}})??[]});
    const fail=(status,message)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message}}));};
    if(mode==='context'&&provider==='groq')return fail(400,'context_length_exceeded');
    if(mode==='recover_after_tool'&&hasResult&&provider==='groq')return fail(400,'context_length_exceeded');
    if(mode==='failed_generation'&&hasResult)return fail(503,'Synthetic generation unavailable');
    const wantsTool=['tool','recover_after_tool','failed_generation','cancel_after_tool'].includes(mode)&&!hasResult;
    const call={id:toolId,type:'function',function:{name:'show_query_result',arguments:JSON.stringify({module:'runly.inventory',entity:'item',op:'list'})}};
    const message=wantsTool?{role:'assistant',content:null,tool_calls:[call]}:{role:'assistant',content:'Consulta sintética completada; los registros autorizados están en la tarjeta.'};
    const usage={prompt_tokens:100,completion_tokens:20,total_tokens:120,cost:0.000001};
    if(mode==='cancel_after_tool'&&hasResult){const timer=setTimeout(()=>{timers.delete(timer);if(!res.destroyed)fail(503,'Synthetic delayed failure');},10000);timers.add(timer);req.on('close',()=>{clearTimeout(timer);timers.delete(timer);});return;}
    if(body.stream){
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
      const event=data=>res.write(`data: ${JSON.stringify(data)}\n\n`);
      event({id:'mi01e-completion',choices:[{index:0,delta:wantsTool?{role:'assistant',tool_calls:[{index:0,...call}]}:{role:'assistant',content:message.content},finish_reason:null}]});
      event({id:'mi01e-completion',choices:[{index:0,delta:{},finish_reason:wantsTool?'tool_calls':'stop'}],usage});res.end('data: [DONE]\n\n');
    }else{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({id:'mi01e-completion',model:body.model,choices:[{index:0,message,finish_reason:wantsTool?'tool_calls':'stop'}],usage}));}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  return {url:`http://127.0.0.1:${server.address().port}`,calls,expectKey(key){expectedKey=key;},setMode(next){mode=next;epoch++;calls.length=0;},async close(){for(const t of timers)clearTimeout(t);server.closeAllConnections();await new Promise(r=>server.close(r));}};
}
