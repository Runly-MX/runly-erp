// MirAI 2.0 Block D: instance AI administration (providers, Gateway, budget, privacy, usage). Keys are write-only.
export function createAiAdminDomain({ request, withAuthHeaders }) {
  const send = (method, path, data, token) => request(path, { method, headers: withAuthHeaders(token), ...(data ? { body: JSON.stringify(data) } : {}), onlineOnly: true })
  const data = async (p) => (await p)?.data ?? null
  return {
    get: (token) => data(request('/ai/admin/settings', { headers: withAuthHeaders(token), onlineOnly: true })),
    save: (settings, token) => data(send('PUT', '/ai/admin/settings', { settings }, token)),
    saveKey: (variant, key, token) => data(send('PUT', `/ai/admin/credentials/${variant}`, { key }, token)),
    removeKey: (variant, token) => data(send('DELETE', `/ai/admin/credentials/${variant}`, null, token)),
    test: (variant, token) => data(send('POST', `/ai/admin/test/${variant}`, null, token)),
    refreshCatalog: (token) => data(send('POST', '/ai/admin/catalog/refresh', null, token)),
    usage: ({ from, to } = {}, token) => data(request(`/ai/admin/usage?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })}`, { headers: withAuthHeaders(token), onlineOnly: true })),
  }
}
