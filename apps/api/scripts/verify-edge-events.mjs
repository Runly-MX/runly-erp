// F03-B3: real PostgreSQL and Edge. Synthetic terminals; the native UI checkpoint runs in edge-pos-lab.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { canonicalJson, signDelegation, b64urlEncode } from '@runly/local-identity'
import { generateKeyPair, signerFor, verifyEd25519, rawPublicKey, privateKeyFromPkcs8 } from '@runly/local-identity/node'
import { startRealBackend } from './offline-real-backend.mjs'
import { startEdgeProcess, runEdgeCli } from './verify-edge-service.mjs'
import { edgeCall, adminLogin, provisionDevice, devicePost } from './edge-device-client.mjs'
import { loadEdge } from '../src/edge/edge-runtime.js'
import { createEdgeApp } from '../src/edge/edge-server.js'
import { createOfflineDeviceService } from '../src/services/offline-device-service.js'
import { createPosCommerceImportService } from '../src/routes/pos/pos-commerce-import-service.js'
import { createTerminal } from '../src/routes/pos/__fixtures__/offline-terminal.js'

const sha = (v) => createHash('sha256').update(v).digest('hex')
const root = resolve('.')
const work = mkdtempSync(join(tmpdir(), 'runly-f03b3-events-'))
const sql = readFileSync(resolve('prisma/migrations/20270208000000_edge_commercial_events/migration.sql'), 'utf8')
const checks = []
const ok = (name) => { checks.push(name); console.log(`OK ${name}`) }
let B, edge
try {
  B = await startRealBackend({ products: 5 })
  const db = B.db, A = B.company.id
  // Model diff creates tables but cannot install SQL triggers: exercise the actual additive migration below.
  B.sql('DROP TABLE pos_commerce_event;')
  const stockSql = readFileSync(resolve('prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8')
  B.sql(stockSql.match(/CREATE FUNCTION commerce_balance_projection\(\)[\s\S]*?END \$\$;\s*CREATE TRIGGER commerce_balance_projection[^\n]*/)[0])
  await db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const product = await db.catalogProduct.create({ data: { companyId: A, name: 'Producto eventos', slug: 'event-product', price: '100.00', currency: 'MXN', stock: 20, trackStock: true, productType: 'SIMPLE' } })
  await db.catalogStockBalance.create({ data: { companyId: A, productId: product.id, outletId: B.outletA, scope: 'OUTLET', quantity: 20 } })
  const terminals = await Promise.all(['Uno','Dos'].map((name) => db.posTerminal.create({ data: { companyId: A, outletId: B.outletA, name } })))
  const data = join(work,'edge'), custody = join(work,'custody','root.json')
  runEdgeCli(['init','--data',data,'--custody',custody,'--database',B.databaseUrl,'--company',A,'--outlet',B.outletA,'--name','Eventos'])
  runEdgeCli(['add-admin','--data',data,'--identifier','admin@edge.test','--profile',B.users.admin], 'contrasena-larga-de-lab\n')
  edge = await startEdgeProcess({ dataDir: data, databaseUrl: B.databaseUrl })
  const loaded = await loadEdge({ dataDir: data, prisma: db }), inst = loaded.identity.edgeId, ca = loaded.caCertPem, url = edge.url
  const token = await adminLogin(url,ca,'admin@edge.test','contrasena-larga-de-lab')
  const headers = { authorization: `Bearer ${token}`, 'x-runly-company-id': A }
  const registers = []
  for (const terminal of terminals) {
    await edgeCall(`${url}/edge/terminals/${terminal.id}/series`, { ca, method:'POST',headers,body:{} })
    const d = await provisionDevice({ url,ca,token,companyId:A,outletId:B.outletA,terminalId:terminal.id,users:[{userId:B.users.cashier},{userId:B.users.supervisor}],label:terminal.name })
    const lease = await devicePost({url,ca,path:'/offline-devices/sync/folio-lease',device:d,instanceId:inst,body:{requestId:await B.uuid(),size:200}})
    const row = await db.offlineDevice.findUnique({where:{id:d.deviceId}})
    registers.push({d,row,term:createTerminal({device:{id:d.deviceId,grantSerial:row.grantSerial},privateKey:d.key.privateKey,companyId:A,outletId:B.outletA,terminalId:terminal.id,operatorId:B.users.cashier,series:lease.body.series,lease:lease.body.lease})})
  }
  const [R1,R2] = registers
  const line = {productId:product.id,quantity:'2',unitPrice:'100.00',taxRate:'16',included:true,sku:product.name,name:product.name}
  const service = createOfflineDeviceService({prisma:db,env:{RUNLY_OFFLINE_SIGNING_KEY:loaded.signingPkcs8,RUNLY_OFFLINE_RECOVERY_PUBLIC_KEY:loaded.rootKey.publicKey}})
  const old = createPosCommerceImportService({prisma:db,sign:service.sign,instanceId:service.instanceId,sharedStock:true})
  const historical = [R1.term.open('500.00'),R1.term.sale([line])]
  assert.ok((await old.ingest(R1.row,historical)).every((a)=>a.state==='APPLIED'))
  const before = JSON.stringify(await db.posCommerceInbox.findMany({orderBy:{id:'asc'}}))
  assert.throws(()=>B.sql(sql.replace('CREATE UNIQUE INDEX','SELECT 1/0;\nCREATE UNIQUE INDEX')))
  assert.equal(B.sql("SELECT to_regclass('public.pos_commerce_event') IS NULL").trim(),'t')
  B.sql(sql)
  B.sql("CREATE ROLE anon; CREATE ROLE authenticated; GRANT SELECT ON pos_commerce_event TO anon,authenticated;")
  B.sql(readFileSync(resolve('prisma/migrations/20270209000000_edge_commercial_events_access/migration.sql'),'utf8'))
  assert.equal(B.sql("SELECT relrowsecurity AND NOT has_table_privilege('anon','pos_commerce_event','SELECT') AND NOT has_table_privilege('authenticated','pos_commerce_event','SELECT') FROM pg_class WHERE oid='pos_commerce_event'::regclass").trim(),'t')
  ok('E0 authority evidence has RLS and no public Data API role access')
  assert.equal(JSON.stringify(await db.posCommerceInbox.findMany({orderBy:{id:'asc'}})),before)
  assert.equal(await db.posCommerceEvent.count(),0)
  assert.equal(sql.includes('\r'),false,'new migration has canonical LF bytes')
  ok('E1 additive migration rolls back partial failure, preserves historical payloads/identities/folios and invents no authority')
  const push = async (R,ops) => devicePost({url,ca,path:'/offline-devices/sync/commerce',device:R.d,instanceId:inst,body:{ops}})
  const open2 = R2.term.open('500.00'), sale = R1.term.sale([line])
  assert.ok((await push(R2,[open2])).body.acks.every((a)=>a.state==='APPLIED'))
  assert.equal((await push(R1,[sale])).body.acks[0].state,'APPLIED')
  const refund = R2.term.refund(sale,[{line:0,qty:1}],{approver:B.users.supervisor})
  assert.equal((await push(R2,[refund])).body.acks[0].state,'APPLIED')
  const events = await db.posCommerceEvent.findMany({include:{inbox:true},orderBy:{cursor:'asc'}})
  assert.equal(events.length,3)
  assert.ok(events.every((e)=>e.originEdgeId===inst && e.authorityGeneration===loaded.identity.generation && e.delegationRef===null && e.originKind==='PERMANENT_EDGE'))
  assert.ok(events.some((e)=>e.inbox.opType==='SALE') && events.some((e)=>e.inbox.opType==='REFUND'))
  ok('E2 new sale and cross-register refund carry durable server authority inside their commercial transaction')
  const getPage = async (after='0',limit=1) => edgeCall(`${url}/edge/events?after=${after}&limit=${limit}`,{ca,headers})
  const exported=[]; let cursor='0'
  for (;;) {const p=await getPage(cursor);assert.equal(p.status,200);assert.equal(p.body.data.historicalUnverified,2);if(!p.body.data.items.length)break;exported.push(...p.body.data.items);cursor=p.body.data.nextCursor}
  assert.equal(exported.length,3);assert.equal(new Set(exported.map((e)=>e.eventId)).size,3)
  const key=await service.sign('key-id')
  const trust=await service.trust()
  for(const e of exported){const {integrity,...body}=e;assert.equal(sha(canonicalJson(body)),integrity.hash);assert.ok(await verifyEd25519(Buffer.from(trust.keys.find((k)=>k.kid===key.kid).publicKey,'base64url'),new TextEncoder().encode(`${e.v}|${integrity.hash}`),Buffer.from(integrity.signature.sig,'base64url')))}
  const identities=JSON.stringify(events.map((e)=>({id:e.id,cursor:String(e.cursor),hash:e.integrityHash})))
  await push(R1,[sale]);await push(R2,[refund])
  assert.equal(JSON.stringify((await db.posCommerceEvent.findMany({orderBy:{cursor:'asc'}})).map((e)=>({id:e.id,cursor:String(e.cursor),hash:e.integrityHash}))),identities)
  assert.equal((await getPage('-1')).status,400)
  ok('E3 signed integrity, paged stable order, historical classification and duplicate recovery without new event')
  const forged=R1.term.sale([line]);const {integrity:_i,...body}=forged.payload;body.originEdgeId=await B.uuid();forged.payload={...body,integrity:{alg:'sha256-canonical-json/v1',payloadHash:sha(canonicalJson(body))}}
  const rejection=(await push(R1,[forged])).body.acks[0]
  assert.equal(rejection.reasonCode,'CLIENT_AUTHORITY_METADATA');assert.equal(await db.posCommerceEvent.count(),3)
  ok('E4 client origin/authority metadata rejected even with a correctly sealed payload')
  const atomic=R1.term.sale([line])
  const financial = async()=>JSON.stringify({orders:await db.posOrder.count(),refunds:await db.posRefund.count(),receipts:await db.posReceipt.count(),identities:await db.posCommercialIdentity.count(),cash:await db.posCashMovement.count(),stock:await db.catalogStockBalance.findMany(),events:await db.posCommerceEvent.count()})
  const baseline=await financial()
  B.sql("CREATE FUNCTION fail_edge_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'EVENT_WRITE_FAILURE'; END $$; CREATE TRIGGER fail_edge_event BEFORE INSERT ON pos_commerce_event FOR EACH ROW EXECUTE FUNCTION fail_edge_event();")
  assert.equal((await push(R1,[atomic])).status,500)
  assert.equal(await financial(),baseline)
  B.sql('DROP TRIGGER fail_edge_event ON pos_commerce_event; DROP FUNCTION fail_edge_event();')
  assert.equal((await push(R1,[atomic])).body.acks[0].state,'APPLIED')
  assert.equal(await db.posCommerceEvent.count(),4)
  const refundAtomic=R2.term.refund(sale,[{line:0,qty:1}],{approver:B.users.supervisor})
  const refundBaseline=await financial()
  B.sql("CREATE FUNCTION fail_edge_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'EVENT_WRITE_FAILURE'; END $$; CREATE TRIGGER fail_edge_event BEFORE INSERT ON pos_commerce_event FOR EACH ROW EXECUTE FUNCTION fail_edge_event();")
  assert.equal((await push(R2,[refundAtomic])).status,500);assert.equal(await financial(),refundBaseline)
  B.sql('DROP TRIGGER fail_edge_event ON pos_commerce_event; DROP FUNCTION fail_edge_event();')
  assert.equal((await push(R2,[refundAtomic])).body.acks[0].state,'APPLIED')
  assert.equal(await db.posCommerceEvent.count(),5)
  ok('E5 event write failures roll back both sale and refund money, stock, identities, folios and receipts; same identities retry once')
  const central=await generateKeyPair(), kid='delegation-lab', now=Date.now()
  const sign=signerFor(central.privateKey)
  const delegation={centralInstanceId:await B.uuid(),edgeId:inst,edgeKey:rawPublicKey(privateKeyFromPkcs8(loaded.signingPkcs8)),companyId:A,outletId:B.outletA,generation:7,resources:{sales:['consolidate'],cashSessions:['consolidate'],refunds:['consolidate'],inventory:['consume']},notBefore:now-10000,notAfter:now+600000}
  const delegationToken=await signDelegation(delegation,{kid,sign})
  const app=createEdgeApp({prisma:db,edge:{...loaded,identity:{...loaded.identity,mode:'HYBRID'},delegation,delegationToken,centralTrust:{instanceId:delegation.centralInstanceId,keys:[{kid,publicKey:central.publicKey}]}}}).app
  const delegated=R1.term.sale([line]), raw=Buffer.from(JSON.stringify({ops:[delegated]})), at=Date.now()
  const proof=b64urlEncode(await signerFor(R1.d.key.privateKey)(new TextEncoder().encode(`runly.sync/v1|${inst}|${R1.d.deviceId}|${at}|${sha(raw)}`)))
  const response=await app.request('/offline-devices/sync/commerce',{method:'POST',headers:{'content-type':'application/json','x-runly-device':R1.d.deviceId,'x-runly-timestamp':String(at),'x-runly-proof':proof},body:raw})
  assert.equal((await response.json()).acks[0].state,'APPLIED')
  const de=await db.posCommerceEvent.findFirst({where:{inbox:{opId:delegated.opId}}})
  assert.equal(de.originKind,'DELEGATED_EDGE');assert.equal(de.authorityGeneration,7);assert.equal(de.delegationRef,sha(delegationToken))
  ok('E6 synthetic signed delegation is verified locally and its real generation/token identity are retained')
  const config=join(work,'prisma.config.mjs')
  writeFileSync(config,`export default { schema: ${JSON.stringify(resolve('prisma/schema.prisma'))}, datasource: { url: ${JSON.stringify(B.databaseUrl)} } };`)
  execFileSync(process.execPath,[resolve('node_modules/prisma/build/index.js'),'migrate','diff','--from-config-datasource','--to-schema',resolve('prisma/schema.prisma'),'--exit-code','--config',config],{cwd:root,stdio:'pipe'})
  ok('E7 real migration has no Prisma schema drift; metadata projection keeps one snapshot in the inbox')
  console.log(`RESULT PASS (${checks.length} scenarios)`)
} finally {
  await edge?.stop()
  await B?.stop()
  rmSync(work,{recursive:true,force:true})
}
