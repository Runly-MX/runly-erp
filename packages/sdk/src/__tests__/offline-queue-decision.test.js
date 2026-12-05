// F01-B, D6: when the SDK queues a write locally instead of sending it.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createRunlyClient } from '../index.js'

const ID = '01900000-0000-7000-8000-000000000001'
function setup({ reachable = true, respond }) {
  const queued = []
  const sent = []
  const transport = {
    isReachable: () => reachable,
    canQueue: (path, method) => (method === 'POST' && path === '/contacts') || (method === 'PUT' && path.startsWith('/contacts/')),
    canQueueUncertain: (path, method) => method === 'PUT',
    queue: async (path, options, extra = {}) => { queued.push([options.method, path, extra]); return { queued: true, id: ID, data: { id: ID } } },
  }
  const client = createRunlyClient({ baseUrl: 'http://lan-server:4010', fetch: async (url, init) => { sent.push([init.method, url, init.headers?.['X-Runly-Idempotency-Key'] ?? null]); return respond() } })
  client.setOfflineTransport(transport)
  return { client, queued, sent }
}
const json = (status, body = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('SDK offline queue decision', () => {
  it('instance unreachable (even with navigator.onLine true): a declared write is queued without sending', async () => {
    const { client, queued, sent } = setup({ reachable: false, respond: () => json(200) })
    const result = await client.contacts.create({ name: 'Ana', type: 'person' }, 'tok')
    assert.equal(result.queued, true)
    assert.deepEqual(queued, [['POST', '/contacts', {}]])
    assert.equal(sent.length, 0)
  })

  it('instance reachable: the write is sent, not queued', async () => {
    const { client, queued, sent } = setup({ respond: () => json(201, { data: { id: ID } }) })
    await client.contacts.create({ name: 'Ana', type: 'person' }, 'tok')
    assert.equal(queued.length, 0)
    assert.equal(sent.length, 1)
  })

  it('scenario 7: permission, validation and business errors reach the caller and are never queued', async () => {
    for (const status of [400, 403, 409, 422, 500]) {
      const { client, queued } = setup({ respond: () => json(status, { error: 'x' }) })
      await assert.rejects(client.contacts.update(ID, { name: 'B' }, 'tok'), (err) => err.status === status)
      assert.equal(queued.length, 0, String(status))
    }
  })

  it('scenarios 4-6: sent and no answer -> an update is queued (version check makes the resend safe); a create is kept with the key it was sent with', async () => {
    const down = () => { throw new TypeError('Failed to fetch') }
    const u = setup({ respond: down })
    assert.equal((await u.client.contacts.update(ID, { name: 'B' }, 'tok')).queued, true)
    const c = setup({ respond: down })
    const result = await c.client.contacts.create({ name: 'A', type: 'person' }, 'tok')
    assert.equal(result.unconfirmed, true)
    const sentKey = c.sent[0][2]
    assert.match(sentKey, /^[0-9a-f-]{36}$/)
    assert.deepEqual(c.queued[0][2], { idempotencyKey: sentKey, unconfirmed: true }, 'the resend reuses the key the server may have recorded')
    const withConnections = setup({ respond: down })
    await assert.rejects(withConnections.client.contacts.create({ name: 'A', type: 'person', connections: [{ id: 'x' }] }, 'tok'), (err) => err.code === 'OUTCOME_UNKNOWN')
    assert.equal(withConnections.sent[0][2], null, 'no key when the server cannot honour one')
    assert.equal(withConnections.queued.length, 0, 'without a key it is never repeated automatically')
  })

  it('a gateway that could not reach the API (502/503) did not apply the write: it is queued', async () => {
    const { client, queued } = setup({ respond: () => json(502) })
    assert.equal((await client.contacts.create({ name: 'A', type: 'person' }, 'tok')).queued, true)
    assert.equal(queued.length, 1)
  })

  it('routes outside the offline contract keep the platform error untouched', async () => {
    const { client } = setup({ respond: () => { throw new TypeError('Failed to fetch') } })
    await assert.rejects(client.contacts.setEnabled(ID, false, 'tok'), (err) => err instanceof TypeError)
  })
})
