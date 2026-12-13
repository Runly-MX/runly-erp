// F05-C0 ADR-01: exact quantities. Scale 3 (thousandths), range up to 999,999,999.999, canonical wire form is a
// decimal string; PostgreSQL numeric(p,3) is the authority and arithmetic never goes through IEEE 754 doubles.
// Offline engines (SQLite/Rust) will carry the same value as an integer count of thousandths (ADR-01, CP2).
import { Prisma } from '@prisma/client';

const D = (v) => new Prisma.Decimal(v);
export const QUANTITY_SCALE = 3;
export const QUANTITY_MAX = D('999999999.999');
// Units never convert across dimensions; only each dimension's base unit is stocked and sold in this phase.
export const QUANTITY_UNITS = Object.freeze({
  PIECE: { dimension: 'COUNT', label: 'pieza', short: 'pz' },
  KG: { dimension: 'MASS', label: 'kilogramo', short: 'kg' },
  L: { dimension: 'VOLUME', label: 'litro', short: 'L' },
  M: { dimension: 'LENGTH', label: 'metro', short: 'm' },
});
export const isFractionalUnit = (unit) => unit !== 'PIECE';

/** Exact quantity from its wire form; rejects doubles with float noise, more than 3 decimals and out-of-range values. */
export function parseQuantity(value) {
  const text = typeof value === 'number' ? String(value) : value;
  if (typeof text !== 'string' || !/^\d{1,9}(?:\.\d{1,3})?$/.test(text)) return null;
  const q = D(text);
  return q.gt(0) && q.lte(QUANTITY_MAX) ? q : null;
}

/** Throws via `fail(code, message, status)` unless `value` is a legal sale quantity for the product's unit rules. */
export function assertSaleQuantity(product, value, fail) {
  const unit = product.quantityUnit ?? 'PIECE';
  const q = parseQuantity(value);
  if (!q) fail('VALIDATION_ERROR', 'Cantidad inválida: usa hasta tres decimales y un valor mayor que cero.', 400);
  // Compatibility (F05-C0 CP1-V): before units, an uncontrolled item accepted any positive quantity (services, bulk sold
  // by the piece). Such items keep that behavior until an admin gives them an explicit unit; controlled pieces stay whole.
  if (unit === 'PIECE' && product.trackStock === false) return q;
  const { label } = QUANTITY_UNITS[unit];
  if (unit === 'PIECE' ? !q.isInteger() : false) fail('VALIDATION_ERROR', 'Este artículo se vende por pieza entera.', 400);
  if (q.lt(product.quantityMin ?? 1)) fail('VALIDATION_ERROR', `La cantidad mínima es ${D(product.quantityMin ?? 1).toFixed(3)} (${label}).`, 400);
  if (!q.mod(product.quantityStep ?? 1).isZero()) fail('VALIDATION_ERROR', `La cantidad debe ser múltiplo de ${D(product.quantityStep ?? 1).toFixed(3)} (${label}).`, 400);
  return q;
}
