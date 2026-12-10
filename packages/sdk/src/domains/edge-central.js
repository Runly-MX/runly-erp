// F03-C: establishment Edges linked to this instance (administration). The Edge itself talks to /edge-central/edge/*
// with its own signed requests; nothing here is usable by an Edge or a terminal.
export function createEdgeCentralDomain({ request, withAuthHeaders }) {
  const send = (method, path, data, token) => request(path, {
    method,
    headers: withAuthHeaders(token),
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  })
  const edge = (id) => `/edge-central/admin/edges/${encodeURIComponent(id)}`
  return {
    list: (token) => send('GET', '/edge-central/admin/edges', undefined, token),
    register: (input, token) => send('POST', '/edge-central/admin/edges', input, token),
    approve: (id, caFingerprint, token) => send('POST', `${edge(id)}/approve`, { caFingerprint }, token),
    revoke: (id, input, token) => send('POST', `${edge(id)}/revoke`, input, token),
    replaceServer: (id, input, token) => send('POST', `${edge(id)}/replace`, input, token),
    rotateGeneration: (id, reason, token) => send('POST', `${edge(id)}/rotate`, { reason }, token),
    authorizeRecovery: (id, reason, token) => send('POST', `${edge(id)}/recovery`, { reason }, token),
    assignStock: (id, input, token) => send('POST', `${edge(id)}/stock`, input, token),
    requestRelease: (delegationId, input, token) => send('POST', `/edge-central/admin/stock/${encodeURIComponent(delegationId)}/release`, input, token),
    delegateFolios: (id, input, token) => send('POST', `${edge(id)}/folios`, input, token),
    receipts: (params, token) => send('GET', `/edge-central/admin/receipts?${new URLSearchParams(Object.entries(params ?? {}).filter(([, v]) => v))}`, undefined, token),
    resolveReceipt: (id, input, token) => send('POST', `/edge-central/admin/receipts/${encodeURIComponent(id)}/resolve`, input, token),
  }
}
