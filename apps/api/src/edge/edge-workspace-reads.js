import { OfflineDeviceError } from '../services/offline-device-service.js'
import { createCatalogSellablesService } from '../routes/catalog/catalog-sellables-service.js'

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const bad=()=>{throw new OfflineDeviceError('Consulta o cursor inválido.',400,'BAD_CURSOR')}
const size=(f)=>{const n=Number(f.limit??50);if(!Number.isInteger(n)||n<1||n>200)bad();return n}
function cursor(raw){if(!raw)return null;try{const c=JSON.parse(raw);if(!UUID.test(c.id)||!Number.isFinite(Date.parse(c.at)))bad();return{id:c.id,at:new Date(c.at)}}catch{bad()}}
const whereScope=(s)=>({companyId:s.companyId,outletId:s.outletId,...(s.terminalId?{terminalId:s.terminalId}:{})})
const next=(rows,n,at)=>rows.length>n?JSON.stringify({id:rows[n-1].id,at:rows[n-1][at]}):null

export function createEdgeWorkspaceReads({prisma}){
  const catalog=createCatalogSellablesService({prisma,supabaseAdmin:null})
  async function inventory(scope,f={}){
    const n=size(f),after=f.after||null,search=String(f.search??'').trim();if((after&&!UUID.test(after))||search.length>100)bad()
    const pattern=`%${search.replace(/[\\%_]/g,'\\$&')}%`
    const ids=await prisma.$queryRaw`SELECT b.id::text AS id FROM catalog_stock_balance b
      JOIN catalog_product p ON p.id=b.product_id AND p.company_id=b.company_id
      LEFT JOIN catalog_product_variant v ON v.id=b.variant_id AND v.company_id=b.company_id
      WHERE b.company_id=${scope.companyId}::uuid AND b.outlet_id=${scope.outletId}::uuid
      AND (${after}::uuid IS NULL OR b.id>${after}::uuid)
      AND (${search}='' OR p.name ILIKE ${pattern} OR COALESCE(v.sku,p.sku,'') ILIKE ${pattern} OR COALESCE(v.barcode,p.barcode,'') ILIKE ${pattern})
      ORDER BY b.id LIMIT ${n+1}`
    const rows=await prisma.catalogStockBalance.findMany({where:{id:{in:ids.slice(0,n).map((r)=>r.id)}},orderBy:{id:'asc'}})
    const products=rows.length?await catalog.project(scope.companyId,scope.outletId,[...new Set(rows.map((r)=>r.productId))]):{products:[]}
    const by=new Map(products.products.flatMap((p)=>p.rows).map((r)=>[r.id,r]))
    return{outletId:scope.outletId,items:rows.map((r)=>{const p=by.get(r.variantId??r.productId);return{id:r.id,productId:r.productId,variantId:r.variantId,name:p?.name??'Producto no disponible',variantLabel:p?.variantLabel??null,sku:p?.sku??null,barcode:p?.barcode??null,onHand:r.quantity,reserved:0,sellable:r.quantity,available:Boolean(p?.available&&r.quantity>0),status:p?.available?'AVAILABLE':p?.unavailableReason??'UNAVAILABLE',updatedAt:r.updatedAt}}),nextAfter:ids.length>n?rows.at(-1)?.id:null,serverTime:Date.now()}
  }
  async function sales(scope,f={}){
    const n=size(f),c=cursor(f.after),search=String(f.search??'').trim();if(search.length>100)bad()
    const before=f.before?new Date(f.before):null;if(before&&!Number.isFinite(+before))bad()
    if(f.operatorId&&!UUID.test(f.operatorId))bad()
    const where={...whereScope(scope),status:{in:['PAID','REFUNDED']},...(search?{receipts:{some:{kind:'SALE',folioText:{contains:search,mode:'insensitive'}}}}:{}),...(f.operatorId?{createdById:f.operatorId}:{}),
      ...(c?{OR:[{paidAt:{lt:c.at}},{paidAt:c.at,id:{lt:c.id}}]}:before?{paidAt:{lt:before}}:{})}
    const rows=await prisma.posOrder.findMany({where,orderBy:[{paidAt:'desc'},{id:'desc'}],take:n+1,include:{receipts:{select:{kind:true,folioText:true}}}})
    return{items:rows.slice(0,n).map((o)=>({saleId:o.id,terminalId:o.terminalId,operatorId:o.createdById,sessionId:o.sessionId,status:o.status,currency:o.currency,paidAt:o.paidAt,total:String(o.totalAmount),paid:String(o.paidAmount),refunded:String(o.refundedAmount),refundAuthority:o.refundAuthority,folio:o.receipts.find((r)=>r.kind==='SALE')?.folioText??null})),nextAfter:next(rows,n,'paidAt'),nextBefore:rows.slice(0,n).at(-1)?.paidAt??null,serverTime:Date.now()}
  }
  async function sessions(scope,f={}){
    const n=size(f),c=cursor(f.after)
    const rows=await prisma.posSession.findMany({where:{...whereScope(scope),...(c?{OR:[{openedAt:{lt:c.at}},{openedAt:c.at,id:{lt:c.id}}]}:{})},orderBy:[{openedAt:'desc'},{id:'desc'}],take:n+1})
    return{items:rows.slice(0,n).map((s)=>({sessionId:s.id,terminalId:s.terminalId,operatorId:s.openedById,status:s.status,openedAt:s.openedAt,closedAt:s.closedAt,currency:s.currency,opening:String(s.openingCashAmount),expected:s.expectedCashAmount==null?null:String(s.expectedCashAmount),counted:s.countedCashAmount==null?null:String(s.countedCashAmount),difference:s.differenceAmount==null?null:String(s.differenceAmount)})),nextAfter:next(rows,n,'openedAt'),serverTime:Date.now()}
  }
  async function session(scope,id,f={}){
    if(!UUID.test(id??''))bad()
    const n=size(f),c=cursor(f.after)
    const s=await prisma.posSession.findFirst({where:{...whereScope(scope),id},include:{cashMovements:{where:c?{OR:[{createdAt:{gt:c.at}},{createdAt:c.at,id:{gt:c.id}}]}:{},orderBy:[{createdAt:'asc'},{id:'asc'}],take:n+1}}})
    if(!s)throw new OfflineDeviceError('Sesión no encontrada.',404,'NOT_FOUND')
    const close=await prisma.posCommerceInbox.findFirst({where:{companyId:scope.companyId,entityId:id,opType:'CASH_SESSION_CLOSE',state:'APPLIED'},select:{payload:true}})
    return{sessionId:s.id,terminalId:s.terminalId,status:s.status,opening:String(s.openingCashAmount),currency:s.currency,movements:s.cashMovements.slice(0,n).map((m)=>({id:m.id,kind:m.kind,amount:String(m.amount),reason:m.reason,at:m.createdAt,operatorId:m.createdById})),nextAfter:next(s.cashMovements,n,'createdAt'),close:close?.payload??null,serverTime:Date.now()}
  }
  async function refunds(scope,f={}){
    const n=size(f),c=cursor(f.after)
    const rows=await prisma.posRefund.findMany({where:{companyId:scope.companyId,order:{outletId:scope.outletId},...(c?{OR:[{createdAt:{lt:c.at}},{createdAt:c.at,id:{lt:c.id}}]}:{})},orderBy:[{createdAt:'desc'},{id:'desc'}],take:n+1,include:{order:{select:{terminalId:true,receipts:{where:{kind:'SALE'},select:{folioText:true}}}}}})
    const sessions=await prisma.posSession.findMany({where:{companyId:scope.companyId,outletId:scope.outletId,id:{in:rows.slice(0,n).map((r)=>r.sessionId)}},select:{id:true,terminalId:true}})
    const by=new Map(sessions.map((s)=>[s.id,s.terminalId]))
    return{items:rows.slice(0,n).map((r)=>({refundId:r.id,saleId:r.orderId,saleFolio:r.order.receipts[0]?.folioText??null,folio:r.folioText,originTerminalId:r.order.terminalId,terminalId:by.get(r.sessionId),amount:String(r.amount),currency:r.currency,reason:r.reason,operatorId:r.createdById,approvedBy:r.authorizedById,at:r.createdAt})),nextAfter:next(rows,n,'createdAt')}
  }
  async function sale(scope,id){
    if(!UUID.test(id??''))bad()
    const o=await prisma.posOrder.findFirst({where:{...whereScope(scope),id},include:{receipts:{where:{kind:{in:['SALE','REFUND']}},select:{kind:true,folioText:true,payload:true}},lines:true}})
    if(!o)throw new OfflineDeviceError('Venta no encontrada.',404,'NOT_FOUND')
    return{saleId:o.id,terminalId:o.terminalId,status:o.status,total:String(o.totalAmount),refunded:String(o.refundedAmount),currency:o.currency,original:o.receipts.find((r)=>r.kind==='SALE')?.payload?.deviceReceipt??null,refunds:o.receipts.filter((r)=>r.kind==='REFUND').map((r)=>({folio:r.folioText,receipt:r.payload?.deviceReceipt})),lines:o.lines.map((l)=>({lineId:l.sourceLineId,name:l.productName,sku:l.sku,quantity:String(l.quantity),returned:String(l.returnedQuantity),total:String(l.totalAmount),tax:String(l.taxAmount),discount:String(l.discountAmount)}))}
  }
  return{inventory,sales,sessions,session,refunds,sale}
}
