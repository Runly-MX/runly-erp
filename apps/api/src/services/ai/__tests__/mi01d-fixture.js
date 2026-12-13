import {createAiRuntime} from '../ai-runtime.js';
import {aiSettingsSchema,SETTINGS_KEY} from '../ai-settings.js';
import {createAiAdminRouter} from '../../../routes/ai-admin-routes.js';
import {createAiCompanyRouter} from '../../../routes/ai-company-routes.js';
import {Hono} from 'hono';
export const COMPANY_A='01900000-0000-7000-8000-00000000000a',COMPANY_B='01900000-0000-7000-8000-00000000000b';
export async function adminFixture(options={}) {
  let settings=aiSettingsSchema.parse({gateway:{enabled:true,variant:'openrouter',vision:true},budget:{monthlyUsd:'10'},...options.settings});
  const companies=new Map(),runs=options.runs??[],audits=[],effects={network:0,writes:0,reserves:0};
  let sequence=Promise.resolve();
  const prisma={
    $queryRawUnsafe:async(sql,...args)=>{
      if(sql.includes('pg_advisory'))return [];
      if(sql.includes('instance_config'))return [{key:SETTINGS_KEY,value:JSON.stringify(settings)}];
      if(sql.includes('ai_company_config'))return sql.includes('WHERE company_id')?[companies.get(args[0])].filter(Boolean):[...companies.values()];
      return [];
    },
    $executeRawUnsafe:async(sql,...a)=>{effects.writes++;if(sql.includes('INSERT INTO instance_config'))settings=JSON.parse(a[1]);if(sql.includes('INSERT INTO ai_company_config'))companies.set(a[0],{company_id:a[0],mode:a[1],settings:a[2]?JSON.parse(a[2]):null,quota_usd:a[3],updated_at:new Date()});return 1;},
    auditLog:{create:async args=>{audits.push(args);return {};}},
    chatMiraiRun:{findMany:async({where,skip=0,take=20})=>runs.filter(r=>(!where.companyId||r.companyId===where.companyId)&&(!where.id||r.id===where.id)).slice(skip,skip+take),count:async({where})=>runs.filter(r=>(!where.companyId||r.companyId===where.companyId)&&(!where.id||r.id===where.id)).length},
  };
  prisma.$transaction=fn=>{const next=sequence.then(()=>fn(prisma));sequence=next.catch(()=>{});return next;};
  const runtime=createAiRuntime({prisma,env:{GROQ_API_KEY:'synthetic',OPENROUTER_API_KEY:'synthetic',...options.env},fetchImpl:async()=>{effects.network++;throw new Error('No network allowed');}});
  await runtime.reload();
  const auth=async(c,next)=>{const role=c.req.header('x-test-role');if(!role)return c.json({error:'No autorizado'},401);c.set('role',role);c.set('companyId',c.req.header('x-test-company')||COMPANY_A);c.set('userId',COMPANY_A);await next();};
  const permission=p=>async(c,next)=>{if(c.get('role')==='user'||(p.startsWith('core.instance')&&c.get('role')!=='instance'))return c.json({error:'Sin permiso'},403);await next();};
  const instance=async(c,next)=>c.get('role')==='instance'?next():c.json({error:'Sin permiso'},403);
  const app=new Hono();app.route('/',createAiAdminRouter({prisma,runtime,authMiddleware:auth,requirePermission:permission,requireInstanceAdmin:instance}));app.route('/',createAiCompanyRouter({prisma,runtime,authMiddleware:auth,requirePermission:permission}));
  const request=(path,{role='instance',company=COMPANY_A,method='GET',body}={})=>app.request(`http://fixture.test${path}`,{method,headers:{'x-test-role':role,'x-test-company':company,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  return {runtime,prisma,app,request,effects,companies,runs,audits};
}
