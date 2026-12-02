import { describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'

describe('SDK: module actions', () => {
  it('lists and runs actions through the generated routes, with the company and idempotency headers', async () => {
    const fetchMock = mock.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: {} }), text: async () => '{}', headers: new Headers() }))
    globalThis.fetch = fetchMock
    const { createRunlyClient } = await import('../index.js')
    const client = createRunlyClient({ baseUrl: 'http://api', getActiveCompanyId: () => 'co-1' })
    await client.moduleActions.list('tok', '/solicitudes_demo/solicituds')
    await client.moduleActions.run('tok', '/solicitudes_demo/solicituds', 'aprobar', { ids: ['a'], params: { nota: 'x' }, idempotencyKey: 'key-12345678' })
    const [listUrl, listOptions] = fetchMock.mock.calls[0].arguments
    assert.equal(String(listUrl), 'http://api/solicitudes_demo/solicituds/actions')
    assert.equal(listOptions.headers['X-Runly-Company-Id'], 'co-1')
    const [runUrl, runOptions] = fetchMock.mock.calls[1].arguments
    assert.equal(String(runUrl), 'http://api/solicitudes_demo/solicituds/actions/aprobar')
    assert.equal(runOptions.method, 'POST')
    assert.equal(runOptions.headers['Idempotency-Key'], 'key-12345678')
    assert.deepEqual(JSON.parse(runOptions.body), { ids: ['a'], params: { nota: 'x' }, idempotencyKey: 'key-12345678' })
  })

  it('refuses paths and keys that are not module routes', () => {
    return import('../domains/module-actions.js').then(({ createModuleActionsDomain }) => {
      const domain = createModuleActionsDomain({ request: async () => ({}), withAuthHeaders: (t) => ({ t }) })
      assert.throws(() => domain.list('t', '/../admin'), /INVALID_API_PATH/)
      assert.throws(() => domain.list('t', 'https://evil.example/x'), /INVALID_API_PATH/)
      assert.throws(() => domain.run('t', '/m/es', 'Bad Key'), /INVALID_ACTION_KEY/)
    })
  })
})
