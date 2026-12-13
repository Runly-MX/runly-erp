import { randomBytes, createHash } from 'node:crypto';
import { recordBinding } from './native-selections.js';
import { contentFingerprint as hash, requireIntelligence as check } from './canonical.js';

const stateKey = id => createHash('sha256').update(`operation-plan:${id}`).digest('hex');
const parts = path => { check(typeof path === 'string' && /^[A-Za-z0-9_.]+$/.test(path) && path.split('.').length <= 8 && !path.split('.').some(p => ['__proto__', 'prototype', 'constructor'].includes(p)), 'invalid_binding', 'Ruta de referencia no válida.'); return path.split('.'); };

// Coordinates registered services, never code/SQL/URLs. Each transport supplies
// authorization, proposal, commit and read-only recovery using its own identity.
export function createOperationPlans({ prisma, authorizeStep, prepareStep, queryStep, approvalStep, executeStep, recoverStep }) {
  async function get(ctx, id) {
    const b = recordBinding(ctx), row = await prisma.mcpState.findUnique({ where: { key: stateKey(id) } });
    check(row?.kind === 'operation-plan' && row.expiresAt > new Date() && ['ownerId', 'grantId', 'companyId'].every(k => row.payload[k] === b[k]), 'not_found', 'Plan no disponible o caducado.', 404);
    for (const step of row.payload.steps) await authorizeStep(ctx, step);
    return row;
  }
  const summary = row => ({ planId: row.payload.planId, revision: hash(row.payload), expiresAt: row.expiresAt, steps: row.payload.steps.map(s => ({ id: s.id, kind: s.kind, domain: s.domain, operation: s.operation, dependsOn: s.dependsOn, state: s.state, ...(s.proposal ? { proposalId: s.proposal.proposalId, approvalUrl: s.proposal.approvalUrl } : {}), ...(s.problem ? { problem: s.problem } : {}), ...(s.result ? { confirmed: true, references: Object.fromEntries(['selectionId', 'sourceId', 'resultId', 'operationId', 'capturedCount', 'total', 'applied'].filter(k => s.result[k] != null).map(k => [k, s.result[k]])) } : {}) })), atomicity: 'per-service-only', automaticRetryUncertain: false });
  async function create(ctx, input) {
    const binding = recordBinding(ctx); check(input.steps.length > 0 && input.steps.length <= 12, 'plan_budget', 'De 1 a 12 pasos.');
    const previous = new Set();
    for (const s of input.steps) {
      check(/^[a-z][a-z0-9_]{0,39}$/.test(s.id) && !previous.has(s.id) && s.dependsOn.every(id => previous.has(id)), 'invalid_dependencies', 'Ordena los pasos y declara dependencias anteriores sin ciclos.');
      for (const [target, ref] of Object.entries(s.bindings)) { parts(target); parts(ref.path); check(s.dependsOn.includes(ref.stepId), 'invalid_binding', 'Cada referencia requiere su dependencia explícita.'); }
      await authorizeStep(ctx, s); previous.add(s.id);
    }
    check(Buffer.byteLength(JSON.stringify(input)) <= 262144, 'plan_budget', 'El plan supera 256 KiB.');
    const id = randomBytes(32).toString('base64url');
    const row = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`plans:${binding.companyId}`},0))::text`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`plans-owner:${binding.ownerId}`},0))::text`;
      await tx.mcpState.deleteMany({ where: { kind: 'operation-plan', expiresAt: { lte: new Date() } } });
      const count = await tx.mcpState.count({ where: { kind: 'operation-plan', AND: [{ payload: { path: ['ownerId'], equals: binding.ownerId } }, { payload: { path: ['closed'], equals: false } }] } });
      check(count < 16, 'plan_quota', 'Libera o termina planes anteriores antes de crear otro.');
      const companyCount = await tx.mcpState.count({ where: { kind: 'operation-plan', AND: [{ payload: { path: ['companyId'], equals: binding.companyId } }, { payload: { path: ['closed'], equals: false } }] } }); check(companyCount < 128, 'plan_quota', 'Cuota de planes de empresa alcanzada.');
      return tx.mcpState.create({ data: { kind: 'operation-plan', key: stateKey(id), payload: { ...binding, planId: id, title: input.title, closed: false, steps: input.steps.map(s => ({ ...s, state: 'waiting', proposal: null, result: null })) }, expiresAt: new Date(Date.now() + 2700000) } });
    });
    return summary(row);
  }
  function resolved(plan, step) {
    const input = structuredClone(step.input);
    for (const [target, ref] of Object.entries(step.bindings)) {
      const parent = plan.steps.find(s => s.id === ref.stepId); check(parent?.state === 'confirmed', 'dependency_pending', 'Una dependencia sigue pendiente o incierta.', 409);
      let value = parent.result; for (const p of parts(ref.path)) { check(value != null && Object.hasOwn(value, p), 'invalid_binding', 'El recibo no contiene la referencia requerida.'); value = value[p]; }
      let node = input; const chain = parts(target); for (const p of chain.slice(0, -1)) { check(node != null && typeof node === 'object' && Object.hasOwn(node, p), 'invalid_binding', 'El destino debe existir en la plantilla revisada.'); node = node[p]; }
      check(node != null && typeof node === 'object' && Object.hasOwn(node, chain.at(-1)), 'invalid_binding', 'El destino debe estar declarado.'); node[chain.at(-1)] = structuredClone(value);
    }
    return input;
  }
  async function mutate(ctx, id, fn) {
    return prisma.$transaction(async tx => {
      const row = await get(ctx, id); await tx.$queryRaw`SELECT id FROM mcp_state WHERE key=${stateKey(id)} FOR UPDATE`;
      const fresh = await tx.mcpState.findUnique({ where: { id: row.id } }); const next = await fn(structuredClone(fresh.payload));
      next.closed = next.steps.every(s => ['confirmed', 'cancelled'].includes(s.state));
      check(Buffer.byteLength(JSON.stringify(next)) <= 1048576, 'plan_budget', 'El plan supera 1 MiB; conserva referencias compactas.');
      return tx.mcpState.update({ where: { id: row.id }, data: { payload: next, ...(next.steps.some(s => ['running', 'uncertain', 'confirmed'].includes(s.state) && s.kind === 'write') ? { expiresAt: new Date(Date.now() + 31536000000000) } : {}) } });
    });
  }
  async function advance(ctx, { planId }) {
    // Cache every authorized query result/proposal once. Read results never
    // silently replace captured members during a long conversation.
    for (const initial of (await get(ctx, planId)).payload.steps) {
      if (initial.state !== 'waiting') continue;
      const row = await get(ctx, planId), step = row.payload.steps.find(s => s.id === initial.id);
      if (!step.dependsOn.every(id => row.payload.steps.find(s => s.id === id)?.state === 'confirmed')) continue;
      await mutate(ctx, planId, async plan => {
        const s = plan.steps.find(s => s.id === step.id); if (s.state !== 'waiting') return plan;
        s.resolvedInput = resolved(plan, s);
        if (s.kind === 'query') { s.result = await queryStep(ctx, { ...s, input: s.resolvedInput }); s.state = 'confirmed'; }
        else { s.proposal = await prepareStep(ctx, { ...s, input: s.resolvedInput }); s.state = 'approval_required'; }
        return plan;
      });
    }
    return summary(await get(ctx, planId));
  }
  async function prepare(ctx, { planId, stepIds }) {
    const row = await get(ctx, planId); check(stepIds.length > 0 && stepIds.length <= 12 && new Set(stepIds).size === stepIds.length, 'plan_budget', 'Selecciona pasos distintos.');
    const steps = [];
    for (const id of stepIds) { const s = row.payload.steps.find(s => s.id === id); check(s?.kind === 'write' && s.state === 'approval_required', 'step_not_ready', 'El paso no está listo o ya fue despachado.', 409); const decision = await approvalStep(ctx, s); check(decision.approved && !decision.rejected && !decision.completed, 'approval_required', 'Aprueba explícitamente cada propuesta de dominio antes del plan.', 403); steps.push({ id, proposalId: s.proposal.proposalId, inputHash: hash(s.resolvedInput) }); }
    return { input: { planOperation: true, planId, steps }, preview: { title: row.payload.title, fields: steps.map(s => ({ label: 'Paso con aprobación independiente', value: s.id })) } };
  }
  async function execute(ctx, input) {
    for (const selected of input.steps) {
      let dispatch = false, step;
      await mutate(ctx, input.planId, async plan => { step = plan.steps.find(s => s.id === selected.id); check(step && step.proposal.proposalId === selected.proposalId && hash(step.resolvedInput) === selected.inputHash, 'plan_changed', 'Cambió el paso revisado.', 409); if (step.state !== 'approval_required') return plan;
        check(step.dependsOn.every(id => plan.steps.find(s => s.id === id)?.state === 'confirmed'), 'dependency_pending', 'Una dependencia no está confirmada.', 409);
        const decision = await approvalStep(ctx, step); check(decision.approved && !decision.rejected && !decision.completed, 'approval_required', 'La aprobación dejó de estar disponible.', 403); step.state = 'running'; dispatch = true; return plan; });
      if (!dispatch) continue;
      try {
        const result = await executeStep(ctx, step);
        await mutate(ctx, input.planId, async plan => { const s = plan.steps.find(s => s.id === selected.id); s.result = result.confirmed ? result.result : null; s.state = result.confirmed ? 'confirmed' : 'uncertain'; s.problem = result.confirmed ? null : 'reconciliation_required'; return plan; });
      } catch {
        await mutate(ctx, input.planId, async plan => { const s = plan.steps.find(s => s.id === selected.id); s.state = 'uncertain'; s.problem = 'reconciliation_required'; return plan; });
      }
    }
    return summary(await get(ctx, input.planId));
  }
  async function recover(ctx, { planId }) {
    for (const step of (await get(ctx, planId)).payload.steps.filter(s => ['running', 'uncertain'].includes(s.state))) {
      const result = await recoverStep(ctx, step); if (!result) continue;
      await mutate(ctx, planId, async plan => { const s = plan.steps.find(s => s.id === step.id); s.result = result; s.state = 'confirmed'; s.problem = null; return plan; });
    }
    return summary(await get(ctx, planId));
  }
  async function release(ctx, { planId }) { const row = await mutate(ctx, planId, async plan => { check(!plan.steps.some(s => ['running', 'uncertain'].includes(s.state)), 'reconciliation_required', 'Conserva y reconcilia los pasos inciertos antes de liberar el plan.', 409); for (const s of plan.steps) if (s.state !== 'confirmed') s.state = 'cancelled'; return plan; }); return summary(row); }
  return { create, advance, prepare, execute, recover, release, read: async (ctx, input) => summary(await get(ctx, input.planId)), detail: get };
}
