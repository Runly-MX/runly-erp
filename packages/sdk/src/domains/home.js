// Home 2.1 workspace: deterministic queries (runly.query/v1), their files, and
// read-only attachment operations. Nothing here reaches a generative provider.
export function createHomeDomain({ request, requestBlob, withAuthHeaders }) {
  const post = (path, data, token, signal) => request(path, { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true, signal })
  const file = (path, data, token, signal) => requestBlob(path, { method: 'POST', headers: withAuthHeaders(token, { 'Content-Type': 'application/json' }), body: JSON.stringify(data), signal, withMeta: true })
  return {
    // Sources the caller may query in the active company, with their words (no counts, no records).
    sources: (token, signal) => request('/home/query/sources', { headers: withAuthHeaders(token), onlineOnly: true, signal }),
    query: (plan, token, signal) => post('/home/query', { plan }, token, signal),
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
  }
}
