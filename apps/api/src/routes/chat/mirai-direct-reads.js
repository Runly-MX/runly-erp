// Fixed purchase questions answered from the module's own reads, with no model call. The tools run through the
// same toolset as the model's (module enabled for the company, caller permissions). Anything not fully matched -> null.
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const FOLIO = '(?:(?:numero|num\\.|no\\.|folio|#)\\s*)?([a-z0-9._/-]*\\d[a-z0-9._/-]*)';
const ORDER = '(?:orden(?: de compra)?|oc)';
const shape = (body) => new RegExp(`^(?:@mirai[\\s,:]*)?${body}$`);
const SHAPES = [
  [shape(`que (?:falta|queda)(?: por recibir)? (?:de|en) (?:la )?${ORDER} ${FOLIO}`), (m) => ({ what: 'pending', kind: 'order', folio: m[1] })],
  [shape(`(?:de que ${ORDER} es|que ${ORDER} tiene) (?:la )?factura ${FOLIO}`), (m) => ({ what: 'order', kind: 'invoice', folio: m[1] })],
  [shape(`que inventarios tiene (?:la )?(factura|${ORDER}) ${FOLIO}`), (m) => ({ what: 'items', kind: m[1] === 'factura' ? 'invoice' : 'order', folio: m[2] })],
];

// -> { what: 'pending'|'order'|'items', kind: 'order'|'invoice', folio } | null
export function parseDirectRead(text) {
  const t = fold(text).replace(/\s+/g, ' ').replace(/^[\s¿]+|[\s?.!]+$/g, '');
  for (const [re, build] of SHAPES) {
    const m = re.exec(t);
    if (m) { const q = build(m); return { ...q, folio: q.folio.replace(/[._/-]+$/, '').toUpperCase() }; }
  }
  return null;
}

// Record chips: the chat renders them as links and authorizes the record on click.
const chip = (type, id, name) => `#[${type}:${id}:${String(name).replace(/[[\]\n]/g, ' ')}]`;
const LIMIT = 20;
const listed = (rows, total) => rows.join('\n') + (total > rows.length ? `\n\nSe muestran ${rows.length} de ${total}.` : '');

function pendingText({ orden, partidas, resumenRecepcion }) {
  const name = chip('purchase_order', orden.orderId, orden.numero);
  if (orden.total === null) return `La orden ${name} está en Control documental: no registra cantidades recibidas.`;
  if (orden.estado === 'CANCELLED') return `La orden ${name} está cancelada: no hay nada por recibir.`;
  if (!resumenRecepcion.partidasDeBienes) return `La orden ${name} no tiene partidas de bienes por recibir.`;
  if (!resumenRecepcion.pendientes) return `La orden ${name} no tiene partidas pendientes de recibir.`;
  const rows = partidas.filter((p) => p.tipo !== 'SERVICE' && p.pendiente !== '0').slice(0, LIMIT)
    .map((p) => `- ${p.descripcion}: faltan ${p.pendiente}${p.unidad ? ` ${p.unidad}` : ''} (pedidas ${p.pedida}, recibidas ${p.recibida})`);
  return `Falta por recibir de la orden ${name}:\n\n${listed(rows, resumenRecepcion.pendientes)}`;
}

function linksText(q, out) {
  const type = `purchase_${q.kind}`;
  const noun = q.kind === 'invoice' ? 'La factura' : 'La orden';
  const name = chip(type, out.documento.id, out.documento.numero);
  if (q.what === 'order') {
    if (out.orden === undefined) return 'No tienes permiso para consultar órdenes de compra.';
    if (!out.orden) return `La factura ${name} no está relacionada con ninguna orden de compra.`;
    return `La factura ${name} es de la orden ${chip('purchase_order', out.orden.id, out.orden.numero)}${out.orden.proveedor ? ` (${out.orden.proveedor})` : ''}.`;
  }
  if (!out.equipos) return 'No tienes permiso para consultar Inventario.';
  if (!out.equipos.total) return `${noun} ${name} no tiene inventarios relacionados.`;
  const rows = out.equipos.lista.map((i) => `- ${chip('inventory_item', i.id, i.nombre)}${i.activo ? ` · Número de activo ${i.activo}` : ''}${i.serie ? ` · Serie ${i.serie}` : ''}`);
  return `${noun} ${name} tiene ${out.equipos.total} ${out.equipos.total === 1 ? 'inventario' : 'inventarios'}:\n\n${listed(rows, out.equipos.total)}`;
}

// -> { text } | null
export async function directPurchaseRead({ toolset, tctx }, text) {
  const q = parseDirectRead(text);
  if (!q) return null;
  const module = await toolset.run('use_module', { moduleKey: 'runly.purchases' }, tctx);
  if (!module || module.error) return { text: 'No tienes acceso a Compras en esta empresa.' };
  const out = q.what === 'pending'
    ? await toolset.run('purchases_order_detail', { orderNumber: q.folio }, tctx)
    : await toolset.run('purchases_document_links', { kind: q.kind, number: q.folio }, tctx);
  if (!out) return { text: 'No tienes permiso para consultar Compras.' };
  if (out.error) return { text: out.error };
  return { text: q.what === 'pending' ? pendingText(out) : linksText(q, out) };
}
