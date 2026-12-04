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
    // values: [{ row, value }] -> per-row results limited to what the caller can see
    compareSerials: (values, token, signal) => post('/home/inventory/serials/compare', { values }, token, signal),
    exportSerials: ({ values, format, only }, token, signal) => file('/home/inventory/serials/export', { values, format, only }, token, signal),
  }
}
