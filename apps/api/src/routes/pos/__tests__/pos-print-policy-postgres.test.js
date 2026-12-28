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
describe('R08: mandatory printing policy, obligations and exceptions',{skip:!url},()=>{
  let db,peer;let sequence=0;
  const key=()=>`r08-${Date.now()}-${++sequence}`;
  const uuid=async()=>(await db.$queryRaw`SELECT uuidv7()::text AS id`)[0].id;
  const grants='pos.caja.operate,pos.caja.close,pos.orders.cancel,pos.refunds.create,pos.sales.cancel,pos.settings.manage,pos.receipts.reprint';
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

  const policyBody=(scope,extra={})=>({scope,mandatorySale:true,mandatoryCancellation:false,mandatoryRefund:false,copies:1,...extra});
  const pending=async(f,api=f.client)=>(await api.commerce.printObligations({outletId:f.outlet.id,terminalId:f.terminal.id},'token')).data.pending;
  const sale=async(f)=>{const o=await order(f,{quantity:'1'});const paid=(await pay(f,o)).data;return{o,paid};};

  it('has nothing mandatory by default and requires the settings permission to change the policy',async()=>{
    const f=await fixture({initial:3}),{paid}=await sale(f);
    assert.deepEqual(await pending(f),[]);
    const cashier=client(f,f.app,{'X-Test-Permissions':'pos.caja.operate'});
    await assert.rejects(cashier.commerce.savePrintPolicy(policyBody('COMPANY'),'token',options()),{code:'FORBIDDEN'});
    await f.client.commerce.savePrintPolicy(policyBody('COMPANY'),'token',options());
    assert.deepEqual(await pending(f),[],'what was sold before the rule is not asked for');
    const later=(await sale(f)).paid;assert.notEqual(later.receiptId,paid.receiptId);
    const owed=async()=>(await pending(f)).map((p)=>[p.receiptId,p.state,p.kind]);
    assert.deepEqual(await owed(),[[later.receiptId,'PENDING','SALE']]);
    await f.client.commerce.savePrintPolicy(policyBody('COMPANY',{primaryPrinter:'Otra'}),'token',options());
    await f.client.commerce.savePrintPolicy(policyBody('TERMINAL',{terminalId:f.terminal.id}),'token',options());
    assert.deepEqual(await owed(),[[later.receiptId,'PENDING','SALE']],'editing a rule, or a more specific one, keeps what is owed');
    await db.posPrintPolicy.updateMany({where:{companyId:f.company.id},data:{mandatorySince:{}}});
    assert.equal((await pending(f)).length,2,'a rule from before the date existed keeps counting the shift');
  });

  it('applies terminal over outlet over company and keeps the obligation derived from the receipt (no job needed to track it)',async()=>{
    const f=await fixture({initial:3});
    await f.client.commerce.savePrintPolicy(policyBody('COMPANY'),'token',options());
    await sale(f);assert.equal((await pending(f)).length,1);
    await f.client.commerce.savePrintPolicy(policyBody('OUTLET',{outletId:f.outlet.id,mandatorySale:false}),'token',options());
    assert.deepEqual(await pending(f),[]);
    const terminalPolicy=await f.client.commerce.savePrintPolicy(policyBody('TERMINAL',{terminalId:f.terminal.id,copies:2,primaryPrinter:'Epson TM-T20',fallbackPrinter:'Star TSP143'}),'token',options());
    const {paid}=await sale(f);
    await f.client.commerce.savePrintPolicy(policyBody('TERMINAL',{terminalId:f.terminal.id,copies:2,primaryPrinter:'Epson TM-T20',fallbackPrinter:'Star TSP143'}),'token',options());
    assert.equal(await db.posPrintPolicy.count({where:{companyId:f.company.id,scope:'TERMINAL'}}),1);
    const list=(await f.client.commerce.printPolicy('token')).data;assert.equal(list.data.length,3);
    const obligations=(await f.client.commerce.printObligations({outletId:f.outlet.id,terminalId:f.terminal.id},'token')).data;
    assert.equal(obligations.policy.source,'TERMINAL');assert.equal(obligations.policy.copies,2);assert.equal(obligations.policy.primaryPrinter,'Epson TM-T20');
    assert.equal(obligations.pending[0].receiptId,paid.receiptId);assert.equal(terminalPolicy.data.copies,2);
  });

  it('tracks job states honestly: queued stays pending, a failure keeps the sale and the obligation, copies are counted from submitted jobs',async()=>{
    const f=await fixture({initial:3});
    await f.client.commerce.savePrintPolicy(policyBody('COMPANY',{copies:2}),'token',options());
    const {o,paid}=await sale(f);
    const job1=(await f.client.commerce.createPrintJob(paid.receiptId,{transport:'BLUETOOTH'},'token',options())).data;
    assert.equal((await pending(f))[0].state,'QUEUED');
    await f.client.commerce.finishPrintJob(job1.jobId,{status:'FAILED',errorCode:'PRINTER_ABSENT'},'token',options());
    const failed=(await pending(f))[0];assert.equal(failed.state,'FAILED');assert.equal(failed.errorCode,'PRINTER_ABSENT');
    assert.equal((await db.posOrder.findUnique({where:{id:o.id}})).status,'PAID');assert.equal(await db.posPayment.count({where:{orderId:o.id}}),1);
    const job2=(await f.client.commerce.createPrintJob(paid.receiptId,{transport:'BLUETOOTH',reason:'Reintento'},'token',options())).data;
    await f.client.commerce.finishPrintJob(job2.jobId,{status:'SUBMITTED'},'token',options());
    const one=(await pending(f))[0];assert.equal(one.submitted,1);assert.equal(one.required,2);
    const job3=(await f.client.commerce.createPrintJob(paid.receiptId,{transport:'BLUETOOTH',reason:'Segundo ejemplar'},'token',options())).data;
    await f.client.commerce.finishPrintJob(job3.jobId,{status:'SUBMITTED'},'token',options());
    assert.deepEqual(await pending(f),[]);
  });

  it('closes an obligation only with an authorised, audited, idempotent exception; cancellations and refunds are tracked by their own flags',async()=>{
    const f=await fixture({initial:6});
    await f.client.commerce.savePrintPolicy(policyBody('COMPANY',{mandatoryCancellation:true}),'token',options());
    const {o,paid}=await sale(f);
    const attempt=options();
    await assert.rejects(f.client.commerce.createPrintException(paid.receiptId,{reason:'Sin papel en la sucursal'},'token',attempt),{code:'FORBIDDEN'});
    const supervisor=client(f,f.app,{'X-Test-Permissions':`${grants},pos.print.exception`});
    await assert.rejects(supervisor.commerce.createPrintException(paid.receiptId,{reason:'x'},'token',options()));
    const a=await supervisor.commerce.createPrintException(paid.receiptId,{reason:'Sin papel en la sucursal'},'token',attempt);
    assert.deepEqual(await supervisor.commerce.createPrintException(paid.receiptId,{reason:'Sin papel en la sucursal'},'token',attempt),a);
    assert.equal(await db.posPrintException.count({where:{receiptId:paid.receiptId}}),1);
    assert.ok(await db.auditLog.count({where:{action:'pos.print.exception',entityId:a.data.id}})>=1);
    assert.deepEqual(await pending(f),[]);
    const cancelled=await f.client.commerce.cancelSale(o.id,{expectedVersion:paid.order.version,sessionId:f.session.id,reason:'Error de captura'},'token',options());
    const now=await pending(f);assert.deepEqual(now.map((p)=>[p.receiptId,p.kind]),[[cancelled.data.receiptId,'CANCELLATION']]);
  });
});
