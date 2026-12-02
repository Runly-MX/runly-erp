import test from 'node:test'
import assert from 'node:assert/strict'
import { createAutomationWorker } from '../automation-worker-service.js'

const NOW = new Date('2026-12-02T12:00:00Z')

// A fake database with one due job whose flow was started by a button: the person's current permissions decide whether it continues.
function setup({ permissions, active = true }) {
  const job = { id: 'j1', companyId: 'c1', moduleKey: 'custom.demo', automationKey: 'flujo', fromStep: 2, runAt: NOW, attempts: 0, status: 'pending', runId: null, payload: { data: {}, actorId: 'u1', guard: { requires: ['demo.orden.read', 'demo.orden.update'] } } }
  const resumed = []
  const prisma = {
    automationJob: {
      findMany: async () => [job], updateMany: async () => ({ count: 1 }), update: async ({ data }) => Object.assign(job, data), findFirst: async () => job,
    },
    approvalExpire: null,
    runlyModule: { findFirst: async () => ({ id: 'm1' }) }, companyModule: { findFirst: async () => null },
    membership: {
      findFirst: async () => ({ role: { key: 'custom', permissions: permissions.map((key) => ({ permission: { key, active: true } })) } }),
      findMany: async () => [{ role: { key: 'custom', companyId: 'c1' } }],
    },
    userPermissionGrant: { findMany: async () => [] },
    automationRun: { create: async () => ({ id: 'r1' }) },
  }
  const worker = createAutomationWorker({
    prisma, resolveModulesDir: async () => '.', now: () => NOW,
    approvals: { expireOverdue: async () => 0 },
    importRuntime: async () => ({ resume: async ({ job: j }) => { resumed.push(j.id) } }),
    moduleServices: { forSystem: () => ({ call: async () => ({}) }) },
  })
  return { worker, job, resumed, prisma, active }
}

test('a flow started by a button resumes after a wait only while the person still holds the permissions', async () => {
  const kept = setup({ permissions: ['demo.orden.read', 'demo.orden.update'] })
  kept.worker.jobs.claimDue = async () => [kept.job]
  await kept.worker.processJobs()
  assert.deepEqual(kept.resumed, ['j1'], 'permissions intact: the continuation runs')

  const revoked = setup({ permissions: ['demo.orden.read'] })
  revoked.worker.jobs.claimDue = async () => [revoked.job]
  const summary = await revoked.worker.processJobs()
  assert.deepEqual(revoked.resumed, [], 'update was revoked during the wait: nothing runs')
  assert.equal(summary.failed, 1)
  assert.match(String(revoked.job.lastError ?? revoked.job.error ?? JSON.stringify(revoked.job)), /PERMISSION_REVOKED/)
})
