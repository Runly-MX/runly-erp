import { effectiveDiagnostics, simulateRouting, refreshAdministrativeRuntime } from '../services/ai/ai-admin-diagnostics.js';
import { createAiActivity } from '../services/ai/ai-admin-activity.js';
import { administrativeSettingsSchema } from '../services/ai/ai-settings.js';
import { clampCustom } from '../services/ai/ai-effective.js';

export function registerAiDiagnostics(app,{prisma,runtime,guard,company=false}) {
  const base=company?'/ai/company':'/ai/admin',activity=createAiActivity({prisma});
  const scope=c=>({runtime,prisma,company,companyId:company?c.get('companyId'):null});
  const handle=fn=>async c=>{
    c.header('Cache-Control','private, no-store');
    try{return c.json({data:await fn(c)});}catch(e){return c.json({error:e?.name==='ZodError'?'Parámetros no válidos.':e?.status===409?e.message:'No se pudo obtener el diagnóstico.',},e?.status ?? (e?.name==='ZodError'?400:500));}
  };
  app.get(`${base}/effective`,...guard,handle(async c=>{await refreshAdministrativeRuntime(runtime);return effectiveDiagnostics(scope(c));}));
  app.post(`${base}/simulate`,...guard,handle(async c=>{await refreshAdministrativeRuntime(runtime);return simulateRouting({...scope(c),input:await c.req.json()});}));
  app.post(`${base}/preview`,...guard,handle(async c=>{
    await refreshAdministrativeRuntime(runtime);const body=await c.req.json();
    const proposed=administrativeSettingsSchema.parse(body.settings);
    const effective=await effectiveDiagnostics(scope(c));
    if(body.revision!==effective.revision)throw Object.assign(new Error('La configuración cambió. Recarga antes de previsualizar.'),{status:409});
    const before=company?runtime.companyRow(c.get('companyId'))?.settings ?? {}:runtime.settings();
    const after=company?clampCustom(runtime.settings(),proposed):proposed;
    // Values are validated settings only, never credential/env values.
    const changes=Object.keys(proposed).filter(k=>JSON.stringify(before[k])!==JSON.stringify(proposed[k])).map(k=>({property:k,previous:before[k]??null,proposed:proposed[k],effective:after[k],restricted:JSON.stringify(proposed[k])!==JSON.stringify(after[k])}));
    return {revision:effective.revision,changes,restartRequired:false,tasks:effective.tasks.map(t=>({key:t.key,pin:t.pin})),warning:'Los pins de infraestructura conservan prioridad. Previsualizar no guarda cambios.'};
  }));
  app.get(`${base}/activity`,...guard,handle(c=>activity({companyId:company?c.get('companyId'):null,input:c.req.query()})));
  app.get(`${base}/activity/:id`,...guard,handle(async c=>{
    if(!/^[0-9a-f-]{36}$/i.test(c.req.param('id')))throw Object.assign(new Error(),{status:404});
    const result=await activity({companyId:company?c.get('companyId'):null,id:c.req.param('id')});
    if(!result.items.length)throw Object.assign(new Error(),{status:404});return result.items[0];
  }));
}
