import { z } from 'zod';
import { createOperationPlans } from '../../services/intelligence/operation-plans.js';
import { handle } from '../../services/intelligence/native-domain-contracts.js';
import { rme3Context } from './rme3-intelligence.js';
import { defineOperation } from '../operation-contract.js';
import { createServiceSources } from '../../services/intelligence/service-sources.js';

export function withOperationPlans(base, { prisma, planCallbacks }) {
  const callbacks = Object.fromEntries(['authorizeStep', 'prepareStep', 'queryStep', 'approvalStep', 'executeStep', 'recoverStep'].map(name => [name, (...args) => planCallbacks[name](...args)]));
  const plans = createOperationPlans({ prisma, ...callbacks });
  const sources = createServiceSources({ prisma, readQuery: (a, i) => planCallbacks.sourceQuery(a, i) });
  const ref = z.strictObject({ stepId: z.string().max(40), path: z.string().max(200) });
  const step = z.strictObject({ id: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), kind: z.enum(['query', 'write']), domain: z.string().regex(/^[a-z]+$/).max(30), operation: z.string().max(140), input: z.record(z.string().max(80), z.json()), dependsOn: z.array(z.string().max(40)).max(12).default([]), bindings: z.record(z.string().max(200), ref).default({}) });
  const query = (name, schema, run) => ({ name: `operation_plan_${name}`, native: true, permission: 'core.access', inputSchema: schema, run: (i, a) => run(rme3Context(a), i) });
  const reference = z.strictObject({ planId: handle });
  const queries = [query('create', z.strictObject({ title: z.string().min(1).max(200), steps: z.array(step).min(1).max(12) }), plans.create), query('read', reference, plans.read), query('advance', reference, plans.advance), query('recover', reference, plans.recover), query('release', reference, plans.release)];
  queries.push({ name: 'cross_domain_relations', native: true, permission: 'core.access', inputSchema: z.strictObject({ root: z.strictObject({ domain: z.enum(['inventory', 'purchases', 'fleet', 'rme3', 'files', 'hr', 'contacts']), entity: z.string().max(60), moduleKey: z.string().regex(/^custom\.[a-z0-9]+$/).optional(), id: z.uuid() }), depth: z.number().int().min(1).max(3).default(1), limit: z.number().int().min(1).max(50).default(25) }), run: (i, a) => planCallbacks.graph(rme3Context(a), i) });
  queries.push({ name: 'native_coverage', native: true, permission: 'core.access', inputSchema: z.strictObject({}), run: (_i, a) => planCallbacks.coverage(rme3Context(a)) });
  queries.push({ name: 'native_source', native: true, permission: 'core.access', inputSchema: z.strictObject({ domain: z.string().regex(/^[a-z]+$/).max(30), operation: z.string().max(140), input: z.record(z.string().max(80), z.json()), recordsPath: z.string().max(160), fields: z.array(z.string().max(80)).min(1).max(20) }), run: (i, a) => sources.create(rme3Context(a), i) });
  const action = { key: 'operation_plan_run', permission: 'core.access', readPermission: 'core.access', guarantee: 'durable-dispatch', inputSchema: z.strictObject({ planId: handle, stepIds: z.array(z.string().max(40)).min(1).max(12) }), prepare: (i, a) => plans.prepare(rme3Context(a), i), execute: (i, a) => plans.execute(rme3Context(a), i) };
  base.operationContract.register('runly.core', defineOperation({ ...action, kind: 'domain_action', scope: 'core:write', effects: ['Coordinar pasos de servicios registrados con aprobaciones independientes y estados durables por paso; no hay atomicidad distribuida.'] }));
  return { ...base, plans, queries: [...base.queries, ...queries], actions: [...base.actions, action],
    authorizeRecovery: (i, a) => i.planOperation ? plans.detail(rme3Context(a), i.planId) : base.authorizeRecovery(i, a),
    recover: (i, a) => i.planOperation ? plans.recover(rme3Context(a), i) : base.recover(i, a),
    compactProposal: p => p.input.planOperation ? p.input : base.compactProposal?.(p) ?? p.input,
    effects: [...base.effects, 'Los planes coordinan solo servicios registrados. Cada propuesta de dominio necesita su aprobación; sin atomicidad distribuida ni reintentos de pasos inciertos.'] };
}
