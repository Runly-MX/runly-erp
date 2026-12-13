import { createHash } from 'node:crypto';
import {normalizeSearchText,tokenizeSearch} from '../../lib/search-tokens.js';
import {normalizeCapability,modelInputSchema,contractHash} from './capability-contract.js';
import {ENTITY_LABELS} from './capability-entities.js';

const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const SURFACES=['internal','mcp','mirai','home','frontend','automation'];
// Spanish singular/plural folding applied to index AND query so "facturas"/"factura", "switches"/"switch", "series"/"serie" meet.
const stem=t=>t.length<=3?t:/[^aeiou]es$/.test(t)?t.slice(0,-2):t.endsWith('s')?t.slice(0,-1):t;
const STOP=new Set('de del la las el los en con por para mis mi tengo hay que cual cuales cuantos cuantas este esta estos estas un una unos unas y o a al se es son su sus lo como muestrame muestra mostrar dame ver listar lista tenemos tiene tienen registrado registrados registradas registrada todos todas busca buscar'.split(' '));
const words=text=>tokenizeSearch(String(text??'').replace(/[^\p{L}\p{N}_ .:-]/gu,' '),{maxTokens:32}).filter(t=>!STOP.has(t)).map(stem);

// Transport-neutral catalog. Authorization is supplied by the calling boundary;
// descriptors never contain credentials, handlers, SQL or arbitrary endpoints.
//
// Discovery is layered: (A) a static index of catalog metadata (rebuilt only when a capability is
// registered or annotated), (B) dynamic company availability (context.moduleKeys), (C) user permissions
// (context.can, memoized for ONE call only), (D) candidate selection from the index, ranked before any
// permission is evaluated, (E) final execution authorization, which stays in the owning services.
export function createUniversalRegistry() {
  const entries = new Map();
  const metadata=new Map(),entities=new Set(),byCap=new Map();
  let index=null,revision=0;
  function declareEntity(moduleKey,entityKey){
    if(!/^[a-zA-Z0-9_.:-]+$/.test(moduleKey)||!/^[a-zA-Z0-9_.:-]+$/.test(entityKey))throw Error('Invalid entity');
    entities.add(`${moduleKey}:${entityKey}`);
  }
  function annotate(id,definition){
    const descriptor=entries.get(id);if(!descriptor)throw Error('Unknown capability binding');
    const next=normalizeCapability(descriptor,definition,entities);
    const prev=byCap.get(next.capabilityId);
    if(prev&&![...prev.ids].every(other=>other===id)&&(prev.operationKind!==next.operationKind||prev.moduleKey!==next.moduleKey||prev.entityKey!==next.entityKey))throw Error('Incompatible capability binding');
    metadata.set(id,next);
    const ids=prev?.ids??new Set();ids.add(id);
    byCap.set(next.capabilityId,prev&&prev.ids.size>1?prev:{operationKind:next.operationKind,moduleKey:next.moduleKey,entityKey:next.entityKey,ids});
    index=null;revision++;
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
    return [...entries.values()].filter(d => (!moduleKey || d.moduleKey === moduleKey) && scopes.includes(d.scope)
      && (!available || available.has(d.moduleKey)) && can(d.permission) && (!d.readPermission || can(d.readPermission))).map(d => {
      const { inputSchema, outputSchema, ...compact } = d;
      const value = { ...compact, effectivePermission: true };
      if (detail) { value.inputSchema = structuredClone(inputSchema); value.outputSchema = structuredClone(outputSchema); }
      return value;
    });
  }

  // (A) Static index. Nothing here depends on a user or company.
  function ensure(){
    if(index)return index;
    const groups=new Map();
    for(const [id,m]of metadata){
      let g=groups.get(m.capabilityId);
      if(!g){g={...m,bindings:[]};groups.set(m.capabilityId,g);}
      g.bindings.push({id,descriptor:entries.get(id),metadata:m});
    }
    const sorted=[...groups.values()].sort((a,b)=>a.capabilityId.localeCompare(b.capabilityId));
    const byToken=new Map(),byModule=new Map();
    for(const g of sorted){
      g.titleNorm=normalizeSearchText(g.title);
      g.tokens=new Set(words([g.title,g.description,g.operation,g.entityKey,...g.entities,...g.aliases].filter(Boolean).join(' ')));
      const weak=new Set(words(g.weakAliases.join(' ')).filter(t=>!g.tokens.has(t)));
      for(const [tok,w] of [...[...g.tokens].map(t=>[t,4]),...[...weak].map(t=>[t,2])]){const l=byToken.get(tok);l?l.push([g,w]):byToken.set(tok,[[g,w]]);}
      const l=byModule.get(g.moduleKey);l?l.push(g):byModule.set(g.moduleKey,[g]);
    }
    return index={groups,sorted,byToken,byModule,revision};
  }
  function check(context){
    if(typeof context?.can!=='function'||!(context.moduleKeys instanceof Set)||!SURFACES.includes(context.surface))throw Error('Authorized discovery context required');
    // (C) permission checks are memoized for this call only: nothing survives to the next request.
    const seen=new Map();let checks=0;
    return {can:p=>{let v=seen.get(p);if(v===undefined){checks++;v=Boolean(context.can(p));seen.set(p,v);}return v;},get checks(){return checks;}};
  }
  // (B)+(C) for one group; returns the group restricted to the bindings this caller may discover.
  function authorizeGroup(g,context,memo){
    if(!context.moduleKeys.has(g.moduleKey))return null;
    const bindings=g.bindings.filter(b=>{const m=b.metadata;
      return m.availability.status==='available'&&m.lifecycle.status==='active'&&(context.surface==='internal'||m.supportedSurfaces.includes(context.surface))
        &&m.requiredPermissions.every(memo.can)&&(!context.scopes||context.scopes.includes(b.descriptor.scope))&&(!context.policyAllows||context.policyAllows(m));});
    return bindings.length?{...g,bindings}:null;
  }
  function authorized(context,memo=check(context)){
    return ensure().sorted.map(g=>authorizeGroup(g,context,memo)).filter(Boolean);
  }
  const one=(context,id)=>{const g=ensure().groups.get(id);return g?authorizeGroup(g,context,check(context)):null;};
  function compact(c){
    return {capabilityId:c.capabilityId,schemaVersion:c.schemaVersion,moduleKey:c.moduleKey,entityKey:c.entityKey,entityStatus:c.entityStatus,operation:c.operation,purpose:c.purpose,operationKind:c.operationKind,
      title:c.title,description:c.description.slice(0,160),sideEffectLevel:c.sideEffectLevel,executionMode:c.executionMode,
      supportedSurfaces:[...new Set(c.bindings.flatMap(b=>b.metadata.supportedSurfaces))],resultSetSupport:structuredClone(c.resultSetSupport)};
  }
  function page(rows,{offset=0,limit=5}={}){
    if(!Number.isSafeInteger(offset)||offset<0||offset>10000||!Number.isSafeInteger(limit)||limit<1||limit>10)throw Error('Invalid discovery page');
    return {items:rows.slice(offset,offset+limit),nextOffset:offset+limit<rows.length?offset+limit:null};
  }
  const INTENTIONS={count:/\b(cuantos|cuantas|contar|cantidad)\b/,search:/\b(buscar|busca|existe)\b/,create:/\b(crea|crear)\b/,update:/\b(asigna|asignar|actualizar|modifica)\b/};
  // (D) Candidates come from the index and are ranked statically; permissions are then evaluated lazily in rank
  // order until the requested page (plus one, to know whether more exists) is filled. A restricted top candidate
  // therefore never hides the authorized ones behind it. Candidate/check counts are NOT returned to the caller
  // (they would reveal how many restricted capabilities match); they go to context.diagnostics for observability.
  function search(context,query={}){
    const memo=check(context);
    if(typeof query.query==='string'&&query.query.length>240)throw Error('Discovery query too long');
    const {offset=0,limit=5}=query;page([],{offset,limit});
    const terms=words(query.query),whole=normalizeSearchText(query.query??'').trim();
    const intent=Object.entries(INTENTIONS).find(([,pattern])=>pattern.test(whole))?.[0];
    const idx=ensure(),pass=c=>(!query.moduleKey||c.moduleKey===query.moduleKey)&&(!query.entityKey||c.entityKey===query.entityKey||c.entities.includes(query.entityKey))
      &&(!query.operation||c.operation===query.operation||c.purpose===query.operation)&&(!query.operationKind||c.operationKind===query.operationKind)&&(!query.resultSetCompatible||c.resultSetSupport.consumes);
    let ranked;
    if(terms.length){
      const matches=new Map();
      for(const term of new Set(terms))for(const [g,w] of idx.byToken.get(term)??[])matches.set(g,(matches.get(g)??0)+w);
      ranked=[...matches].filter(([g])=>pass(g)).map(([c,m])=>({c,score:(c.titleNorm===whole||c.operation===whole?100:0)+m+(c.entityStatus==='declared'?1:0)+(intent===c.purpose?20:0)+(query.activeModuleKey===c.moduleKey?6:0)
        +(context.resultSet?.sourceModule===c.moduleKey&&context.resultSet?.entityType===c.entityKey?8:0)}));
    }else ranked=idx.sorted.filter(pass).map(c=>({c,score:(query.activeModuleKey===c.moduleKey?6:0)}));
    // Company availability (B) is a cheap set lookup: modules the company cannot use never reach permission checks.
    ranked=ranked.filter(x=>context.moduleKeys.has(x.c.moduleKey));
    ranked.sort((a,b)=>b.score-a.score||a.c.capabilityId.localeCompare(b.c.capabilityId));
    // Genuine ambiguity: candidates within one weak-match (2 points) of the best are interleaved by module so one module's operations cannot hide another's.
    if(ranked.length>1){const floor=ranked[0].score-2,band=ranked.filter(x=>x.score>=floor),byMod=new Map();
      for(const x of band){const l=byMod.get(x.c.moduleKey);l?l.push(x):byMod.set(x.c.moduleKey,[x]);}
      if(byMod.size>1){const lists=[...byMod.values()],mixed=[];for(let i=0;mixed.length<band.length;i++)for(const l of lists)if(l[i])mixed.push(l[i]);ranked=[...mixed,...ranked.slice(band.length)];}}
    const accepted=[],want=Math.max(offset+limit+1,2);let examined=0;
    for(const {c,score} of ranked){examined++;const a=authorizeGroup(c,context,memo);if(a&&accepted.push({c:a,score})>=want)break;}
    context.diagnostics?.({candidates:ranked.length,examined,authorizationChecks:memo.checks,indexRevision:idx.revision});
    const shown=accepted.slice(offset,offset+limit);
    return {items:shown.map(x=>compact(x.c)),nextOffset:accepted.length>offset+limit?offset+limit:null,
      ambiguous:accepted.some(x=>x.c.moduleKey!==accepted[0].c.moduleKey&&accepted[0].score-x.score<=4),
      revision:contractHash([idx.revision,shown.map(x=>x.c.bindings.map(b=>b.descriptor.contractHash))])};
  }
  function describe(context,id,{projection='frontend'}={}){
    const cap=one(context,id);if(!cap)return null;
    if(projection==='compact')return compact(cap);
    if(!['frontend','administrative'].includes(projection)||projection==='administrative'&&!context.administrator)throw Error('Administrative projection denied');
    const {bindings,implementationReference,tokens,titleNorm,weakAliases,...value}=cap;
    const out={...value,supportedSurfaces:[...new Set(bindings.flatMap(b=>b.metadata.supportedSurfaces))],bindingCount:bindings.length};
    if(projection==='administrative')out.implementationReferences=bindings.map(b=>b.metadata.implementationReference);
    return structuredClone(out);
  }
  function schema(context,id){
    const cap=one(context,id);if(!cap)return null;
    // prepare and commit are phases of one action, not two business capabilities.
    const binding=cap.bindings.find(b=>b.descriptor.mode!=='commit')??cap.bindings[0];
    return {capabilityId:id,schemaVersion:cap.schemaVersion,contractHash:binding.descriptor.contractHash,title:cap.title,
      inputSchema:modelInputSchema(binding.descriptor.inputSchema),outputSchema:structuredClone(binding.descriptor.outputSchema),
      operationKind:cap.operationKind,executionMode:binding.metadata.executionMode,confirmationPolicy:binding.metadata.confirmationPolicy,
      functionName:`cap_${contractHash(id).slice(0,20)}`};
  }
  // Internal execution target (never sent to a model): the first authorized non-commit binding of a capability.
  function resolve(context,id){
    const cap=one(context,id);if(!cap)return null;
    const b=cap.bindings.find(x=>x.descriptor.mode!=='commit')??cap.bindings[0];
    return {moduleKey:cap.moduleKey,entityKey:cap.entityKey,operation:b.descriptor.operation,transportTool:b.descriptor.transportTool??null,runtime:b.metadata.implementationReference?.runtime??null,bindingId:b.id};
  }
  function domains(context,query={}){
    const memo=check(context),rows=new Map();
    for(const [moduleKey,groups] of ensure().byModule){
      if(!context.moduleKeys.has(moduleKey))continue;
      for(const g of groups)if(authorizeGroup(g,context,memo)){const row=rows.get(moduleKey)??{moduleKey,title:g.moduleTitle,capabilities:0};row.capabilities++;rows.set(moduleKey,row);}
    }
    return page([...rows.values()].sort((a,b)=>a.moduleKey.localeCompare(b.moduleKey)),query);
  }
  function related(context,id,query={}){
    const base=one(context,id);if(!base)return null;const memo=check(context);
    return page((ensure().byModule.get(base.moduleKey)??[]).filter(c=>c.capabilityId!==id&&(!base.entityKey||c.entityKey===base.entityKey)).map(c=>authorizeGroup(c,context,memo)).filter(Boolean).map(compact),query);
  }
  // Authorized entity registry projection: only entities reachable through capabilities this caller may discover.
  function entityRegistry(context){
    const rows=new Map();
    for(const c of authorized(context))for(const e of new Set([c.entityKey,...c.entities].filter(Boolean))){
      const key=`${c.moduleKey}:${e}`,row=rows.get(key)??{moduleKey:c.moduleKey,entityKey:e,singular:ENTITY_LABELS[e]?.[0]??e,plural:ENTITY_LABELS[e]?.[1]??null,aliases:ENTITY_LABELS[e]?.slice(2)??[],idType:'uuid',capabilities:0,producesResultSets:false};
      row.capabilities++;row.producesResultSets||=Boolean(c.resultSetSupport.generates&&(c.entityKey===e||c.resultSetSupport.entityTypes?.includes(e)));rows.set(key,row);
    }
    return [...rows.values()].sort((a,b)=>`${a.moduleKey}:${a.entityKey}`.localeCompare(`${b.moduleKey}:${b.entityKey}`));
  }
  // Compatible follow-ups for a ResultSet header, resolved from metadata only (no ids reach the model).
  // Write capabilities are listed as blocked until they declare batch support (MI02-C): matching an entity never enables them.
  function resultSetActions(context,header,now=Date.now()){
    const dead=header.status&&header.status!=='active'?'invalidated':header.expiresAt&&Date.parse(header.expiresAt)<=now?'expired':null;
    if(dead)return {usable:false,reason:dead,compatible:[],blocked:[]};
    const memo=check(context),compatible=[],blocked=[];
    for(const g of ensure().byModule.get(header.sourceModule)??[]){
      const entityMatch=g.entityKey===header.entityType||g.entities.includes(header.entityType);
      const crossEntity=g.entityStatus==='transversal'&&g.resultSetSupport.consumes;
      if(!entityMatch&&!crossEntity)continue;
      const c=authorizeGroup(g,context,memo);if(!c)continue;
      if(c.operationKind==='read'&&c.resultSetSupport.consumes){
        const full=!c.resultSetSupport.requiresCompleteCoverage||header.completeness==='complete';
        if(full)compatible.push(compact(c));
      }else if(c.operationKind!=='read'&&entityMatch)blocked.push({capabilityId:c.capabilityId,reason:!c.batchSupport.supported?'batch_not_supported':header.completeness!=='complete'?'partial_selection':'requires_stable_selection'});
    }
    return {usable:true,compatible,blocked};
  }
  function inspect(context){const memo=check(context);return authorized(context,memo).map(c=>({...describe(context,c.capabilityId,{projection:'administrative'}),bindings:c.bindings.map(b=>({bindingId:b.id,inputSchema:structuredClone(b.descriptor.inputSchema),outputSchema:structuredClone(b.descriptor.outputSchema),metadata:structuredClone(b.metadata)}))}));}
  return { register, list, declareEntity,annotate,search,describe,schema,resolve,domains,related,inspect,entityRegistry,resultSetActions };
}
