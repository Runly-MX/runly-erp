import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { createHomeQueryService } from '../../home-query/index.js';
import { createInventorySource } from '../../home-query/sources/inventory.js';
import { createPurchasesSources } from '../../home-query/sources/purchases.js';
import { ctx,plan } from './fixture.js';

const url=process.env.RUNLY_MI01C_TEST_DATABASE_URL;
test('PostgreSQL real: core persistence + Inventory/Purchases sources + isolation + stable membership', {skip:!url,timeout:120000},async t=>{
  const target=new URL(url);assert.equal(target.hostname,'127.0.0.1');assert.equal(target.pathname,'/runly_mi01c_test');
  const pool=new pg.Pool({connectionString:url,max:4});
  const clients=[];const makePrisma=()=>{const p=new PrismaClient({adapter:new PrismaPg({connectionString:url})});clients.push(p);return p;};
  t.after(async()=>{for(const p of clients)await p.$disconnect();await pool.end();});
  await pool.query(`CREATE TABLE mcp_state(id uuid PRIMARY KEY DEFAULT uuidv7(),key text UNIQUE NOT NULL,kind text NOT NULL,payload jsonb NOT NULL,counter int DEFAULT 0,expires_at timestamptz NOT NULL,created_at timestamptz DEFAULT now());
    CREATE INDEX ON mcp_state(kind); CREATE INDEX ON mcp_state(expires_at); ALTER TABLE mcp_state ENABLE ROW LEVEL SECURITY;
    CREATE TABLE chat_conversations(id uuid PRIMARY KEY,company_id uuid,created_by_user_id uuid,deleted_at timestamptz);
    CREATE FUNCTION runly_chat_user_access(uuid,uuid) RETURNS boolean LANGUAGE sql AS 'SELECT false';
    CREATE TABLE inv_brand(id uuid PRIMARY KEY,name text); CREATE TABLE inv_category(id uuid PRIMARY KEY,name text);
    CREATE TABLE inv_location(id uuid PRIMARY KEY,name text); CREATE TABLE inv_area(id uuid PRIMARY KEY,name text);
    CREATE TABLE inv_item(id uuid PRIMARY KEY,company_id uuid,enabled boolean,name text,serial_number text,asset_tag text,model text,status text,admin_status text,brand_id uuid,category_id uuid,location_id uuid,area_id uuid,created_at timestamp,updated_at timestamp);
    CREATE TABLE purchase_order(id uuid PRIMARY KEY,company_id uuid,number text,status text,supplier_id uuid,issue_date date,expected_date date,created_at timestamp,updated_at timestamp);
    CREATE TABLE contact(id uuid PRIMARY KEY,name text);`);
  await pool.query('INSERT INTO chat_conversations(id,company_id,created_by_user_id) VALUES($1,$2,$3)',[ctx.conversationId,ctx.companyId,ctx.actorProfileId]);
  await pool.query(`INSERT INTO inv_item(id,company_id,enabled,name,serial_number,status,admin_status,created_at,updated_at)
    SELECT ('01900000-0000-7000-8000-'||lpad(i::text,12,'0'))::uuid,$1,true,'Equipo '||i,'SN-0000-'||i,'available','registered',now(),now() FROM generate_series(100,10099)i`,[ctx.companyId]);
  await pool.query(`INSERT INTO purchase_order SELECT id,company_id,'OC-'||serial_number,'DRAFT',NULL,NULL,NULL,created_at,updated_at FROM inv_item LIMIT 10`);
  let enabled=true;
  const mods=[{moduleKey:'runly.inventory',tools:[{name:'home.runly.inventory.item'}]},{moduleKey:'runly.purchases',tools:[{name:'home.runly.purchases.order'}]}];
  const registry={listModules:async()=>({scope:{isAdmin:true},modules:enabled?mods:[]}),getModule:async(_c,key)=>enabled?{scope:{isAdmin:true},module:mods.find(m=>m.moduleKey===key)}:{error:'disabled'}};
  function service(p){return createHomeQueryService({prisma:p,registry,sources:[createInventorySource({prisma:p,access:{scopeFor:async()=>({all:true})}}),...createPurchasesSources({prisma:p})]});}
  const first=service(makePrisma());let saved,stable;
  await t.test('10k IDs persisted in bounded PostgreSQL chunks; no row content stored',async()=>{
    saved=await first.resultSets.create(plan,ctx);assert.equal(saved.header.totalCount,10000);
    const [{n}]=(await pool.query("SELECT count(*)::int AS n FROM mcp_state WHERE kind='mirai-result-items'")).rows;assert.equal(n,20);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM mcp_state WHERE payload::text LIKE '%SN-0000-%'")).rows[0].n,0);
    stable=await first.resultSets.select(ctx,saved.header.resultSetId,{exclude:[]});
  });
  await t.test('restart Prisma client/service, reopen and page original results',async()=>{
    await clients[0].$disconnect();const reopened=service(makePrisma());
    const page=await reopened.resultSets.read(ctx,saved.header.resultSetId,{page:2,limit:20});assert.equal(page.result.rows.length,20);assert.equal(page.result.total,10000);
    assert.match(page.result.rows[0].serialNumber,/^SN-0000-/);
    const purchase=await reopened.resultSets.create({...plan,module:'runly.purchases',entity:'order'},ctx);
    assert.equal((await reopened.resultSets.read(ctx,purchase.header.resultSetId)).result.total,10);
  });
  await t.test('new row does not enter stable set; updated record invalidates counts and proof',async()=>{
    const s=service(makePrisma());
    await pool.query("INSERT INTO inv_item SELECT uuidv7(),company_id,true,'Nuevo','NEW',NULL,NULL,status,admin_status,NULL,NULL,NULL,NULL,now(),now() FROM inv_item LIMIT 1");
    assert.equal((await s.resultSets.read(ctx,stable.header.resultSetId)).result.total,10000);
    assert.equal((await s.resultSets.validateSelection(ctx,stable.header.resultSetId)).records.length,10000);
    await pool.query("UPDATE inv_item SET updated_at=now()+interval '1 second' WHERE serial_number='SN-0000-100'");
    await assert.rejects(s.resultSets.read(ctx,stable.header.resultSetId),e=>e.code==='result_stale');
    await assert.rejects(s.resultSets.aggregate(ctx,stable.header.resultSetId),e=>e.code==='result_stale');
  });
  await t.test('different user/company, disabled module, deleted conversation, expiry and cleanup',async()=>{
    const s=service(makePrisma());
    for(const key of ['actorProfileId','companyId'])await assert.rejects(s.resultSets.read({...ctx,[key]:ctx.conversationId},saved.header.resultSetId),e=>e.status===404);
    enabled=false;await assert.rejects(s.resultSets.describe(ctx,saved.header.resultSetId),e=>e.status===404);enabled=true;
    await pool.query('UPDATE chat_conversations SET deleted_at=now()');await assert.rejects(s.resultSets.describe(ctx,saved.header.resultSetId),e=>e.status===404);
    await pool.query("UPDATE mcp_state SET expires_at=now()-interval '1 second'");await s.resultSets.cleanup();
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM mcp_state')).rows[0].n,0);
  });
});
