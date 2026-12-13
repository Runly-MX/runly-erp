import { createMcpState, wire, digest } from './state.js';
import { insist } from './config.js';

// A route with its own connections is NOT part of the MCP transaction. Claim
// dispatch durably first; neither serialization retries nor a lost response may
// dispatch it twice. Uncertain outcomes require a read-only domain receipt or
// operator reconciliation, never a timed lease followed by automatic replay.
export function createDurableExecution({ prisma }) {
  const store = createMcpState(prisma);
  function owned(row, binding) {
    insist(row && ['authUserId', 'grantId', 'companyId', 'moduleKey', 'scope'].every(k => row.payload[k] === binding[k]), 'operation_unavailable', 'Operación no disponible.', 404);
    return row.payload;
  }
  async function get(id, binding) {
    const row = await store.get('operation', `operation:${id}`, { expired: true });
    return row ? { row, value: owned(row, binding) } : null;
  }
  async function reserve(id, binding, validate) {
    return prisma.$transaction(async db => {
      await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mcp-operation:${digest(id)}`},0))::text`;
      const state = createMcpState(db), existing = await state.get('operation', `operation:${id}`, { expired: true });
      if (existing) return { dispatch: false, value: owned(existing, binding) };
      const proposal = await validate(db);
      const value = wire({ ...binding, operationId: id, operation: proposal.operation, prepared: proposal.prepared, fingerprint: proposal.fingerprint, state: 'dispatch_claimed', claimedAt: new Date().toISOString() });
      // A tombstone must outlive approvals and idempotency windows. Expiry is
      // deliberately not a dispatch lease; cleanup must not reopen this key.
      await state.put('operation', `operation:${id}`, value, 31536000000);
      return { dispatch: true, value };
    });
  }
  async function finish(id, binding, result) {
    return prisma.$transaction(async db => {
      const state = createMcpState(db), row = await state.lock('operation', `operation:${id}`);
      const value = owned(row, binding);
      if (value.state === 'completed') return value.result;
      const output = wire(result);
      await state.save(row, { ...value, state: 'completed', completedAt: new Date().toISOString(), result: output });
      return output;
    });
  }
  const pending = value => ({ operation: value.operation, result: { operationId: value.operationId, state: 'reconciliation_required', automaticRetryAllowed: false, message: 'Consulta de nuevo este identificador para recuperar el recibo. No prepares otra operación para repetir un efecto incierto.' } });
  return { get, reserve, finish, pending };
}
