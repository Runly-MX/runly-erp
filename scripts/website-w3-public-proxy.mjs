// Disposable local equivalent of the existing nginx public-location rewrite.
import http from 'node:http'
import {readFileSync,existsSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
const directory=process.env.RUNLY_WEBSITE_PRIVATE_DIR??'.git/agent-sessions/website-w3-private',file=join(directory,'public.json')
const lab=JSON.parse(readFileSync(join(directory,'lab.json'),'utf8')),target=new URL(lab.urls.api)
const server=http.createServer((req,res)=>{
  const path=req.url.startsWith('/public/')?req.url:`/public/site${req.url}`
  const upstream=http.request({hostname:target.hostname,port:target.port,path,method:req.method,headers:req.headers},response=>{res.writeHead(response.statusCode,response.headers);response.pipe(res)})
  upstream.on('error',()=>{res.writeHead(502);res.end()});req.pipe(upstream)
})
await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes)})
writeFileSync(file,JSON.stringify({port:server.address().port}))
await new Promise((yes,no)=>{
  let closed=false
  const stop=()=>{if(closed)return;closed=true;clearInterval(timer);server.close(error=>error?no(error):yes())}
  const timer=setInterval(()=>{if(existsSync(`${file}.stop`))stop()},1000)
  process.once('SIGINT',stop);process.once('SIGTERM',stop)
})
