// CIA01: deterministic route for one unambiguous modification, so it does not depend on the LLM provider.
// "Actualiza MXL6344391 con un campo personalizado que sea sub ubicación con valor de T1" -> proposal on the existing
// inventory.item.update action (same permissions, area scope, version guard, confirmation card and audit). Nothing runs
// here: the person still confirms. Anything the rules cannot settle returns null and goes to the model as before.
import { stopText } from '../../services/ai/ai-stop.js';

const fold = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const VERB = '(?:actualiz|modific|cambi|edit|pon|asign|agreg|registr|establec)\\w*';
const ID = '([a-z0-9][a-z0-9._-]{4,59})';
// Fixed columns of an item: "cambia la ubicacion de X a Y" is not a custom field, the model handles it.
const NATIVE = /^(ubicacion|estado|nombre|modelo|marca|tipo|categoria|serie|numero de serie|numero de activo|activo|notas?|garantia|compra)$/;
const SHAPES = [
  // "actualiza X con un campo personalizado que sea F con valor de V"
  new RegExp(`^\\s*${VERB}\\s+(?:el\\s+|al\\s+)?(?:(?:equipo|articulo|activo)\\s+)?(?:(?:con\\s+)?(?:numero\\s+de\\s+)?(?:serie|activo)\\s+)?${ID}\\s+(?:con|y\\s+(?:ponle|agregale))\\s+(?:un\\s+|el\\s+)?campo(?:\\s+personalizado)?\\s+(?:que\\s+(?:sea|se\\s+llame)\\s+|llamado\\s+|de\\s+nombre\\s+)?(.+?)\\s+(?:con\\s+)?(?:el\\s+)?(?:valor|=)\\s*(?:de\\s+|:\\s*)?(.+?)\\s*[.!]?\\s*$`),
  // "cambia la sub ubicacion de X a V"
  new RegExp(`^\\s*${VERB}\\s+(?:la\\s+|el\\s+)?(?:campo\\s+(?:personalizado\\s+)?)?(.+?)\\s+(?:del?\\s+(?:equipo|articulo|activo)\\s+|de\\s+)${ID}\\s+(?:a|por|como|=|con)\\s+(?:el\\s+valor\\s+(?:de\\s+)?)?(.+?)\\s*[.!]?\\s*$`, ''),
];

// -> { identifier, field, value } or null. The identifier must contain a digit (never a plain word).
export function parseFieldUpdate(text) {
  const t = fold(text);
  const keep = t.length === String(text).length;
  for (const [i, re] of SHAPES.entries()) {
    const m = re.exec(t);
    if (!m) continue;
    const [identifier, field, value] = i === 0 ? [m[1], m[2], m[3]] : [m[2], m[1], m[3]];
    if (!/\d/.test(identifier) || (i === 1 && NATIVE.test(field.trim()))) continue;
    const at = t.lastIndexOf(value);
    const original = keep && at >= 0 ? String(text).slice(at, at + value.length) : value;
    if (original.length > 200 || field.length > 100) continue;
    return { identifier: identifier.toUpperCase(), field: field.trim(), value: original.trim() };
  }
  return null;
}

// "relaciona las facturas F-1, F-2 y F-3 con la orden OC-9" (either order) -> { invoiceNumbers, orderNumber } | null.
const RELATE_VERB = /\b(?:relaciona|relacionar|relacione|relacioname|relacionala|vincula|vincular|vinculame|liga|ligar|asocia|asociar|enlaza|enlazar|une|unir|asigna|asignar)\b/;
// "no." before a folio means "numero", not a negation.
const NEGATION = /\bno\b(?!\.\s*[a-z._/-]*\d)/;
// A folio follows its noun and has a digit.
const PREFIX = '(?:(?:con|numero|num\\.|no\\.|folio|#)[\\s:]*)*';
const FOLIO = '[a-z0-9._/-]*\\d[a-z0-9._/-]*';
const MORE = `\\s*(?:,\\s*(?:(?:y|e)\\s+)?|\\b(?:y|e)\\s+)(?:la\\s+(?:factura\\s+)?)?${PREFIX}`;
const MAX_INVOICES = 20;
const clean = (folio) => folio.replace(/[._/-]+$/, '').toUpperCase();
function invoiceFolios(t) {
  const re = new RegExp(`(?<![\\w./-])facturas?(?=[\\s#:])[\\s:]*${PREFIX}(${FOLIO}(?:${MORE}${FOLIO})*)`, 'g');
  const lists = [...t.matchAll(re)].flatMap((m) => [...m[1].matchAll(new RegExp(`(?:^|${MORE})(${FOLIO})`, 'g'))].map((x) => clean(x[1])));
  return [...new Set(lists)];
}
// Only one order: a second folio after it ("orden 3 y 4") yields null.
function orderFolios(t) {
  const re = new RegExp(`(?<![\\w./-])(?:orden(?:\\s+de\\s+compra)?|oc)(?=[\\s#:])[\\s:]*${PREFIX}([a-z0-9._/-]+)(\\s*(?:,|\\by\\b|\\be\\b)\\s*[a-z._/-]*\\d)?`, 'g');
  return [...t.matchAll(re)].filter((m) => /\d/.test(m[1])).map((m) => (m[2] ? null : clean(m[1])));
}
export function parseRelateInvoiceOrder(text) {
  const t = fold(text);
  if (!RELATE_VERB.test(t) || NEGATION.test(t) || /\bordenes\b/.test(t)) return null;
  const invoiceNumbers = invoiceFolios(t);
  const orders = orderFolios(t);
  if (!invoiceNumbers.length || invoiceNumbers.length > MAX_INVOICES || orders.length !== 1 || !orders[0]) return null;
  return { invoiceNumbers, orderNumber: orders[0] };
}

// A request to change something: used so a provider failure never reads like "the summary could not be completed".
// Cost gate for the planner (anywhere in the sentence); the model decides what it means.
export const isWriteIntent = (text) => /\b(?:actualiz|modific|cambi|edit|pon|asign|agreg|agrega|anad|anot|incluy|ajust|defin|establec|registr|corrig|elimin|borr|mueve|mover|marca|crea|dale|cargale|haz|hazle)\w*/.test(fold(text));

// Strict: the sentence STARTS with a change verb (wording of a provider failure only).
export const startsWithChange = (text) => new RegExp(`^\\s*(?:${VERB}|elimin\\w*|borr\\w*|mueve|mover|marca\\w*|crea\\w*|da de alta|relaciona|relacionar|vincula|vincular|liga|ligar|asocia|asociar|enlaza|enlazar)\\b`).test(fold(text));

// A daily quota does not clear in a moment: say what happened and that nothing changed, without "try again in a moment".
export const writeBlockedText = (stop) => `${stopText({ ...stop, partialResultsAvailable: false })} No se modifico nada.${stop?.stopReason === 'provider_budget' ? '' : ' Vuelve a pedirlo en un momento.'}`;

// propose(args): runs the turn's propose_action tool. -> { text, proposalId?, error? } or null when this turn is not for this route.
export async function directFieldUpdate({ prisma, propose, companyId }, text) {
  const p = parseFieldUpdate(text);
  if (!p) return null;
  const items = await prisma.invItem.findMany({
    where: { companyId, enabled: true, OR: [{ serialNumber: { equals: p.identifier, mode: 'insensitive' } }, { assetTag: { equals: p.identifier, mode: 'insensitive' } }] },
    take: 3, select: { id: true, name: true },
  });
  if (!items.length) return null;
  if (items.length > 1) return { error: 'ambiguous', text: `Hay ${items.length} equipos con el identificador ${p.identifier}. Dime cual es (por su nombre o ubicacion) antes de cambiar nada.` };
  const out = await propose({ actionKey: 'inventory.item.update', args: { itemId: items[0].id, customField: { field: p.field, value: p.value } } });
  if (out?.proposalId) return { proposalId: out.proposalId, text: `Prepare el cambio de «${p.field}» a «${p.value}» en ${items[0].name ?? p.identifier}. Revisa la tarjeta y confirmala: todavia no se ha modificado nada.` };
  return { error: 'prepare', text: `No pude preparar el cambio: ${out?.error ?? 'no se pudo preparar la accion.'}` };
}
