// Frozen copy of the MI02-A1 registry at 2be416c47 (full-catalog authorization on every call), kept only as the performance baseline.
import { createHash } from 'node:crypto';
import {normalizeSearchText,tokenizeSearch} from '../../apps/api/src/lib/search-tokens.js';
import {normalizeCapability,modelInputSchema,contractHash} from '../../apps/api/src/services/intelligence/capability-contract.js';

const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;

// Transport-neutral catalog. Authorization is supplied by the calling boundary;
// descriptors never contain credentials, handlers, SQL or arbitrary endpoints.
export function createUniversalRegistry() {
  const entries = new Map();
  const metadata=new Map(),entities=new Set();
  function declareEntity(moduleKey,entityKey){
    if(!/^[a-zA-Z0-9_.:-]+$/.test(moduleKey)||!/^[a-zA-Z0-9_.:-]+$/.test(entityKey))throw Error('Invalid entity');
    entities.add(`${moduleKey}:${entityKey}`);
  }
  function annotate(id,definition){
    const descriptor=entries.get(id);if(!descriptor)throw Error('Unknown capability binding');
    const next=normalizeCapability(descriptor,definition,entities);
    for(const [key,value]of metadata)if(key!==id&&value.capabilityId===next.capabilityId&&(value.operationKind!==next.operationKind||value.moduleKey!==next.moduleKey||value.entityKey!==next.entityKey))throw Error('Incompatible capability binding');
    metadata.set(id,next);
  }
  function register(definition,discoveryMetadata=null) {
    if (!/^[a-zA-Z0-9_.:-]+$/.test(definition.id) || entries.has(definition.id)) throw new Error('Invalid or duplicate capability');
    if (!definition.moduleKey || !definition.permission || !definition.inputSchema || !definition.outputSchema) throw new Error('Incomplete capability');
    const descriptor = structuredClone({ contractVersion: 1, entities: [], relationships: [], limits: {}, attachments: [],
      approvalPolicy: 'none', effects: [], ...definition });
    const contractHash = createHash('sha256').update(JSON.stringify(canonical(descriptor))).digest('hex');
    entries.set(descriptor.id, { ...descriptor, contractHash });
    if(discoveryMetadata)try{annotate(descriptor.id,discoveryMetadata);}catch(error){entries.delete(descriptor.id);throw error;}
  }
  function list({ moduleKey, can, scopes, available = null, detail = false }) {
    if (typeof can !== 'function' || !Array.isArray(scopes)) throw new Error('Authorization context required');
    return [...entries.values()].filter(d => d.moduleKey === moduleKey && scopes.includes(d.scope) && can(d.permission)
      && (!d.readPermission || can(d.readPermission)) && (!available || available.has(d.operation))).map(d => {
      const value = structuredClone(d);
      value.effectivePermission = true;
      if (!detail) { delete value.inputSchema; delete value.outputSchema; }
      return value;
    });
  }
  // New projections are derived from the same entries. Legacy list/hash semantics stay unchanged.
  function authorized(context){
    if(typeof context?.can!=='function'||!(context.moduleKeys instanceof Set)||!['internal','mcp','mirai','home','frontend','automation'].includes(context.surface))throw Error('Authorized discovery context required');
    const groups=new Map();
    for(const [id,m]of metadata){
      const d=entries.get(id);
      if(!context.moduleKeys.has(m.moduleKey)||m.availability.status!=='available'||m.lifecycle.status!=='active'||context.surface!=='internal'&&!m.supportedSurfaces.includes(context.surface)
        ||!m.requiredPermissions.every(context.can)||context.scopes&&!context.scopes.includes(d.scope)||context.policyAllows&&!context.policyAllows(m))continue;
      let group=groups.get(m.capabilityId);
      if(!group){group={...m,bindings:[]};groups.set(m.capabilityId,group);}
      group.bindings.push({id,descriptor:d,metadata:m});
    }
    return [...groups.values()];
  }
  function compact(c){
    return {capabilityId:c.capabilityId,schemaVersion:c.schemaVersion,moduleKey:c.moduleKey,entityKey:c.entityKey,operation:c.operation,purpose:c.purpose,operationKind:c.operationKind,
      title:c.title,description:c.description.slice(0,160),sideEffectLevel:c.sideEffectLevel,executionMode:c.executionMode,
      supportedSurfaces:[...new Set(c.bindings.flatMap(b=>b.metadata.supportedSurfaces))],resultSetSupport:structuredClone(c.resultSetSupport)};
  }
  function page(rows,{offset=0,limit=5}={}){
    if(!Number.isSafeInteger(offset)||offset<0||offset>10000||!Number.isSafeInteger(limit)||limit<1||limit>10)throw Error('Invalid discovery page');
    return {items:rows.slice(offset,offset+limit),nextOffset:offset+limit<rows.length?offset+limit:null};
  }
  const words=text=>tokenizeSearch(String(text??'').replace(/[^\p{L}\p{N}_ .:-]/gu,' '),{maxTokens:32});
  function search(context,query={}){
    const terms=words(query.query),whole=normalizeSearchText(query.query??'').trim();
    if(typeof query.query==='string'&&query.query.length>240)throw Error('Discovery query too long');
    const intentions={count:/\b(cuantos|cuantas|contar|cantidad)\b/,search:/\b(buscar|busca|existe)\b/,create:/\b(crea|crear)\b/,update:/\b(asigna|asignar|actualizar|modifica)\b/};
    const intent=Object.entries(intentions).find(([,pattern])=>pattern.test(whole))?.[0];
    const rows=authorized(context).filter(c=>(!query.moduleKey||c.moduleKey===query.moduleKey)&&(!query.entityKey||c.entityKey===query.entityKey)
      &&(!query.operation||c.operation===query.operation||c.purpose===query.operation)&&(!query.operationKind||c.operationKind===query.operationKind)
      &&(!query.resultSetCompatible||c.resultSetSupport.consumes)).map(c=>{
      const exact=normalizeSearchText(c.title)===whole||c.operation===whole;
      const tokens=new Set(words([c.title,c.description,c.operation,c.entityKey,...c.aliases].join(' ')));
      let matches=0;for(const term of terms)if(tokens.has(term))matches+=4;
      return {c,score:(exact&&whole?100:0)+matches+(matches&&intent===c.purpose?20:0)+(matches&&query.activeModuleKey===c.moduleKey?6:0)+(matches&&context.resultSet?.sourceModule===c.moduleKey&&context.resultSet?.entityType===c.entityKey?8:0),matches};
    }).filter(x=>!terms.length||x.matches).sort((a,b)=>b.score-a.score||a.c.capabilityId.localeCompare(b.c.capabilityId));
    const result=page(rows.map(x=>compact(x.c)),query);
    return {...result,ambiguous:rows.length>1&&rows[0].c.moduleKey!==rows[1].c.moduleKey&&rows[0].score-rows[1].score<=4,revision:contractHash(rows.map(x=>x.c.bindings.map(b=>b.descriptor.contractHash)))};
  }
  function describe(context,id,{projection='frontend'}={}){
    const cap=authorized(context).find(c=>c.capabilityId===id);if(!cap)return null;
    if(projection==='compact')return compact(cap);
    if(!['frontend','administrative'].includes(projection)||projection==='administrative'&&!context.administrator)throw Error('Administrative projection denied');
    const {bindings,implementationReference,...value}=cap;
    const out={...value,supportedSurfaces:[...new Set(bindings.flatMap(b=>b.metadata.supportedSurfaces))],bindingCount:bindings.length};
    if(projection==='administrative')out.implementationReferences=bindings.map(b=>b.metadata.implementationReference);
    return structuredClone(out);
  }
  function schema(context,id){
    const cap=authorized(context).find(c=>c.capabilityId===id);if(!cap)return null;
    // prepare and commit are phases of one action, not two business capabilities.
    const binding=cap.bindings.find(b=>b.descriptor.mode!=='commit')??cap.bindings[0];
    return {capabilityId:id,schemaVersion:cap.schemaVersion,contractHash:binding.descriptor.contractHash,title:cap.title,
      inputSchema:modelInputSchema(binding.descriptor.inputSchema),outputSchema:structuredClone(binding.descriptor.outputSchema),
      operationKind:cap.operationKind,executionMode:binding.metadata.executionMode,confirmationPolicy:binding.metadata.confirmationPolicy,
      functionName:`cap_${contractHash(id).slice(0,20)}`};
  }
  function domains(context,query={}){
    const rows=new Map();for(const c of authorized(context)){const row=rows.get(c.moduleKey)??{moduleKey:c.moduleKey,title:c.moduleTitle,capabilities:0};row.capabilities++;rows.set(c.moduleKey,row);}
    return page([...rows.values()].sort((a,b)=>a.moduleKey.localeCompare(b.moduleKey)),query);
  }
  function related(context,id,query={}){
    const all=authorized(context),base=all.find(c=>c.capabilityId===id);if(!base)return null;
    return page(all.filter(c=>c.capabilityId!==id&&c.moduleKey===base.moduleKey&&(!base.entityKey||c.entityKey===base.entityKey)).sort((a,b)=>a.capabilityId.localeCompare(b.capabilityId)).map(compact),query);
  }
  function inspect(context){return authorized(context).map(c=>({...describe(context,c.capabilityId,{projection:'administrative'}),bindings:c.bindings.map(b=>({bindingId:b.id,inputSchema:structuredClone(b.descriptor.inputSchema),outputSchema:structuredClone(b.descriptor.outputSchema),metadata:structuredClone(b.metadata)}))}));}
  // Compatible follow-ups for a ResultSet header, resolved from metadata only (no ids reach the model).
  // Write capabilities are listed as blocked until they declare batch support (MI02-C).
  function resultSetActions(context,header,now=Date.now()){
    const dead=header.status&&header.status!=='active'?'invalidated':header.expiresAt&&Date.parse(header.expiresAt)<=now?'expired':null;
    if(dead)return {usable:false,reason:dead,compatible:[],blocked:[]};
    const compatible=[],blocked=[];
    for(const c of authorized({...context,resultSet:header})){
      if(c.moduleKey!==header.sourceModule||c.entityKey!==header.entityType)continue;
      if(c.operationKind==='read'&&c.resultSetSupport.consumes)compatible.push({...compact(c),partialOk:!c.resultSetSupport.requiresCompleteCoverage||header.completeness==='complete'});
      else if(c.operationKind!=='read'){
        blocked.push({capabilityId:c.capabilityId,reason:!c.batchSupport.supported?'batch_not_supported':header.completeness!=='complete'?'partial_selection':'requires_stable_selection'});
      }
    }
    return {usable:true,compatible:compatible.filter(x=>x.partialOk||header.completeness==='complete'),blocked};
  }
  return { register, list, declareEntity,annotate,search,describe,schema,domains,related,inspect,resultSetActions };
}
