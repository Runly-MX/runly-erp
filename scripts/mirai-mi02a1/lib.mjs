import { createCapabilityRegistry } from '../../apps/api/src/mcp/registry.js';
import { estimateTextTokens } from '../../apps/api/src/services/ai/ai-usage.js';

export const allModules = new Proxy(new Set(), { get: (t, k) => k === 'has' ? () => true : Reflect.get(t, k) });
export const ctxFor = (surface, extra = {}) => ({ surface, can: () => true, moduleKeys: allModules, ...extra });
export const tokens = value => estimateTextTokens(typeof value === 'string' ? value : JSON.stringify(value));
export const load = () => { const r = createCapabilityRegistry({ prisma: {} }); return { tools: r.tools, universal: r.universal }; };
export const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
