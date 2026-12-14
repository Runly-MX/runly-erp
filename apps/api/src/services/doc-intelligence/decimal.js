// Exact decimal arithmetic for quantities, prices and amounts: values are text until compared, never floats.
// Accepts "1,234.50", "1234,5", "(12.00)" (negative) and a currency symbol; anything else is not a number (null).
export function parseDecimal(input) {
  if (input == null) return null;
  let s = String(input).trim().replace(/^[$€£]\s*/, '').replace(/\s*(MXN|USD|EUR)$/i, '');
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); } else if (s.startsWith('+')) s = s.slice(1);
  const lastDot = s.lastIndexOf('.'), lastComma = s.lastIndexOf(',');
  // The right-most separator is the decimal one when the other kind appears too; a lone comma followed by 3 digits groups thousands.
  if (lastDot >= 0 && lastComma >= 0) s = lastDot > lastComma ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
  else if (lastComma >= 0) s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const [i, f = ''] = s.split('.');
  const coef = BigInt(i + f) * (neg ? -1n : 1n);
  return { coef, scale: f.length };
}
const align = (a, b) => { const sc = Math.max(a.scale, b.scale); return [a.coef * 10n ** BigInt(sc - a.scale), b.coef * 10n ** BigInt(sc - b.scale), sc]; };
export const cmpDecimal = (a, b) => { const [x, y] = align(a, b); return x === y ? 0 : x < y ? -1 : 1; };
export const subDecimal = (a, b) => { const [x, y, scale] = align(a, b); return { coef: x - y, scale }; };
export const addDecimal = (a, b) => { const [x, y, scale] = align(a, b); return { coef: x + y, scale }; };
export const ZERO = { coef: 0n, scale: 0 };
export function formatDecimal(d) {
  const neg = d.coef < 0n, digits = (neg ? -d.coef : d.coef).toString().padStart(d.scale + 1, '0');
  const i = digits.slice(0, digits.length - d.scale), f = digits.slice(digits.length - d.scale);
  return `${neg ? '-' : ''}${i}${f ? `.${f}` : ''}`;
}
export const absDecimal = (d) => ({ coef: d.coef < 0n ? -d.coef : d.coef, scale: d.scale });
