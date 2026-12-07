import test from 'node:test'
import assert from 'node:assert/strict'
import { createHomeDomain, readEvents } from '../domains/home.js'

const body = (text, size = 5) => new ReadableStream({
  start(ctrl) {
    const enc = new TextEncoder()
    for (let i = 0; i < text.length; i += size) ctrl.enqueue(enc.encode(text.slice(i, i + size)))
    ctrl.close()
  },
})

test('readEvents: events split anywhere, CRLF, multi-line data', async () => {
  const seen = []
  await readEvents(body('event: stage\r\ndata: {"type":"stage","stage":"thinking"}\r\n\r\nevent: delta\ndata: {"type":"delta",\ndata: "text":"Ho"}\n\n'), (e, d) => seen.push([e, d]))
  assert.deepEqual(seen, [['stage', { type: 'stage', stage: 'thinking' }], ['delta', { type: 'delta', text: 'Ho' }]])
})

test('turnStream: progress events, then the done payload; an error event rejects with its status', async () => {
  const sse = (events) => new Response(body(events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('')), { headers: { 'content-type': 'text/event-stream' } })
  let next
  const home = createHomeDomain({ request: null, requestBlob: null, withAuthHeaders: (_t, h) => h, fetchImpl: async () => next, baseUrl: 'http://x', assertCurrentCompany: () => {} })
  const events = []
  next = sse([['stage', { type: 'stage', stage: 'thinking' }], ['delta', { type: 'delta', text: 'Hola' }], ['done', { data: { reply: { body: 'Hola' } } }]])
  const out = await home.conversations.turnStream('new', {}, 't', null, null, (e) => events.push(e.type))
  assert.equal(out.reply.body, 'Hola')
  assert.deepEqual(events, ['stage', 'delta'])
  next = sse([['error', { status: 429, error: 'Espera' }]])
  await assert.rejects(home.conversations.turnStream('new', {}, 't', null, null), (e) => e.status === 429 && e.message === 'Espera')
})
