// Isolated PostgreSQL + actual Prisma/Hono/JWT middleware; synthetic identities and provider keys only.
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout} from 'node:timers/promises';
import {createRequire} from 'node:module';
import {PrismaClient} from '@prisma/client';
import {PrismaPg} from '@prisma/adapter-pg';
import {Hono} from 'hono';
import {createLabDocker} from '../lib/mcp-lab-docker.mjs';
import {createAiRuntime} from '../../apps/api/src/services/ai/ai-runtime.js';
import {aiSettingsSchema} from '../../apps/api/src/services/ai/ai-settings.js';
import {createAiAdminRouter} from '../../apps/api/src/routes/ai-admin-routes.js';
import {createAiCompanyRouter} from '../../apps/api/src/routes/ai-company-routes.js';
import {createAuthMiddleware} from '../../apps/api/src/services/auth-middleware.js';
import {signHs256Jwt} from '../../apps/api/src/services/jwt-verification.js';
import {createRequireInstanceAdmin} from '../../apps/api/src/lib/platform-owner.js';
const require=createRequire(new URL('../../apps/api/package.json',import.meta.url)),pg=require('pg');
export const A='01900000-0000-7000-8000-00000000000a',B='01900000-0000-7000-8000-00000000000b';
export async function lab() {
  const owner='codex-mirai3-mi01d',engine=createLabDocker({owner}),password=randomBytes(24).toString('hex'),secret=randomBytes(32).toString('hex');
  let id,bridge,pool,prisma;const metrics={externalCalls:0,sqlQueries:0};
  async function close(){try{if(prisma)await prisma.$disconnect();if(pool)await pool.end();}finally{try{if(bridge)await bridge.close();}finally{if(id)await engine.remove(id);}}}
  try {
    const result=await engine.request('POST',`/containers/create?name=runly-mi01d-${process.pid}`,{Image:'postgres:18-alpine',Labels:{'runly.project':'mirai-administration','runly.session':owner,'runly.commit':process.env.RUNLY_LAB_COMMIT ?? 'local-source-under-test','runly.purpose':'synthetic-admin-integration','runly.expires':new Date(Date.now()+3600000).toISOString()},Env:[`POSTGRES_PASSWORD=${password}`,'POSTGRES_DB=runly_mi01d_test'],HostConfig:{Memory:536870912,NanoCpus:1000000000,PidsLimit:128,Tmpfs:{'/var/lib/postgresql':'rw,size=536870912,mode=1777'},LogConfig:{Type:'json-file',Config:{'max-size':'10m','max-file':'3'}}}});
    if(result.status!==201)throw new Error('Owned PostgreSQL create failed');id=result.json().Id;
    if((await engine.request('POST',`/containers/${id}/start`)).status!==204)throw new Error('Owned PostgreSQL start failed');
    const info=(await engine.request('GET',`/containers/${id}/json`)).json();bridge=await engine.bridge(info.NetworkSettings.Networks.bridge.IPAddress,5432);
    const connectionString=`postgresql://postgres:${password}@127.0.0.1:${bridge.port}/runly_mi01d_test`;
    pool=new pg.Pool({connectionString,max:4});for(let i=0;;i++)try{await pool.query('SELECT 1');break;}catch(e){if(i>=30)throw e;await setTimeout(300);}
    await pool.query(`CREATE TABLE company(id uuid PRIMARY KEY,name text,enabled boolean DEFAULT true);
      INSERT INTO company VALUES ('${A}','Empresa sintética A',true),('${B}','Empresa sintética B',true);
      CREATE TABLE instance_config(key text PRIMARY KEY,value text,updated_at timestamptz DEFAULT now());
      CREATE TABLE audit_log(id uuid PRIMARY KEY DEFAULT uuidv7(),company_id uuid,actor_id uuid,module_key text,entity_type text,entity_id uuid,action text,"before" jsonb,"after" jsonb,metadata jsonb,created_at timestamp DEFAULT now());
      CREATE TABLE chat_mirai_run(id uuid PRIMARY KEY DEFAULT uuidv7(),company_id uuid,conversation_id uuid,actor_profile_id uuid,trigger_message_id uuid,model text,tool_calls jsonb,iterations smallint,latency_ms integer,error text,route text,router_ms integer,surface text DEFAULT 'home',feature text,provider text,input_tokens integer,output_tokens integer,reasoning_tokens integer,cached_tokens integer,total_tokens integer,usage_source text,estimated_input_tokens integer,call_count smallint,retries smallint,classifier text,cancelled boolean DEFAULT false,ai_calls jsonb,context jsonb,created_at timestamptz DEFAULT now());
      CREATE INDEX ON chat_mirai_run(company_id,created_at);
      CREATE TABLE fixture_identity(id uuid PRIMARY KEY,role text,company_id uuid,enabled boolean DEFAULT true);
      INSERT INTO fixture_identity VALUES('${A}','instance','${A}',true),('${B}','company','${B}',true);`);
    for(const file of ['20270204000000_ai_gateway_budget','20270205000000_ai_multicompany'])await pool.query(await readFile(`prisma/migrations/${file}/migration.sql`,'utf8'));
    prisma=new PrismaClient({adapter:new PrismaPg({connectionString}),log:[{emit:'event',level:'query'}]});prisma.$on('query',()=>metrics.sqlQueries++);
    const runtime=createAiRuntime({prisma,env:{GROQ_API_KEY:'synthetic-no-network',OPENROUTER_API_KEY:'synthetic-no-network',AI_CREDENTIAL_KEYS:`fixture:${randomBytes(32).toString('base64')}`,CHAT_MIRAI_MODEL:'openai/gpt-oss-120b'},fetchImpl:async()=>{metrics.externalCalls++;throw new Error('Provider networking prohibited in lab');}});
    await runtime.saveSettings(aiSettingsSchema.parse({gateway:{enabled:true,variant:'openrouter',vision:true},budget:{monthlyUsd:'10'},advanced:{routing:{adaptive:true,contextMode:'adaptive'}}}));
    await runtime.saveCompanyConfig(B,{mode:'inherit',quotaUsd:'5'});
    const period=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Mexico_City',year:'numeric',month:'2-digit'}).format(new Date()).slice(0,7);
    await pool.query(`INSERT INTO ai_spend(period,company_id,feature,task,provider,gateway,model,status,reserved_micro,estimated_micro,reported_micro,calls,reported_calls,input_tokens,output_tokens) VALUES($1,$2,'home','mirai_chat','gateway','openrouter','openai/gpt-5-nano','settled',1000,125,100,1,1,30,10),($1,$2,'home','mirai_chat','gateway','openrouter','openai/gpt-5-nano','reserved',250000,0,NULL,0,0,NULL,NULL),($1,$2,'home','mirai_chat','gateway','openrouter','openai/gpt-5-nano','uncertain',500000,0,NULL,0,0,NULL,NULL)`,[period,A]);
    await pool.query(`INSERT INTO chat_mirai_run(company_id,actor_profile_id,feature,provider,model,iterations,latency_ms,input_tokens,output_tokens,estimated_input_tokens,context,ai_calls)
      SELECT CASE WHEN n%2=0 THEN '${A}'::uuid ELSE '${B}'::uuid END,'${A}','home','groq','openai/gpt-oss-120b',2,42,100,20,125,
      CASE WHEN n%3=0 THEN NULL ELSE '{"selection":{"profile":"economy","mode":"recovery","attempts":2},"stop":{"stopReason":"context_window","partialResultsAvailable":true,"applicableLimit":4000,"operationInputUsed":6000},"outcome":{"queryState":"completed","resultState":"available"}}'::jsonb END,
      '[{"task":"mirai_chat","provider":"groq","model":"openai/gpt-oss-120b","usage":{"input":100,"output":20}}]'::jsonb FROM generate_series(1,10000) n`);
    const auth=createAuthMiddleware({cacheGet:()=>null,cacheSet:()=>{},getJwtSecret:()=>secret,userContextTtlSeconds:0,supabaseAdmin:{auth:{getUser:async()=>({error:{status:401},data:{user:null}})}},warn:()=>{},authorizeIdentity:async(c,userId)=>{
      const identity=(await pool.query('SELECT * FROM fixture_identity WHERE id=$1 AND enabled',[userId])).rows[0];if(!identity)return c.json({error:'Identidad revocada'},403);
      const requested=c.req.header('x-company-id') ?? identity.company_id;
      if(identity.role!=='instance'&&requested!==identity.company_id)return c.json({error:'Empresa no autorizada'},403);
      c.set('userId',identity.id);c.set('companyId',requested);c.set('fixtureRole',identity.role);c.set('tenantContext',{isPlatformOwner:identity.role==='instance',companyId:requested,isCompanyAdmin:true});return null;
    }});
    const permission=key=>async(c,next)=>c.get('fixtureRole')==='user'||key.startsWith('core.instance')&&c.get('fixtureRole')!=='instance'?c.json({error:'Sin permiso administrativo'},403):next();
    const app=new Hono();
    // Local fixture sign-in, not a Supabase GoTrue password flow. Actual production JWT verifier is used afterwards.
    app.post('/fixture/login',async c=>{const body=await c.req.json();if(body.password!=='synthetic-lab-only'||!['instance','company'].includes(body.role))return c.json({error:'Acceso no válido'},401);return c.json({access_token:signHs256Jwt({sub:body.role==='instance'?A:B,role:'authenticated'},secret,3600),user:{id:body.role==='instance'?A:B}});});
    app.get('/platform/owner',auth,c=>c.json({data:{isOwner:c.get('fixtureRole')==='instance',multiCompany:true,owner:{displayName:'Propietario sintético'}}}));
    app.route('/',createAiAdminRouter({prisma,runtime,authMiddleware:auth,requirePermission:permission,requireInstanceAdmin:createRequireInstanceAdmin({prisma})}));
    app.route('/',createAiCompanyRouter({prisma,runtime,authMiddleware:auth,requirePermission:permission}));
    return {app,prisma,pool,runtime,metrics,close,A,B};
  }catch(e){await close();throw e;}
}
