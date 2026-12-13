import {randomBytes} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import pg from 'pg';
import {createLabDocker} from '../lib/mcp-lab-docker.mjs';
import {isolatedEnv} from '../fixtures/studio/isolated-env.mjs';
import {signHs256Jwt} from '../../apps/api/src/services/jwt-verification.js';

export async function command(args,env,{timeout=180000}={}) {
  const child=spawn(process.execPath,args,{env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let output='';
  for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{output+=b;if(output.length>2*1024*1024)child.kill();});
  const timer=setTimeout(()=>child.kill(),timeout);
  const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve);});
  clearTimeout(timer);
  if(code!==0)throw new Error(`Local command failed: ${args[0]}\n${output.slice(-2500)}`);
  return output;
}

export async function withStack(run) {
  const owner='codex-mirai3-mi01e',prefix=`runly-mi01e-${process.pid}`;
  const resourceFile=`docs/mirai-3/evidence/mi01e-${process.argv.includes('--browsers-only')?'browser-resources':'resources'}.json`;
  const engine=createLabDocker({owner,socket:true}),resources=[],bridges=[];
  const password=randomBytes(24).toString('hex'),secret=randomBytes(32).toString('hex');
  const labels={'runly.project':'mirai-certification','runly.session':owner,'runly.commit':execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),'runly.purpose':'synthetic-full-integration','runly.expires':new Date(Date.now()+4*3600000).toISOString()};
  await writeFile(resourceFile,JSON.stringify({sourceBlock:labels['runly.commit'],cleanupVerified:false,status:'active lab; final record is written by finally'},null,2)+'\n');
  let pool,proxy;
  const base={NetworkMode:prefix,Memory:1073741824,NanoCpus:1000000000,PidsLimit:256,LogConfig:{Type:'json-file',Config:{'max-size':'10m','max-file':'3'}}};
  async function create(name,config) {
    const r=await engine.request('POST',`/containers/create?name=${name}`,{Labels:labels,...config});
    if(r.status!==201)throw Error(`Container create ${r.status}`);
    const id=r.json().Id;resources.push({id,type:'containers',image:config.Image,role:name.split('-').at(-1)});
    const started=await engine.request('POST',`/containers/${id}/start`);
    if(started.status!==204)throw Error(`Container start ${started.status}`);
    return id;
  }
  async function endpoint(id,port) {
    const info=(await engine.request('GET',`/containers/${id}/json`)).json();
    const b=await engine.bridge(info.NetworkSettings.Networks[prefix].IPAddress,port);bridges.push(b);return b.port;
  }
  try {
    const n=await engine.request('POST','/networks/create',{Name:prefix,Labels:labels});
    if(n.status!==201)throw Error('Owned network creation failed');resources.push({id:n.json().Id,type:'networks'});
    const db=await create(`${prefix}-db`,{Image:'postgres:18-alpine',Env:[`POSTGRES_PASSWORD=${password}`,'POSTGRES_DB=runly_mi01e_test'],HostConfig:{...base,Tmpfs:{'/var/lib/postgresql':'rw,size=1610612736'}}});
    const dbPort=await endpoint(db,5432),databaseUrl=`postgresql://postgres:${password}@127.0.0.1:${dbPort}/runly_mi01e_test`;
    pool=new pg.Pool({connectionString:databaseUrl,max:8,connectionTimeoutMillis:3000});
    for(let i=0;;i++){try{await pool.query('SELECT 1');break;}catch(e){if(i===30)throw e;await delay(300);}}
    // Managed-service primitives required by the ERP migrations. Auth tables and
    // password/session behavior are created and served by REAL GoTrue below.
    // Realtime/Storage are not certified by these bootstrap definitions.
    await pool.query(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA auth;CREATE SCHEMA realtime;CREATE PUBLICATION supabase_realtime;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.role',true),'')$$;
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
      CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$SELECT current_setting('realtime.topic',true)$$;
      CREATE TABLE realtime.messages(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,topic text,extension text,payload jsonb,event text,private boolean DEFAULT true,inserted_at timestamptz DEFAULT now());
      ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
      CREATE ROLE runly_studio_socket NOLOGIN NOINHERIT;
      GRANT USAGE ON SCHEMA realtime TO runly_studio_socket;`);
    const auth=await create(`${prefix}-auth`,{Image:'supabase/gotrue:v2.196.0',Env:[
      'GOTRUE_API_HOST=0.0.0.0','GOTRUE_API_PORT=9999','API_EXTERNAL_URL=http://127.0.0.1',
      'GOTRUE_DB_DRIVER=postgres',`GOTRUE_DB_DATABASE_URL=postgres://postgres:${password}@${prefix}-db:5432/runly_mi01e_test?search_path=auth`,
      'GOTRUE_SITE_URL=http://127.0.0.1','GOTRUE_DISABLE_SIGNUP=true','GOTRUE_JWT_ADMIN_ROLES=service_role','GOTRUE_JWT_AUD=authenticated','GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated',
      `GOTRUE_JWT_SECRET=${secret}`,'GOTRUE_JWT_EXP=60','GOTRUE_EXTERNAL_EMAIL_ENABLED=true','GOTRUE_MAILER_AUTOCONFIRM=true','GOTRUE_SMTP_HOST=','GOTRUE_EXTERNAL_PHONE_ENABLED=false'
    ],HostConfig:{...base,Memory:268435456}});
    const authPort=await endpoint(auth,9999);
    for(let i=0;;i++){try{if((await fetch(`http://127.0.0.1:${authPort}/health`,{signal:AbortSignal.timeout(2000)})).ok)break;}catch{}if(i===30)throw Error('GoTrue health timeout');await delay(300);}
    const token=role=>signHs256Jwt({role,iss:'supabase',iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+14400},secret);
    const volume=await engine.request('POST','/volumes/create',{Name:`${prefix}-storage`,Labels:labels});
    if(volume.status!==201)throw Error('Owned Storage volume creation failed');resources.push({id:volume.json().Name,type:'volumes'});
    const storage=await create(`${prefix}-storage`,{Image:'supabase/storage-api:v1.74.0',Env:[`DATABASE_URL=postgres://postgres:${password}@${prefix}-db:5432/runly_mi01e_test`,
      `AUTH_JWT_SECRET=${secret}`,`ANON_KEY=${token('anon')}`,`SERVICE_KEY=${token('service_role')}`,'DB_INSTALL_ROLES=true','STORAGE_BACKEND=file','FILE_STORAGE_BACKEND_PATH=/var/lib/storage','GLOBAL_S3_BUCKET=synthetic','TENANT_ID=mi01e-test','REGION=test','ENABLE_IMAGE_TRANSFORMATION=false','FILE_SIZE_LIMIT=104857600','DATABASE_MAX_CONNECTIONS=8'],
    HostConfig:{...base,Memory:536870912,Mounts:[{Type:'volume',Source:`${prefix}-storage`,Target:'/var/lib/storage'}]}});
    const storagePort=await endpoint(storage,5000);
    for(let i=0;;i++){try{if((await fetch(`http://127.0.0.1:${storagePort}/status`,{signal:AbortSignal.timeout(2000)})).ok)break;}catch{}if(i===40)throw Error('Storage health timeout');await delay(300);}
    await pool.query(await readFile('infra/installer/supabase/volumes/db/notes-private-storage-owner.sql','utf8'));
    proxy=createServer(async(req,res)=>{
      try{
        res.setHeader('Access-Control-Allow-Origin',req.headers.origin??'*');
        res.setHeader('Access-Control-Allow-Headers','authorization,apikey,content-type,x-client-info,x-supabase-api-version');
        res.setHeader('Access-Control-Allow-Methods','GET,POST,PUT,DELETE,OPTIONS');
        if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}
        const isAuth=req.url.startsWith('/auth/v1/'),isStorage=req.url.startsWith('/storage/v1/');
        if(!isAuth&&!isStorage){res.writeHead(503);res.end('Managed service not in this lab');return;}
        const upstream=isAuth?authPort:storagePort;
        const chunks=[];for await(const c of req)chunks.push(c);
        const r=await fetch(`http://127.0.0.1:${upstream}${req.url.slice(isAuth?8:11)}`,{method:req.method,headers:{...req.headers,host:`127.0.0.1:${upstream}`},...(!['GET','HEAD'].includes(req.method)?{body:Buffer.concat(chunks)}:{})});
        res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));
      }catch{res.writeHead(502);res.end('Local auth transport failed');}
    });
    await new Promise(r=>proxy.listen(0,'127.0.0.1',r));
    const supabaseUrl=`http://127.0.0.1:${proxy.address().port}`;
    const env=isolatedEnv({NODE_ENV:'production',DATABASE_URL:databaseUrl,DIRECT_URL:databaseUrl,SUPABASE_URL:supabaseUrl,RUNLY_SUPABASE_PUBLIC_URL:supabaseUrl,SUPABASE_JWT_SECRET:secret,SUPABASE_ANON_KEY:token('anon'),SUPABASE_SERVICE_ROLE_KEY:token('service_role'),RUNLY_SKIP_DB_INIT:'1'});
    await run({pool,engine,env,databaseUrl,supabaseUrl,resources,prefix,secret});
  }finally{
    const errors=[];
    const record={kind:'final sequential disposable lab; shared cached layers excluded from exclusive-byte claims',sourceBlock:labels['runly.commit'],containers:resources.filter(r=>r.type==='containers').map(r=>({image:r.image,role:r.role})),newImages:0,networks:resources.filter(r=>r.type==='networks').length,volumes:resources.filter(r=>r.type==='volumes').length,cleanupVerified:false};
    if(pool)try{record.databaseBytes=Number((await pool.query('SELECT pg_database_size(current_database()) n')).rows[0].n);record.resultStateRelationBytes=Number((await pool.query("SELECT pg_total_relation_size('mcp_state') n")).rows[0].n);}catch{record.databaseSizeUnavailable=true;}
    if(proxy)try{proxy.closeAllConnections();await new Promise(r=>proxy.close(r));}catch(e){errors.push(e);}
    if(pool)try{await pool.end();}catch(e){errors.push(e);}
    for(const b of bridges)try{await b.close();}catch(e){errors.push(e);}
    for(const r of resources.reverse())try{await engine.remove(r.id,r.type);}catch(e){errors.push(e);}
    record.cleanupVerified=errors.length===0;await writeFile(resourceFile,JSON.stringify(record,null,2)+'\n');
    if(errors.length)throw new AggregateError(errors,'Owned laboratory cleanup failed');
    console.log('MI01E owned containers/network/bridges removed and verified');
  }
}
