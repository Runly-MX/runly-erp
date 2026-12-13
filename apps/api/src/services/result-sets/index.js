import { createResultSetStore, digest, MAX_ITEMS, ResultSetError, unavailable } from './store.js';

export { ResultSetError } from './store.js';
const TYPES = new Set(['query_reference','dynamic','explicit','stable','aggregate','partial','evidence']);
const publicHeader = h => Object.fromEntries(['schemaVersion','resultSetId','parentResultSetId','sourceModule','entityType','sourceType',
  'selectionType','totalCount','availableCount','returnedCount','completeness','coverage','createdAt','expiresAt','status','supportedActions','consistencyMode','version'].map(k=>[k,h[k]??null]));
export const compactResultSet = h => ({ resultSetId:h.resultSetId,module:h.sourceModule,entity:h.entityType,count:h.totalCount,
  availableCount:h.availableCount,coverage:h.coverage,completeness:h.completeness,availableActions:h.supportedActions });
export const partialResultText = sets => {
  if(!sets?.length)return null;
  if(sets.length>1)return `Se conservaron ${sets.length} resultados con sus conteos en las tarjetas. ${sets.some(h=>h.completeness!=='complete')?'La cobertura es parcial o desconocida. ':''}No pude completar el análisis adicional.`;
  const n=sets.reduce((sum,h)=>sum+(Number.isSafeInteger(h.totalCount)?h.totalCount:0),0);
  return sets.some(h=>h.completeness!=='complete')
    ? `Hay ${n} registros informados con cobertura parcial o desconocida. Los resultados disponibles se conservaron; el análisis no terminó.`
    : `Encontré ${n} registros. La consulta terminó correctamente, pero no pude completar el análisis adicional. Los resultados siguen disponibles.`;
};

export function createResultSets({ prisma, getQueryService, store = createResultSetStore(prisma), authorizeConversation = null }) {
  async function conversation(ctx) {
    if(!ctx.companyId || !ctx.actorProfileId || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(ctx.conversationId??''))unavailable();
    if(authorizeConversation){if(!await authorizeConversation(ctx))unavailable();return;}
    const [row]=await prisma.$queryRaw`SELECT 1 AS ok FROM chat_conversations c WHERE c.id=${ctx.conversationId}::uuid
      AND c.company_id=${ctx.companyId}::uuid AND c.deleted_at IS NULL
      AND (c.created_by_user_id=${ctx.actorProfileId}::uuid OR public.runly_chat_user_access(c.id,${ctx.actorProfileId}::uuid))`;
    if(!row)unavailable();
  }
  async function authorized(ctx,id,{allowUnbound=false,allowStale=false,allowExpired=false}={}) {
    if(ctx.conversationId)await conversation(ctx);else if(!allowUnbound)unavailable();
    const h=await store.get(ctx,id,{unbound:allowUnbound,allowExpired});
    const service=await getQueryService();
    const access=await service.access(ctx);
    if(!access.sourceAvailable(`${h.sourceModule}/${h.entityType}`)||await access.key(h.sourceModule)!==h.authorizationScope)unavailable();
    // Validate current membership/module/fields/scopes again, not the historical fingerprint alone.
    const adapter=await service.resultSetSource(h.normalizedQuery,ctx);
    const items=await store.items(id);
    const current=await adapter.identities(items.map(r=>r.id));
    // Counts/aggregations may reveal a deleted, changed or now-hidden row: invalidate the entire view.
    if(!allowStale&&(current.length!==items.length || digest(current)!==h.selectionHash)) throw new ResultSetError('El resultado cambió o perdió vigencia. Actualiza la consulta.',409,'result_stale');
    return {h,service,adapter,items};
  }
  async function create(plan,ctx,{response=null,parentResultSetId=null,selectionType=null,originOperationId=null,ids=null,coverage=null}={}) {
    if(ctx.conversationId)await conversation(ctx);
    const service=await getQueryService();
    const adapter=await service.resultSetSource(plan,ctx);
    const selected=await adapter.identities(ids,MAX_ITEMS+1);
    const tooLarge=selected.length>MAX_ITEMS,items=selected.slice(0,MAX_ITEMS);
    const out=ids?await adapter.page(items.slice(0,20).map(r=>r.id)):response??await service.run(adapter.plan,ctx);
    if(out.status!=='ok')throw new ResultSetError('Aclara la consulta antes de conservar resultados.',400);
    const access=await service.access(ctx),authorizationScope=await access.key(plan.module);
    if(!authorizationScope)unavailable();
    const type=selectionType??(tooLarge?'partial':out.result.kind==='list'?'explicit':'aggregate');
    if(!TYPES.has(type))throw new ResultSetError('Tipo de conjunto no válido.',400);
    const total=ids?items.length:out.result.total;
    const h=await store.put(ctx,{sourceModule:plan.module,entityType:plan.entity,sourceType:'home-query',normalizedQuery:adapter.plan,
      filters:adapter.plan.filters??{},sort:adapter.sort,originOperationId,parentResultSetId,selectionType:type,
      totalCount:total,completeness:tooLarge||type==='partial'||total!==items.length?'partial':'complete',coverage:coverage??(tooLarge?'bounded':total!==items.length?'unknown':'complete'),
      provenance:{type:'authorized-query',source:`${plan.module}/${plan.entity}`},authorizationScope,
      consistencyMode:type==='stable'?'frozen-membership-and-revisions':'observed-membership-current-authorized-fields',
      selectionHash:digest(items),supportedActions:['view','aggregate','filter','select','refresh']},items);
    return {header:publicHeader(h),model:compactResultSet(h),response:ids?{...out,result:{...out.result,total:items.length}}:out};
  }
  async function read(ctx,id,{page=1,limit=20}={}) {
    if(!Number.isSafeInteger(Number(page))||Number(page)<1||!Number.isSafeInteger(Number(limit))||Number(limit)<1)throw new ResultSetError('Paginación no válida.',400,'result_page');
    const {h,adapter,items}=await authorized(ctx,id);
    const take=Math.min(50,Math.max(1,Number(limit)||20)),p=Math.max(1,Math.trunc(Number(page)||1));
    const subset=items.slice((p-1)*take,p*take);
    const response=h.selectionType==='aggregate'?await adapter.aggregate(items.map(r=>r.id),p,take):await adapter.page(subset.map(r=>r.id));
    return {status:'ok',resultSet:publicHeader({...h,returnedCount:response.result.rows?.length??response.result.groups?.length??0}),plan:h.normalizedQuery,source:response.source,
      result:h.selectionType==='aggregate'?response.result:{...response.result,total:items.length,page:p,limit:take,more:p*take<items.length}};
  }
  async function describe(ctx,id){const {h}=await authorized(ctx,id);return publicHeader(h);}
  async function describeProduced(ctx,id){const {h}=await authorized(ctx,id,{allowUnbound:true});return publicHeader(h);}
  async function summarize(ctx,id){const {h}=await authorized(ctx,id);return compactResultSet(h);}
  async function derive(ctx,id,changes={}) {
    const {h,items}=await authorized(ctx,id);
    // Only narrow within the original IDs, including when catalog words replace the same dimension.
    const plan={...h.normalizedQuery,op:'list',groupBy:undefined,measure:undefined,filters:{...h.filters,...changes.filters},
      terms:changes.terms,page:1,limit:20};
    return create(plan,ctx,{parentResultSetId:id,ids:items.map(r=>r.id),selectionType:'explicit'});
  }
  async function select(ctx,id,{ids=null,exclude=[],scope='all'}={}) {
    const {h,items}=await authorized(ctx,id);
    if(!['all','page','explicit'].includes(scope)||scope!=='all'&&(!Array.isArray(ids)||scope==='page'&&ids.length>50))throw new ResultSetError('Especifica los registros de la página o selección.',400,'result_selection');
    if(h.completeness!=='complete'&&scope==='all')throw new ResultSetError('La cobertura es parcial. Selecciona una página o registros explícitos.',409,'partial_selection');
    if(ids&&(!Array.isArray(ids)||ids.length>MAX_ITEMS)||!Array.isArray(exclude)||exclude.length>MAX_ITEMS)throw new ResultSetError('Selección no válida.',400);
    const allowed=new Set(items.map(r=>r.id)),wanted=ids?new Set(ids):allowed,omitted=new Set(exclude);
    if([...wanted,...omitted].some(v=>!allowed.has(v)))unavailable();
    const selected=items.filter(r=>wanted.has(r.id)&&!omitted.has(r.id));
    return create(h.normalizedQuery,ctx,{parentResultSetId:id,ids:selected.map(r=>r.id),selectionType:'stable'});
  }
  async function aggregate(ctx,id){const {h}=await authorized(ctx,id);return {resultSet:publicHeader(h),total:h.totalCount,available:h.availableCount,coverage:h.coverage};}
  async function refresh(ctx,id){const {h}=await authorized(ctx,id,{allowStale:true,allowExpired:true});return create(h.normalizedQuery,ctx,{parentResultSetId:id});}
  async function remove(ctx,id){await conversation(ctx);return store.remove(ctx,id);}
  async function invalidate(ctx,id){await conversation(ctx);return store.invalidate(ctx,id);}
  async function list(ctx){await conversation(ctx);const found=[];for(const row of await store.list(ctx))try{found.push(await describe(ctx,row.payload.resultSetId));}catch{/* Invalid/hidden results expose no metadata. */}return {data:found};}
  async function resolve(ctx,{resultSetId=null,parentOf=null}={}){
    if(resultSetId)return describe(ctx,resultSetId);
    if(parentOf){const h=await describe(ctx,parentOf);if(!h.parentResultSetId)throw new ResultSetError('Ese resultado no tiene un padre.',409,'result_reference');return describe(ctx,h.parentResultSetId);}
    const out=await list(ctx);if(out.data.length!==1)throw new ResultSetError('Elige el resultado sobre el que quieres continuar.',409,'ambiguous_result');return out.data[0];
  }
  async function validateSelection(ctx,id){const {h,items}=await authorized(ctx,id);if(h.selectionType!=='stable')throw new ResultSetError('Congela y revisa una selección antes de preparar acciones.',409,'selection_not_frozen');return {resultSetId:id,version:h.version,selectionHash:h.selectionHash,records:items};}
  return {create,read,describe,describeProduced,summarize,derive,select,aggregate,refresh,remove,invalidate,list,resolve,validateSelection,bind:store.bind,cleanup:store.cleanup,removeConversation:store.removeConversation};
}
