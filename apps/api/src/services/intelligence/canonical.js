import { createHash } from 'node:crypto';
const ordered = value => Array.isArray(value) ? value.map(ordered) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])])) : value;
export const contentFingerprint = value => createHash('sha256').update(JSON.stringify(ordered(JSON.parse(JSON.stringify(value))))).digest('hex');
export function requireIntelligence(condition, code, message, status = 422) {
  if (!condition) throw Object.assign(new Error(message), { code, status });
}
