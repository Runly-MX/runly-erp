// Owned loopback-only test transport. No commercial decisions, global trust changes or forwarded internet traffic.
import { createServer as httpsServer, request } from 'node:https'
import { createServer as httpServer } from 'node:http'
import { X509Certificate, createHash } from 'node:crypto'
import { issueServerCert } from '../src/edge/edge-pki.js'

const listen=(server)=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
const close=(server)=>new Promise((resolve,reject)=>{if(!server.listening)return resolve();server.closeAllConnections?.();server.close((err)=>err?reject(err):resolve())})
export async function edgeFaultProxy({targetUrl,caCertPem,caKeyPem,edgeId}){
  let target
  const setTarget=(url)=>{const u=new URL(url);if(u.protocol!=='https:'||!['127.0.0.1','localhost'].includes(u.hostname))throw new Error('LAB_PROXY_TARGET');target=u}
  setTarget(targetUrl)
  const tls=issueServerCert({caCertPem,caKeyPem,edgeId,names:['localhost','127.0.0.1']})
  // refuseRefund: the refund push never reaches the Edge (as if it went down between the sale read and the push).
  const fault={dropNextRefund:0,refuseRefund:0,refuseSale:0,dropSaleReply:0,saleDropped:[],saleRefused:[],deviceId:null,dropped:[],refused:[],denied:[]}
  const deny=httpServer((req,res)=>{let host='unknown';try{host=new URL(req.url).hostname}catch{/* origin form */}fault.denied.push({method:req.method,host});res.writeHead(403);res.end()})
  deny.on('connect',(req,socket)=>{fault.denied.push({method:'CONNECT',host:String(req.url).split(':')[0].slice(0,200)});socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')})
  const gateway=httpsServer({key:tls.keyPem,cert:tls.chainPem,minVersion:'TLSv1.2'},async(req,res)=>{
    if(!req.url.startsWith('/')||req.url.startsWith('//')){res.writeHead(400);return res.end()}
    const chunks=[];let size=0
    try{
      for await(const chunk of req){size+=chunk.length;if(size>32*1024*1024)throw new Error('LAB_PROXY_BODY_LIMIT');chunks.push(chunk)}
      const body=Buffer.concat(chunks)
      // CP3-D: a sale batch that never reaches the Edge (cut BEFORE the commit).
      if(fault.refuseSale>0){let sales=[];try{sales=JSON.parse(body).ops?.filter((o)=>o.opType==='commerce.sale.commit').map((o)=>o.opId)??[]}catch{/* not a commerce batch */}if(sales.length){fault.refuseSale--;fault.saleRefused.push(sales);res.destroy();return}}
      if(fault.refuseRefund>0&&req.headers['x-runly-device']===fault.deviceId){
        let ids=[];try{ids=JSON.parse(body).ops?.filter((o)=>o.opType==='commerce.refund.commit').map((o)=>o.opId)??[]}catch{/* not a commerce batch */}
        if(ids.length){fault.refuseRefund--;fault.refused.push({deviceId:fault.deviceId,operationIds:ids});res.destroy();return}
      }
      const upstream=request(new URL(req.url,target),{ca:caCertPem,rejectUnauthorized:true,method:req.method,headers:{...req.headers,host:target.host}},(reply)=>{
        const parts=[];let bytes=0
        reply.on('data',(b)=>{bytes+=b.length;if(bytes>32*1024*1024){reply.destroy();res.destroy();return}parts.push(b)})
        reply.on('end',()=>{
          const out=Buffer.concat(parts);let refunded=[];let applied=[]
          try{refunded=JSON.parse(body).ops?.filter((o)=>o.opType==='commerce.refund.commit').map((o)=>o.opId)??[];applied=JSON.parse(out).acks?.filter((a)=>a.state==='APPLIED').map((a)=>a.opId)??[]}catch{/* non-commercial request */}
          if(fault.dropNextRefund>0&&req.headers['x-runly-device']===fault.deviceId&&refunded.some((id)=>applied.includes(id))){fault.dropNextRefund--;fault.dropped.push({deviceId:fault.deviceId,operationIds:refunded});res.destroy();return}
          // CP3-D: the Edge COMMITTED the sale and the reply is lost on the way back (commit confirmed, answer unknown).
          if(fault.dropSaleReply>0){let sold=[],ok=[];try{sold=JSON.parse(body).ops?.filter((o)=>o.opType==='commerce.sale.commit').map((o)=>o.opId)??[];ok=JSON.parse(out).acks?.filter((a)=>a.state==='APPLIED').map((a)=>a.opId)??[]}catch{/* not a commerce batch */}if(sold.some((id)=>ok.includes(id))){fault.dropSaleReply--;fault.saleDropped.push(sold);res.destroy();return}}
          res.writeHead(reply.statusCode,reply.headers);res.end(out)
        })
        reply.on('error',()=>res.destroy())
      })
      upstream.on('error',()=>res.destroy());upstream.end(body)
    }catch{res.destroy()}
  })
  try{await listen(deny);await listen(gateway)}catch(err){await Promise.all([close(deny),close(gateway)]);throw err}
  const denyUrl=`http://127.0.0.1:${deny.address().port}`
  const spki=createHash('sha256').update(new X509Certificate(tls.certPem).publicKey.export({type:'spki',format:'der'})).digest('base64')
  return{url:`https://127.0.0.1:${gateway.address().port}`,spki,setTarget,fault,
    env:{HTTP_PROXY:denyUrl,HTTPS_PROXY:denyUrl,ALL_PROXY:denyUrl,http_proxy:denyUrl,https_proxy:denyUrl,all_proxy:denyUrl,NO_PROXY:'127.0.0.1,localhost,::1',no_proxy:'127.0.0.1,localhost,::1'},
    browserArgs:[`--proxy-server=${denyUrl}`,'--proxy-bypass-list=127.0.0.1;localhost'],
    stop:async()=>{const results=await Promise.allSettled([close(deny),close(gateway)]);for(const r of results)if(r.status==='rejected')throw r.reason}}
}
