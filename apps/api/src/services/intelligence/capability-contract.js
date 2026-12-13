import {createHash} from 'node:crypto';
import {z} from 'zod';

export const CAPABILITY_SCHEMA_VERSION=1;
export const CAPABILITY_KINDS=['read','preparation','modification','deletion','configuration'];
export const CAPABILITY_SURFACES=['mcp','mirai','home','frontend','automation'];
const TYPES=new Set(['object','array','string','number','integer','boolean','null']);
const CONTEXT_KEYS=new Set(['companyId','actorAuthUserId','actorProfileId','userId','permissionSet','isAdmin','scopes']);
const identifier=/^[a-zA-Z0-9_.:-]{1,240}$/;
export const contractHash=value=>createHash('sha256').update(JSON.stringify(value,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)).digest('hex');

export function validateCapabilitySchema(schema){
  if(!schema||typeof schema!=='object'||Array.isArray(schema)||Buffer.byteLength(JSON.stringify(schema))>1048576)throw Error('Invalid capability schema');
  const visit=(s,depth=0)=>{
    if(typeof s==='boolean')return;
    if(!s||typeof s!=='object'||Array.isArray(s)||depth>32)throw Error('Invalid capability schema');
    if(s.type!==undefined&&!(Array.isArray(s.type)?s.type:[s.type]).every(t=>TYPES.has(t)))throw Error('Invalid schema type');
    if(s.required!==undefined&&(!Array.isArray(s.required)||s.required.some(k=>typeof k!=='string')))throw Error('Invalid required fields');
    if(s.properties!==undefined&&(!s.properties||typeof s.properties!=='object'||Array.isArray(s.properties)))throw Error('Invalid schema properties');
    for(const dict of [s.properties,s.$defs,s.definitions,s.patternProperties])for(const child of Object.values(dict??{}))visit(child,depth+1);
    for(const key of ['items','additionalProperties','contains','not','if','then','else'])if(s[key]!==undefined)visit(s[key],depth+1);
    for(const key of ['anyOf','oneOf','allOf','prefixItems'])if(s[key]!==undefined){if(!Array.isArray(s[key]))throw Error('Invalid schema union');for(const child of s[key])visit(child,depth+1);}
  };
  visit(schema);
  // Use the installed schema converter as well; this is metadata validation, never evaluation of backend code.
  z.fromJSONSchema(schema);
}

export function normalizeCapability(definition,metadata,knownEntities){
  if(metadata.schemaVersion!==undefined&&metadata.schemaVersion!==CAPABILITY_SCHEMA_VERSION)throw Error('Unsupported capability version');
  const capabilityId=metadata.capabilityId??`${definition.moduleKey}:${definition.operation}`;
  if(!identifier.test(capabilityId)||!definition.permission||!definition.moduleKey||!definition.operation)throw Error('Incomplete capability authorization');
  validateCapabilitySchema(definition.inputSchema);validateCapabilitySchema(definition.outputSchema);
  const operationKind=metadata.operationKind??'read';
  if(!CAPABILITY_KINDS.includes(operationKind)||!Array.isArray(metadata.supportedSurfaces)||!metadata.supportedSurfaces.length||metadata.supportedSurfaces.some(s=>!CAPABILITY_SURFACES.includes(s)))throw Error('Invalid capability classification');
  const sideEffectLevel=metadata.sideEffectLevel??(operationKind==='read'?'none':'business-on-confirmation');
  if(!['none','technical','business-on-confirmation','business','configuration'].includes(sideEffectLevel)||operationKind==='read'&&['business','business-on-confirmation','configuration'].includes(sideEffectLevel))throw Error('Read capability cannot acquire business mutations');
  const entityKey=metadata.entityKey??null;
  if(entityKey&&!knownEntities.has(`${definition.moduleKey}:${entityKey}`))throw Error('Unknown capability entity');
  const entityStatus=metadata.entityStatus??(entityKey?'declared':'pending');
  if(!['declared','multi','transversal','by-design','pending'].includes(entityStatus)||entityStatus==='declared'&&!entityKey)throw Error('Invalid entity classification');
  const entityList=[...new Set(metadata.entities??(entityKey?[entityKey]:[]))];
  if(entityList.some(e=>!knownEntities.has(`${definition.moduleKey}:${e}`)))throw Error('Unknown capability entity');
  const requiredPermissions=[...new Set([definition.permission,definition.readPermission,...metadata.requiredPermissions??[]].filter(Boolean))];
  if(requiredPermissions.some(p=>typeof p!=='string'||!identifier.test(p)))throw Error('Invalid capability permissions');
  return {
    schemaVersion:CAPABILITY_SCHEMA_VERSION,capabilityId,moduleKey:definition.moduleKey,entityKey,entityStatus,entities:entityList,entityEvidence:metadata.entityEvidence??'none',operation:definition.operation,
    operationKind,purpose:metadata.purpose??'get',title:String(metadata.title??definition.operation).slice(0,160),description:String(metadata.description??metadata.title??definition.operation).slice(0,1200),
    moduleTitle:String(metadata.moduleTitle??definition.moduleKey).slice(0,100),category:metadata.category??definition.moduleKey,
    aliases:[...new Set(metadata.aliases??[])].map(String).slice(0,100),weakAliases:[...new Set(metadata.weakAliases??[])].map(String).slice(0,100),supportedLocales:metadata.supportedLocales??['es'],
    supportedFilters:metadata.supportedFilters??[],supportedOperators:metadata.supportedOperators??[],supportedAggregations:metadata.supportedAggregations??[],supportedSort:metadata.supportedSort??{customizable:false,fields:[]},
    pagination:metadata.pagination??null,requiredPermissions,authorizationScope:metadata.authorizationScope??{company:true,records:'service',fields:'service',areas:'service'},
    dataClasses:metadata.dataClasses??['business'],supportedSurfaces:[...new Set(metadata.supportedSurfaces)],
    executionMode:metadata.executionMode??(operationKind==='read'?'read':'existing-proposal'),confirmationPolicy:metadata.confirmationPolicy??definition.approvalPolicy??'none',sideEffectLevel,
    resultSetSupport:metadata.resultSetSupport??{generates:false,consumes:false},batchSupport:metadata.batchSupport??{supported:false},evidenceSupport:metadata.evidenceSupport??{supported:false},
    availability:metadata.availability??{status:'available',execution:'existing-service-revalidates'},lifecycle:metadata.lifecycle??{status:'active'},
    implementationReference:metadata.implementationReference??{bindingId:definition.id},
  };
}

export function modelInputSchema(schema){
  const value=structuredClone(schema);
  for(const key of CONTEXT_KEYS)if(value.properties)delete value.properties[key];
  if(value.required)value.required=value.required.filter(k=>!CONTEXT_KEYS.has(k));
  return value;
}

export const DISCOVERY_TOOLS=[
  {type:'function',function:{name:'discover_domains',description:'Lista una página de dominios autorizados. No consulta registros ni concede permisos.',parameters:{type:'object',properties:{offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:10}},additionalProperties:false}}},
  {type:'function',function:{name:'search_capabilities',description:'Busca capacidades autorizadas; los términos descubren operaciones, no resuelven sus filtros empresariales.',parameters:{type:'object',properties:{query:{type:'string',maxLength:240},moduleKey:{type:'string',maxLength:120},entityKey:{type:'string',maxLength:120},operation:{type:'string',maxLength:120},offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:10}},additionalProperties:false}}},
  {type:'function',function:{name:'describe_capability',description:'Obtiene solo un contrato autorizado, sus capacidades relacionadas o acciones compatibles con una referencia ResultSet.',parameters:{type:'object',properties:{capabilityId:{type:'string',maxLength:240},view:{type:'string',enum:['description','schema','related']},resultSetId:{type:'string',maxLength:120},conversationId:{type:'string',maxLength:120}},additionalProperties:false}}},
];
