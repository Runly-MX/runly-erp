import {layoutReceipt,modelFromServerDocument,receiptHtml,receiptText} from '@runly/local-identity';
import {amount,decimal,fail,json,sum} from './pos-contracts.js';
import {profileFields} from './pos-receipt-profile-service.js';

export function createPosReceiptDocuments() {
  function project(receipt, metadata={}) {
    const snapshot=receipt.payload,order=snapshot?.order??(snapshot?.id===receipt.orderId?snapshot:null);
    if(!order?.lines || !order.payments || !['SALE','REFUND','REPRINT','CANCELLATION'].includes(receipt.kind))return null;
    if(receipt.orderId&&order.id!==receipt.orderId)return null;
    if(!['REFUND','CANCELLATION'].includes(receipt.kind)&&!['PAID','REFUNDED'].includes(order.status))return null;
    const refund=snapshot.refund;
    if(['REFUND','CANCELLATION'].includes(receipt.kind)&&!refund?.lines)return null;
    const line=(l,returned)=>({orderLineId:l.id,productId:l.productId,variantId:l.variantId??null,
      name:l.productName,variantLabel:l.variantLabel??null,sku:l.sku??null,
      quantity:decimal(returned?.quantity??l.quantity).toFixed(3),unitPrice:amount(l.unitPrice),discountAmount:returned?null:amount(l.discountAmount??0),
      subtotalAmount:returned?amount(decimal(returned.amount).minus(returned.taxAmount)):amount(decimal(l.totalAmount).minus(l.taxAmount)),
      taxAmount:amount(returned?.taxAmount??l.taxAmount),totalAmount:amount(returned?.amount??l.totalAmount)});
    const lines=refund?refund.lines.map((r)=>{const l=order.lines.find((l)=>l.id===r.orderLineId);return l?line(l,r):null;}):order.lines.filter((l)=>!l.voided).map((l)=>line(l));
    if(lines.some((l)=>!l))return null;
    const methods=snapshot.paymentMethods??[];
    const captures=refund?refund.payments:order.payments.filter((p)=>p.status==='CAPTURED');
    const payments=captures.map((p)=>{
      const original=refund?order.payments.find((o)=>o.id===p.paymentId):p;
      const method=methods.find((m)=>m.id===original?.paymentMethodId)??original?.paymentMethod;
      return{paymentId:original?.id??p.paymentId,paymentMethodId:original?.paymentMethodId??null,name:method?.name??null,kind:method?.kind??'UNKNOWN',
        amount:amount(p.amount),tenderedAmount:refund?null:original?.tenderedAmount==null?null:amount(original.tenderedAmount),
        changeAmount:refund?null:original?.changeAmount==null?null:amount(original.changeAmount),reference:p.reference??original?.reference??null};
    });
    return json({schemaVersion:1,kind:receipt.kind==='REPRINT'?'SALE':receipt.kind,copy:receipt.kind==='REPRINT',header:{companyId:receipt.companyId,companyName:metadata.companyName??null,
      outletId:order.outletId,outletName:metadata.outletName??null,terminalId:metadata.terminalId??order.terminalId??null,terminalName:metadata.terminalName??null,
      receiptNumber:receipt.receiptNumber,originalReceiptNumber:snapshot.originalReceiptNumber??null,orderId:order.id,orderNumber:order.orderNumber,currency:order.currency??null,issuedAt:receipt.createdAt,...(metadata.timezone?{timezone:metadata.timezone}:{})},
      lines,payments,refundId:refund?.id??null,cancellation:receipt.kind==='CANCELLATION'?{reason:snapshot.reason??refund?.reason??null}:null,
      totals:{subtotalAmount:refund?amount(lines.length?sum(lines,'subtotalAmount'):refund.amount):amount(order.subtotalAmount),taxAmount:refund?amount(sum(lines,'taxAmount')):amount(order.taxAmount),
        totalAmount:refund?amount(refund.amount):amount(order.totalAmount),capturedAmount:amount(order.paidAmount),refundedAmount:amount(order.refundedAmount??0),
        netPaidAmount:amount(decimal(order.paidAmount).minus(order.refundedAmount??0)),
        tenderedAmount:!refund&&payments.every((p)=>p.tenderedAmount!==null)?amount(sum(payments,'tenderedAmount')):null,
        changeAmount:!refund&&payments.every((p)=>p.changeAmount!==null)?amount(sum(payments,'changeAmount')):null},
      notice:'Comprobante comercial. No es un CFDI.',historicalCurrencyUnknown:!/^[A-Z]{3}$/.test(order.currency??'')});
  }

  async function snapshot(tx,order,kind,receiptNumber,extra={}) {
    const refundSession=extra.refund?.sessionId?await tx.posSession.findFirst({where:{id:extra.refund.sessionId,companyId:order.companyId,outletId:order.outletId}}):null;
    const terminalId=refundSession?.terminalId??order.terminalId;
    const [company,outlet,terminal,methods,time,profile]=await Promise.all([
      tx.company.findUnique({where:{id:order.companyId},select:{name:true}}),
      tx.posOutlet.findFirst({where:{id:order.outletId,companyId:order.companyId},select:{name:true,timezone:true}}),
      terminalId?tx.posTerminal.findFirst({where:{id:terminalId,companyId:order.companyId},select:{name:true}}):null,
      tx.posPaymentMethod.findMany({where:{companyId:order.companyId,id:{in:order.payments.map((p)=>p.paymentMethodId)}},select:{id:true,name:true,kind:true}}),
      tx.$queryRaw`SELECT CURRENT_TIMESTAMP AS issued_at`,
      tx.posReceiptProfile.findUnique({where:{companyId:order.companyId}}),
    ]);
    const payload=json({order,...extra,paymentMethods:methods});
    const document=project({companyId:order.companyId,kind,receiptNumber,payload,createdAt:time[0].issued_at},
      {companyName:company?.name,outletName:outlet?.name,timezone:outlet?.timezone||'America/Mexico_City',terminalId,terminalName:terminal?.name});
    if(!document)fail('RECONCILIATION_REQUIRED','No se pudo generar el comprobante.');
    // F02-D: the document keeps the receipt profile it was issued with; later profile edits only reach new documents.
    if(profile)document.profile=profileFields(profile);
    return {...payload,document};
  }

  function document(receipt) {
    // Legacy snapshots are projected in memory, never rewritten or repriced.
    let doc;
    if(receipt.payload?.document?.schemaVersion===1)doc=receipt.payload.document;
    else{try{doc=project(receipt);}catch{doc=null;}}
    // F02-D: the series folio lives on the receipt row (assigned in the same transaction); it is the primary identifier.
    if(doc&&receipt.folioText)doc={...doc,header:{...doc.header,folioText:receipt.folioText,folioNumber:receipt.folioNumber==null?null:String(receipt.folioNumber)}};
    return doc;
  }
  function render(doc,transport,copy) {
    if(!doc || doc.historicalCurrencyUnknown)fail('RECONCILIATION_REQUIRED','El comprobante histórico requiere conciliación antes de imprimir.');
    // F02-D: one shared layout (packages/local-identity receipt-layout.js) for web, server transports and the native POS.
    const value={...doc,copy},h=doc.header,profile=doc.profile??null,columns=profile?.paperWidth===80?48:32;
    const lines=layoutReceipt(modelFromServerDocument(doc,{copy,profile}),columns);
    if(transport==='BROWSER')return{document:value,contentType:'text/html',html:receiptHtml(lines,{title:`Comprobante ${h.folioText??`#${h.receiptNumber}`}`,columns})};
    const text=`${receiptText(lines,{ascii:true})}\n\n\n`;
    const bytes=Buffer.from(text,'ascii');
    if(bytes.length>2*1024*1024)fail('VALIDATION_ERROR','El comprobante excede el límite del transporte.',400);
    return{document:value,contentType:'text/plain',encoding:'base64',charset:'US-ASCII',dataBase64:bytes.toString('base64')};
  }
  return {snapshot,document,render};
}
