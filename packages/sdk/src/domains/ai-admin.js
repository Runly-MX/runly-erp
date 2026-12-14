// MirAI 2.0 Block D: instance AI administration (providers, Gateway, budget, privacy, usage). Keys are write-only.
export function createAiAdminDomain({ request, withAuthHeaders }) {
  const send = (method, path, data, token) => request(path, { method, headers: withAuthHeaders(token), ...(data ? { body: JSON.stringify(data) } : {}), onlineOnly: true })
  const data = async (p) => (await p)?.data ?? null
  const diagnostics = (base) => ({
    effective: (token) => data(request(`${base}/effective`, { headers: withAuthHeaders(token), onlineOnly: true })),
    simulate: (input, token) => data(send('POST', `${base}/simulate`, input, token)),
    preview: (settings, revision, token) => data(send('POST', `${base}/preview`, { settings, revision }, token)),
    activity: (filters = {}, token, signal) => data(request(`${base}/activity?${new URLSearchParams(Object.entries(filters).filter(([,v])=>v!==''&&v!=null))}`, { headers: withAuthHeaders(token), onlineOnly:true, signal })),
    operation: (id, token) => data(request(`${base}/activity/${encodeURIComponent(id)}`, {headers:withAuthHeaders(token),onlineOnly:true})),
  })
  const capabilities = (base) => ({
    get: (token) => data(request(`${base}/capabilities`, { headers: withAuthHeaders(token), onlineOnly: true })),
    save: (body, token) => data(send('PUT', `${base}/capabilities`, body, token)),
  })
  return {
    ...diagnostics('/ai/admin'),
    capabilities: capabilities('/ai/admin'),
    get: (token) => data(request('/ai/admin/settings', { headers: withAuthHeaders(token), onlineOnly: true })),
    save: (settings, token, revision) => data(send('PUT', '/ai/admin/settings', { settings, revision }, token)),
    saveKey: (variant, key, token) => data(send('PUT', `/ai/admin/credentials/${variant}`, { key }, token)),
    removeKey: (variant, token) => data(send('DELETE', `/ai/admin/credentials/${variant}`, null, token)),
    test: (variant, token) => data(send('POST', `/ai/admin/test/${variant}`, null, token)),
    refreshCatalog: (token) => data(send('POST', '/ai/admin/catalog/refresh', null, token)),
    usage: ({ from, to } = {}, token) => data(request(`/ai/admin/usage?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })}`, { headers: withAuthHeaders(token), onlineOnly: true })),
    // D-MT: companies as the instance sees them, and the policy it sets over one (mode, shared-budget quota).
    companies: (token) => data(request('/ai/admin/companies', { headers: withAuthHeaders(token), onlineOnly: true })),
    setCompanyPolicy: (companyId, policy, token) => data(send('PUT', `/ai/admin/companies/${encodeURIComponent(companyId)}`, policy, token)),
    // D-MT: the active company's own AI (the server takes the company from the session, never from the call).
    company: {
      ...diagnostics('/ai/company'),
      capabilities: capabilities('/ai/company'),
      get: (token) => data(request('/ai/company/settings', { headers: withAuthHeaders(token), onlineOnly: true })),
      save: (mode, settings, token, revision) => data(send('PUT', '/ai/company/settings', { mode, settings, revision }, token)),
      saveKey: (variant, key, token) => data(send('PUT', `/ai/company/credentials/${variant}`, { key }, token)),
      removeKey: (variant, token) => data(send('DELETE', `/ai/company/credentials/${variant}`, null, token)),
      toggleKey: (variant, enabled, token) => data(send('PATCH', `/ai/company/credentials/${variant}`, { enabled }, token)),
      test: (variant, token) => data(send('POST', `/ai/company/test/${variant}`, null, token)),
      usage: ({ from, to } = {}, token) => data(request(`/ai/company/usage?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })}`, { headers: withAuthHeaders(token), onlineOnly: true })),
    },
  }
}
