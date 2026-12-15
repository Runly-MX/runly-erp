// Home 2.1 workspace: deterministic queries (runly.query/v1), their files, and
// read-only attachment operations. Nothing here reaches a generative provider.

// Reads a text/event-stream body: calls onEvent(event, data) for each event; data is JSON (null when it is not).
export async function readEvents(body, onEvent) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let event = 'message'
  let data = []
  const flush = () => {
    if (data.length) {
      let parsed = null
      try { parsed = JSON.parse(data.join('\n')) } catch { /* not JSON */ }
      onEvent(event, parsed)
    }
    event = 'message'
    data = []
  }
  const line = (raw) => {
    const l = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    if (!l) flush()
    else if (l.startsWith('event:')) event = l.slice(6).trim()
    else if (l.startsWith('data:')) data.push(l.slice(5).trimStart())
  }
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      line(buf.slice(0, i))
      buf = buf.slice(i + 1)
    }
  }
  if (buf) line(buf)
  flush()
}

const EVENT_STREAM = /text\/event-stream/

export function createHomeDomain({ request, requestBlob, withAuthHeaders, fetchImpl, baseUrl, assertCurrentCompany }) {
  const post = (path, data, token, signal) => request(path, { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true, signal })
  const file = (path, data, token, signal) => requestBlob(path, { method: 'POST', headers: withAuthHeaders(token, { 'Content-Type': 'application/json' }), body: JSON.stringify(data), signal, withMeta: true })
  return {
    // Sources the caller may query in the active company, with their words (no counts, no records).
    sources: (token, signal) => request('/home/query/sources', { headers: withAuthHeaders(token), onlineOnly: true, signal }),
    query: (plan, token, signal) => post('/home/query', { plan }, token, signal),
    resultSet: (id, conversationId, options, token, signal) => request(`/home/result-sets/${encodeURIComponent(id)}?${new URLSearchParams({conversationId,...options})}`,{headers:withAuthHeaders(token),onlineOnly:true,signal}),
    resultSets: (conversationId, token, signal) => request(`/home/result-sets?${new URLSearchParams({conversationId})}`,{headers:withAuthHeaders(token),onlineOnly:true,signal}),
    // MirAI document reconciliation results (conversation-bound, access revalidated on every read): page/filter and download.
    documentResult: (conversationId, alias, params, token, signal) => request(`/chat/conversations/${encodeURIComponent(conversationId)}/mirai-documents/${encodeURIComponent(alias)}?${new URLSearchParams(params)}`, { headers: withAuthHeaders(token), onlineOnly: true, signal }),
    // A file attached in Home, kept as a structured source of this conversation for MirAI (read on this instance, never sent to an AI provider)
    documentAttach: (conversationId, upload, token, signal) => {
      const form = new FormData()
      form.append('file', upload)
      return request(`/chat/conversations/${encodeURIComponent(conversationId)}/mirai-documents/attach`, { method: 'POST', headers: withAuthHeaders(token), body: form, onlineOnly: true, signal })
    },
    documentRelease: (conversationId, alias, token) => request(`/chat/conversations/${encodeURIComponent(conversationId)}/mirai-documents/${encodeURIComponent(alias)}`, { method: 'DELETE', headers: withAuthHeaders(token), onlineOnly: true }),
    documentExport: (conversationId, alias, params, token, signal) => requestBlob(`/chat/conversations/${encodeURIComponent(conversationId)}/mirai-documents/${encodeURIComponent(alias)}/export?${new URLSearchParams(params)}`, { headers: withAuthHeaders(token), signal, withMeta: true }),
    resultSetAction: (id, action, body, token, signal) => post(`/home/result-sets/${encodeURIComponent(id)}/${encodeURIComponent(action)}`,body,token,signal),
    // target 'table' (the result as shown) or 'records' (every matching item); format xlsx|csv|pdf -> { blob, headers }
    exportQuery: ({ plan, format, target = 'table', title }, token, signal) => file('/home/query/export', { plan, format, target, title }, token, signal),
    inspectAttachment: (upload, token, signal) => {
      const form = new FormData()
      form.append('file', upload)
      return request('/home/attachments/inspect', { method: 'POST', headers: withAuthHeaders(token), body: form, onlineOnly: true, signal })
    },
    // Temporary text recognition (Content Intelligence): a file read by the worker without being saved to Archivos. Every call
    // carries the work session (one per browser tab); another session, person or company never sees the job.
    recognizeTemp: (upload, session, token, signal) => {
      const form = new FormData()
      form.append('file', upload)
      return request('/content/temp', { method: 'POST', headers: withAuthHeaders(token, { 'X-Work-Session': session }), body: form, onlineOnly: true, signal })
    },
    tempStatus: (id, session, token, signal) => request(`/content/temp/${id}`, { headers: withAuthHeaders(token, { 'X-Work-Session': session }), onlineOnly: true, signal }),
    tempCancel: (id, session, token) => request(`/content/temp/${id}/cancel`, { method: 'POST', headers: withAuthHeaders(token, { 'X-Work-Session': session }), onlineOnly: true }),
    // id omitted: everything of this work session (closing the Home work, logout)
    tempDiscard: (id, session, token) => request(id ? `/content/temp/${id}` : '/content/temp', { method: 'DELETE', headers: withAuthHeaders(token, { 'X-Work-Session': session }), onlineOnly: true, keepalive: true }),
    // values: [{ row, value }] -> per-row results limited to what the caller can see
    compareSerials: (values, token, signal) => post('/home/inventory/serials/compare', { values }, token, signal),
    exportSerials: ({ values, format, only }, token, signal) => file('/home/inventory/serials/export', { values, format, only }, token, signal),
    // Home 3 persistent conversations (private to the person; never in Chat). params: { cursor, q, status, limit }
    // get/turn/update/remove resolve to the payload itself (the API wraps it in { data }); list and messages are not wrapped.
    conversations: {
      list: (params, token, signal) => request(`/home/conversations?${new URLSearchParams(Object.entries(params ?? {}).filter(([, v]) => v != null && v !== ''))}`, { headers: withAuthHeaders(token), onlineOnly: true, signal }),
      get: (id, token, signal) => request(`/home/conversations/${id}`, { headers: withAuthHeaders(token), onlineOnly: true, signal }).then((r) => r.data),
      messages: (id, { before, limit } = {}, token, signal) => request(`/home/conversations/${id}/messages?${new URLSearchParams(Object.entries({ before, limit }).filter(([, v]) => v != null))}`, { headers: withAuthHeaders(token), onlineOnly: true, signal }),
      // id 'new' starts a conversation with this turn; the same clientKey sent twice returns what was stored.
      // session: the tab's work session, needed only to reference a temporary recognition (document replies).
      turn: (id, turn, token, signal, session) => request(`/home/conversations/${id}/turns`, { method: 'POST', headers: withAuthHeaders(token, session ? { 'X-Work-Session': session } : {}), body: JSON.stringify(turn), onlineOnly: true, signal }).then((r) => r.data),
      // Block E1: a MirAI turn with real progress. onEvent({ type: 'stage' | 'delta' | 'reset', ... }) while it runs;
      // resolves with the same payload as turn() and rejects with the same { status, message } errors.
      turnStream: async (id, turn, token, signal, session, onEvent) => {
        const headers = withAuthHeaders(token, { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...(session ? { 'X-Work-Session': session } : {}) })
        const res = await fetchImpl(`${baseUrl}/home/conversations/${id}/turns`, { method: 'POST', headers, body: JSON.stringify(turn), signal })
        if (!res.ok || !EVENT_STREAM.test(res.headers.get('content-type') ?? '')) {
          const body = await res.json().catch(() => null)
          if (!res.ok) throw Object.assign(new Error(body?.error ?? body?.message ?? `Runly API error ${res.status}`), { status: res.status, details: body })
          return body?.data
        }
        let out = null
        let failure = null
        await readEvents(res.body, (event, data) => {
          if (event === 'done') out = data?.data ?? null
          else if (event === 'error') failure = data
          else if (data) onEvent?.(data)
        })
        if (failure) throw Object.assign(new Error(failure.error ?? 'No se pudo completar la operación.'), { status: failure.status ?? 500 })
        if (!out) throw Object.assign(new Error('La respuesta se interrumpió.'), { status: 502 })
        assertCurrentCompany(headers)
        return out
      },
      update: (id, patch, token) => request(`/home/conversations/${id}`, { method: 'PATCH', headers: withAuthHeaders(token), body: JSON.stringify(patch), onlineOnly: true }).then((r) => r.data),
      // permanent: delete for good now (also a conversation already in "Eliminadas"); otherwise it is kept 30 days.
      remove: (id, token, { permanent = false } = {}) => request(`/home/conversations/${id}${permanent ? '?permanent=1' : ''}`, { method: 'DELETE', headers: withAuthHeaders(token), onlineOnly: true }).then((r) => r.data),
      share: (id, token) => request(`/home/conversations/${id}/share`, { method: 'POST', headers: withAuthHeaders(token), onlineOnly: true }).then((r) => r.data),
      unshare: (id, token) => request(`/home/conversations/${id}/share`, { method: 'DELETE', headers: withAuthHeaders(token), onlineOnly: true }).then((r) => r.data),
      shared: (shareToken, token) => request(`/home/shared/${shareToken}`, { headers: withAuthHeaders(token), onlineOnly: true }).then((r) => r.data),
      continueShared: (shareToken, token) => request(`/home/shared/${shareToken}/continue`, { method: 'POST', headers: withAuthHeaders(token), onlineOnly: true }).then((r) => r.data),
      restore: (id, token) => request(`/home/conversations/${id}/restore`, { method: 'POST', headers: withAuthHeaders(token), onlineOnly: true }).then((r) => r.data),
      // Block E4: PDF of a MirAI answer (its text + the figures computed again with current permissions).
      report: (id, messageId, token) => file(`/home/conversations/${id}/messages/${messageId}/report`, {}, token),
    },
  }
}
