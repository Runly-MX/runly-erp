import { createHash } from 'node:crypto';

const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;

// Transport-neutral catalog. Authorization is supplied by the calling boundary;
// descriptors never contain credentials, handlers, SQL or arbitrary endpoints.
export function createUniversalRegistry() {
  const entries = new Map();
  function register(definition) {
    if (!/^[a-zA-Z0-9_.:-]+$/.test(definition.id) || entries.has(definition.id)) throw new Error('Invalid or duplicate capability');
    if (!definition.moduleKey || !definition.permission || !definition.inputSchema || !definition.outputSchema) throw new Error('Incomplete capability');
    const descriptor = structuredClone({ contractVersion: 1, entities: [], relationships: [], limits: {}, attachments: [],
      approvalPolicy: 'none', effects: [], ...definition });
    const contractHash = createHash('sha256').update(JSON.stringify(canonical(descriptor))).digest('hex');
    entries.set(descriptor.id, { ...descriptor, contractHash });
  }
  function list({ moduleKey, can, scopes, available = null, detail = false }) {
    if (typeof can !== 'function' || !Array.isArray(scopes)) throw new Error('Authorization context required');
    return [...entries.values()].filter(d => d.moduleKey === moduleKey && scopes.includes(d.scope) && can(d.permission)
      && (!d.readPermission || can(d.readPermission)) && (!available || available.has(d.operation))).map(d => {
      const value = structuredClone(d);
      value.effectivePermission = true;
      if (!detail) { delete value.inputSchema; delete value.outputSchema; }
      return value;
    });
  }
  return { register, list };
}
