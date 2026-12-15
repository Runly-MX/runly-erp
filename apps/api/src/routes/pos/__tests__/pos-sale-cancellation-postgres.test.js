import {before,after,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {PrismaClient} from '@prisma/client';
import {PrismaPg} from '@prisma/adapter-pg';
import {Hono} from 'hono';
import {createPosRouter} from '../pos-routes.js';
import {createCatalogRouter} from '../../catalog/index.js';
import {createRunlyClient} from '../../../../../../packages/sdk/src/index.js';
import {createPosReceiptService} from '../pos-receipt-service.js';

const url=process.env.RUNLY_COMMERCE_TEST_DATABASE_URL;
if(url&&(!['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname)||new URL(url).pathname!=='/commerce_test'))throw new Error('Usa commerce_test local desechable.');
describe('R06: commercial cancellation of a confirmed sale',{skip:!url},()=>{
  let db,peer;let sequence=0;
  const key=()=>`r06-${Date.now()}-${++sequence}`;
  const uuid=async()=>(await db.$queryRaw`SELECT uuidv7()::text AS id`)[0].id;
  const grants='pos.caja.operate,pos.caja.close,pos.orders.cancel,pos.refunds.create,pos.sales.cancel,pos.receipts.reprint';
  before(()=>{db=new PrismaClient({adapter:new PrismaPg({connectionString:url})});peer=new PrismaClient({adapter:new PrismaPg({connectionString:url})});});
  after(async()=>{await db?.$disconnect();await peer?.$disconnect();});
  function router(f,prisma=db){
    const app=new Hono();app.use('*',async(c,next)=>{
      const set=new Set((c.req.header('X-Test-Permissions')??grants).split(','));
      c.set('companyId',c.req.header('X-Test-Company')??f.company.id);c.set('userId',c.req.header('X-Test-Actor')??f.actor.id);c.set('userContext',{isAdmin:false,permissionSet:set});return next();
    });
    const any=(keys)=>async(c,next)=>{if(!keys.some((k)=>c.get('userContext').permissionSet.has(k)))return c.json({error:'Sin permiso'},403);return next();};
    const deps={prisma,requirePermission:(k)=>any([k]),requireAnyPermission:any};
    app.route('',createCatalogRouter(deps));app.route('',createPosRouter(deps));return app;
  }
  function client(f,app=router(f),extra={},drop){
    return createRunlyClient({baseUrl:'https://example.test',getActiveCompanyId:()=>f.company.id,fetch:async(url,options)=>{
      const response=await app.request(new URL(url).pathname+new URL(url).search,{...options,headers:{...options.headers,...extra}});
      if(drop?.(new URL(url).pathname,options,response))throw new TypeError('Response lost after commit');
      return response;
    }});
  }
  async function fixture({initial=2,variable=false}={}){
    const company=await db.company.create({data:{id:await uuid(),name:'Retail test',slug:key()}});
    const actor=await db.userProfile.create({data:{id:await uuid(),authUserId:await uuid(),displayName:'Caja test',email:`${key()}@example.test`}});
    await db.posSettings.create({data:{companyId:company.id,currency:'MXN',defaultTaxRate:0,pricesIncludeTax:false}});
    const outlet=await db.posOutlet.create({data:{companyId:company.id,name:'Centro',mode:'RETAIL'}});
    const terminal=await db.posTerminal.create({data:{companyId:company.id,outletId:outlet.id,name:'Caja 1'}});
    const cash=await db.posPaymentMethod.create({data:{companyId:company.id,name:'Efectivo',code:'cash',kind:'CASH'}});
    const product=await db.catalogProduct.create({data:{id:await uuid(),companyId:company.id,name:'Articulo <script>alert(1)</script>\u001b',slug:'articulo',price:100,currency:'MXN',barcode:'000101',trackStock:true,stock:variable?0:initial,productType:variable?'VARIABLE':'SIMPLE'}});
    const f={company,actor,outlet,terminal,cash,product};f.app=router(f);f.client=client(f,f.app);
    const current=await f.client.commerce.currentSession({outletId:outlet.id,terminalId:terminal.id},'token');assert.equal(current.data,null);
    f.session=(await f.client.commerce.openSession({outletId:outlet.id,terminalId:terminal.id,openingCashAmount:'0.00'},'token',{idempotencyKey:key()})).data;
    if(!variable&&initial>0)await f.app.request(`/catalog/products/${product.id}/stock-allocations`,{method:'POST',headers:{'Content-Type':'application/json','X-Test-Permissions':'catalog.inventory.adjust','Idempotency-Key':key()},body:JSON.stringify({outletId:outlet.id,quantity:initial,reason:'Asignación fixture'})}).then(async(r)=>assert.equal(r.status,200,JSON.stringify(await r.json())));
    return f;
  }
  const options=()=>({idempotencyKey:key()});
  async function order(f,{quantity='1',variantId,terminal=f.terminal,session=f.session,api=f.client}={}){
    let o=(await api.commerce.createOrder({outletId:f.outlet.id,terminalId:terminal.id,sessionId:session.id,experience:'RETAIL',fulfillmentType:'TAKEAWAY'},'token',options())).data;
    return (await api.commerce.addLine(o.id,{expectedVersion:o.version,productId:f.product.id,variantId,quantity},'token',options())).data;
  }
  const pay=(f,o,api=f.client,attempt=options(),extra={})=>api.commerce.addPayment(o.id,{expectedVersion:o.version,paymentMethodId:f.cash.id,sessionId:f.session.id,amount:o.remainingAmount,tenderedAmount:o.remainingAmount,...extra},'token',attempt);

  const cancelBody=(f,o,extra={})=>({expectedVersion:o.version,sessionId:f.session.id,reason:'Cliente se arrepintió',...extra});
  const sale=async(f,quantity='2')=>{const o=await order(f,{quantity});const paid=(await pay(f,o)).data;return{o,paid};};

  it('cancels a confirmed cash sale keeping the original folio, compensating cash and stock once, idempotently and without touching the sale',async()=>{
    const f=await fixture({initial:5}),{o,paid}=await sale(f);
    const stockBefore=Number((await db.catalogProduct.findUnique({where:{id:f.product.id}})).stock);
    const original=(await f.client.commerce.getReceipt(paid.receiptId,'token')).data;
    const body=cancelBody(f,paid.order),attempt=options();
    const a=await f.client.commerce.cancelSale(o.id,body,'token',attempt);
    const again=await f.client.commerce.cancelSale(o.id,body,'token',attempt);assert.deepEqual(again,a);
    assert.equal(a.data.cancellation.reason,'Cliente se arrepintió');
    assert.equal(Number((await db.catalogProduct.findUnique({where:{id:f.product.id}})).stock),stockBefore+2);
    assert.equal(await db.posSaleCancellation.count({where:{orderId:o.id}}),1);assert.equal(await db.posRefund.count({where:{orderId:o.id}}),1);
    assert.deepEqual((await f.client.commerce.getReceipt(paid.receiptId,'token')).data,original);
    const doc=(await f.client.commerce.getReceipt(a.data.receiptId,'token')).data;
    assert.equal(doc.document.kind,'CANCELLATION');assert.equal(doc.document.totals.totalAmount,'200.00');assert.equal(doc.document.cancellation.reason,'Cliente se arrepintió');
    const rows=await db.posReceipt.findMany({where:{orderId:o.id},orderBy:{receiptNumber:'asc'}});
    assert.equal(rows.length,2);assert.equal(rows[1].kind,'CANCELLATION');assert.equal(rows[1].folioText,rows[0].folioText);assert.equal(rows[1].sourceReceiptId,rows[0].id);
    assert.equal((await f.client.commerce.expectedCash(f.session.id,'token')).data.expectedCashAmount,'0.00');
    const cancelled=(await f.client.commerce.getOrder(o.id,'token')).data;assert.equal(cancelled.cancellation.reason,'Cliente se arrepintió');assert.equal(cancelled.lines.length,1);assert.equal(cancelled.paidAmount,'200.00');
    assert.ok(await db.auditLog.count({where:{action:'pos.sale.cancel',entityId:cancelled.cancellation.id}})>=1);
    const job=(await f.client.commerce.createPrintJob(a.data.receiptId,{transport:'BLUETOOTH'},'token',options())).data;
    const text=Buffer.from(job.payload.dataBase64,'base64').toString('ascii');
    assert.match(text,/VENTA CANCELADA/);assert.match(text,/\*\*\* CANCELADO \*\*\*/);assert.ok(text.includes(rows[0].folioText??`#${rows[0].receiptNumber}`));assert.match(text,/Cliente se arrepinti/);
    const reprint=(await f.client.commerce.createPrintJob(a.data.receiptId,{transport:'BLUETOOTH',reason:'Copia solicitada'},'token',options())).data;
    assert.equal(reprint.copy,true);assert.match(Buffer.from(reprint.payload.dataBase64,'base64').toString('ascii'),/COPIA/);
    // R08: reading a receipt is not enough to print a new copy; the permission is its own.
    const reader=client(f,f.app,{'X-Test-Permissions':'pos.caja.operate,pos.orders.read'});
    await assert.rejects(reader.commerce.createPrintJob(a.data.receiptId,{transport:'BLUETOOTH',reason:'Otra copia'},'token',options()),{code:'FORBIDDEN'});
    assert.equal(await db.posPrintJob.count({where:{receiptId:a.data.receiptId}}),2,'the refused reprint created no job');
  });

  it('refuses a second cancellation, concurrent attempts leave exactly one, and a sale with a prior refund keeps the refund flow',async()=>{
    const f=await fixture({initial:6}),{o,paid}=await sale(f);
    const peerApi=client(f,router(f,peer));
    const results=await Promise.allSettled([f.client.commerce.cancelSale(o.id,cancelBody(f,paid.order),'token',options()),peerApi.commerce.cancelSale(o.id,cancelBody(f,paid.order),'token',options())]);
    assert.equal(results.filter((r)=>r.status==='fulfilled').length,1);
    assert.equal(await db.posSaleCancellation.count({where:{orderId:o.id}}),1);assert.equal(await db.posRefund.count({where:{orderId:o.id}}),1);
    const fresh=(await f.client.commerce.getOrder(o.id,'token')).data;
    await assert.rejects(f.client.commerce.cancelSale(o.id,cancelBody(f,fresh),'token',options()),{code:'ALREADY_CANCELLED'});
    const second=await sale(f,'1');
    const input={expectedVersion:second.paid.order.version,lines:[{orderLineId:second.o.lines[0].id,quantity:'1',restock:true}]};
    const quote=(await f.client.commerce.refundPreview(second.o.id,input,'token')).data;
    const refunded=await f.client.commerce.refund(second.o.id,{...input,sessionId:f.session.id,reason:'Regreso',payments:quote.payments.map(({paymentId,amount})=>({paymentId,amount}))},'token',options());
    await assert.rejects(f.client.commerce.cancelSale(second.o.id,cancelBody(f,refunded.data.order),'token',options()),(e)=>['CANCEL_AFTER_REFUND','INVALID_TRANSITION'].includes(e.code));
    assert.equal(await db.posSaleCancellation.count({where:{orderId:second.o.id}}),0);
  });

  it('requires the cancel permission, rejects another company, and an open (unpaid) order is not cancelled this way',async()=>{
    const f=await fixture({initial:4}),{o,paid}=await sale(f);
    const cashier=client(f,f.app,{'X-Test-Permissions':'pos.caja.operate,pos.refunds.create'});
    await assert.rejects(cashier.commerce.cancelSale(o.id,cancelBody(f,paid.order),'token',options()),{code:'FORBIDDEN'});
    const other=await db.company.create({data:{id:await uuid(),name:'Otra',slug:key()}});
    await assert.rejects(client(f,f.app,{'X-Test-Company':other.id}).commerce.cancelSale(o.id,cancelBody(f,paid.order),'token',options()),(e)=>['NOT_FOUND','FORBIDDEN'].includes(e.code));
    const open=await order(f);
    await assert.rejects(f.client.commerce.cancelSale(open.id,cancelBody(f,open),'token',options()),{code:'INVALID_TRANSITION'});
    assert.equal(await db.posSaleCancellation.count({where:{companyId:f.company.id}}),0);
  });

  it('compensates in the OPEN register when the original session is closed, never reopening the closed cut',async()=>{
    const f=await fixture({initial:5}),{o,paid}=await sale(f,'1');
    const old=f.session;
    await f.client.commerce.closeSession(old.id,{countedCashAmount:'100.00'},'token',options());
    const next=(await f.client.commerce.openSession({outletId:f.outlet.id,terminalId:f.terminal.id,openingCashAmount:'50.00'},'token',{idempotencyKey:key()})).data;
    const a=await f.client.commerce.cancelSale(o.id,{expectedVersion:paid.order.version,sessionId:next.id,reason:'Cierre ya hecho'},'token',options());
    assert.equal(a.data.cancellation.reason,'Cierre ya hecho');
    assert.equal(await db.posCashMovement.count({where:{sessionId:old.id,kind:'REFUND_OUT'}}),0);
    assert.equal(await db.posCashMovement.count({where:{sessionId:next.id,kind:'REFUND_OUT'}}),1);
    assert.equal((await db.posSession.findUnique({where:{id:old.id}})).status,'CLOSED');
  });
});
