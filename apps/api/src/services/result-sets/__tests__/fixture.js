import { createHomeQueryService } from '../../home-query/index.js';
import { createInventorySource } from '../../home-query/sources/inventory.js';
import { createPurchasesSources } from '../../home-query/sources/purchases.js';
import { createResultSets } from '../index.js';
import { createResultSetStore } from '../store.js';

export const ctx={companyId:'01900000-0000-7000-8000-000000000001',actorProfileId:'01900000-0000-7000-8000-000000000002',actorAuthUserId:'auth',conversationId:'01900000-0000-7000-8000-000000000003'};
export const plan={v:1,module:'runly.inventory',entity:'item',op:'list',filters:{}};
export const idOf=n=>`01900000-0000-7000-8000-${String(n+100).padStart(12,'0')}`;
const equal=(a,b)=>a instanceof Date||b instanceof Date?new Date(a).getTime()===new Date(b).getTime():a===b;
const sets=new WeakMap();
const includes=(values,value)=>{if(!sets.has(values))sets.set(values,new Set(values));return sets.get(values).has(value);};
function match(row,w={}){
  if(w.AND&&!w.AND.every(x=>match(row,x)))return false;
  if(w.OR&&!w.OR.some(x=>match(row,x)))return false;
  return Object.entries(w).filter(([k])=>!['AND','OR'].includes(k)).every(([k,v])=>{
    const a=row[k];
    if(v&&typeof v==='object'&&!(v instanceof Date)){
      if(v.path)return equal(v.path.reduce((o,p)=>o?.[p],a),v.equals);
      return Object.entries(v).every(([op,b])=>op==='in'?includes(b,a):op==='notIn'?!includes(b,a):op==='not'?!equal(a,b):op==='equals'?String(a).toLowerCase()===String(b).toLowerCase():op==='mode'?true:op==='gt'?a>b:op==='gte'?a>=b:op==='lt'?a<b:op==='lte'?a<=b:false);
    }
    return equal(a,v);
  });
}
export function fixture(n=10){
  const rows=Array.from({length:n},(_,i)=>({id:idOf(i),companyId:ctx.companyId,enabled:true,name:`Equipo ${i}`,number:`OC-${i}`,serialNumber:`SN-0000-${i}`,assetTag:`A-${i}`,status:'available',adminStatus:'registered',createdAt:new Date('2026-12-13T12:00:00Z'),updatedAt:new Date('2026-12-13T12:00:00Z'),areaId:'area-a'}));
  const state=[],queries=[];let allowed=true,conversationLive=true,areaAll=true,now=new Date('2026-12-13T13:00:00Z');
  const delegate=data=>({findMany:async({where,orderBy,skip=0,take=100000,select}={})=>{
    queries.push({kind:'findMany',take});let list=data.filter(r=>match(r,where));
    if(orderBy?.id==='asc')list.sort((a,b)=>a.id.localeCompare(b.id));
    list=list.slice(skip,skip+take);return list.map(r=>select?Object.fromEntries(Object.keys(select).map(k=>[k,r[k]])):{...r});},
    findFirst:async({where})=>data.find(r=>match(r,where)),count:async({where}={})=>{queries.push({kind:'count'});return data.filter(r=>match(r,where)).length;}});
  const mcpState={...delegate(state),findUnique:async({where})=>state.find(r=>r.key===where.key)??null,
    create:async({data})=>{state.push(structuredClone(data));return data;},
    update:async({where,data})=>{const r=state.find(r=>r.key===where.key);Object.assign(r,structuredClone(data));return r;},
    deleteMany:async({where})=>{const removed=state.filter(r=>match(r,where));for(const row of removed)state.splice(state.indexOf(row),1);return {count:removed.length};}};
  const prisma={mcpState,invItem:delegate(rows),purchaseOrder:delegate(rows),contact:delegate([]),invBrand:delegate([]),invCategory:delegate([]),invLocation:delegate([]),invArea:delegate([]),invModel:delegate([]),invCondition:delegate([]),
    $queryRaw:async()=>[], $transaction:async fn=>{const snapshot=structuredClone(state);try{return await fn(prisma);}catch(e){state.splice(0,state.length,...snapshot);throw e;}}};
  const scope=()=>({isAdmin:false,permissionSet:new Set(allowed?['inventory.item.read','purchases.order.read']:[])});
  const modules=()=>['runly.inventory','runly.purchases'].map(moduleKey=>({moduleKey,tools:(allowed?[moduleKey==='runly.inventory'?'home.runly.inventory.item':'home.runly.purchases.order']:[]).map(name=>({name}))}));
  const registry={listModules:async()=>({scope:scope(),modules:modules()}),getModule:async(_ctx,key)=>allowed?{scope:scope(),module:modules().find(m=>m.moduleKey===key)}:{error:'denied'}};
  const service=createHomeQueryService({prisma,registry,sources:[createInventorySource({prisma,access:{scopeFor:async()=>({all:areaAll,roles:new Map([['area-a','reader']])})}}),...createPurchasesSources({prisma})]});
  const store=createResultSetStore(prisma,{ttlSeconds:60,now:()=>now});
  const make=()=>createResultSets({prisma,store,getQueryService:async()=>service,authorizeConversation:async c=>conversationLive&&c.conversationId===ctx.conversationId});
  service.resultSets=make();
  return {prisma,service,sets:service.resultSets,store,make,rows,state,queries,
    revoke:()=>{allowed=false;},restrictArea:()=>{areaAll=false;},deleteConversation:()=>{conversationLive=false;},advance:ms=>{now=new Date(now.getTime()+ms);}};
}
