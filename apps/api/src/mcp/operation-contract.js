import { z } from 'zod';
import { insist } from './config.js';

export const OPERATION_KINDS = ['query', 'search', 'count', 'aggregate', 'get', 'create', 'update', 'bulk_create', 'bulk_update', 'upsert', 'relate', 'unrelate', 'attach', 'comment', 'domain_action', 'archive', 'delete'];
export const FIELD_KINDS = ['text', 'number', 'date', 'boolean', 'enum', 'group', 'multiselect', 'relation', 'record', 'file'];
const reads = new Set(OPERATION_KINDS.slice(0, 5));

// Trusted adapters register concrete service handlers; incoming requests cannot
// choose tables, SQL, permissions, effects or their own approval policy.
export function defineOperation({ key, kind, permission, scope, fields = {}, inputSchema: declaredSchema, effects = [], guarantee, prepare, execute, run, ...descriptor }) {
  insist(OPERATION_KINDS.includes(kind) && key && permission && scope, 'invalid_operation', 'Contrato incompleto.', 500);
  const write = !reads.has(kind);
  insist(!write || effects.length && typeof prepare === 'function' && typeof execute === 'function' && ['transactional-database', 'durable-dispatch'].includes(guarantee), 'unsafe_operation', 'La escritura requiere efectos, preparación y garantía explícita.', 500);
  insist(write || typeof run === 'function', 'invalid_operation', 'Falta el servicio de lectura.', 500);
  const shape = Object.fromEntries(Object.entries(fields).map(([name, f]) => {
    insist(FIELD_KINDS.includes(f.type), 'invalid_field', 'Tipo no declarado.', 500);
    let s;
    switch (f.type) {
      case 'number': s = z.number().finite(); break;
      case 'boolean': s = z.boolean(); break;
      case 'date': s = z.iso.date(); break;
      case 'enum': s = z.enum(f.values); break;
      case 'multiselect': s = z.array(z.enum(f.values)).max(f.max ?? 100); break;
      case 'relation': case 'record': case 'file': case 'group': s = z.uuid(); break;
      default: s = z.string().max(f.max ?? 2000);
    }
    if (f.nullable) s = s.nullable();
    return [name, f.required ? s : s.optional()];
  }));
  const inputSchema = declaredSchema ?? z.strictObject(shape);
  return Object.freeze({ ...descriptor, key, kind, permission, scope, fields, effects, guarantee: write ? guarantee : 'read-only', approvalPolicy: write ? 'web-session-explicit' : 'none', inputSchema, prepare, execute, run });
}

export function createOperationContract() {
  const definitions = new Map();
  return {
    register(moduleKey, definition) {
      const key = `${moduleKey}:${definition.key}`;
      insist(!definitions.has(key), 'duplicate_operation', 'Operación duplicada.', 500);
      definitions.set(key, definition);
    },
    async resolve(moduleKey, key, context) {
      const d = definitions.get(`${moduleKey}:${key}`);
      insist(d && context.can(d.permission) && context.mcpScopes.includes(d.scope), 'operation_unavailable', 'Operación no autorizada.', 403);
      return d;
    },
    describe(context) {
      return [...definitions].filter(([, d]) => context.can(d.permission) && context.mcpScopes.includes(d.scope)).map(([id, d]) => ({ id, kind: d.kind, fields: d.fields, effects: d.effects, guarantee: d.guarantee, approvalPolicy: d.approvalPolicy }));
    },
  };
}
