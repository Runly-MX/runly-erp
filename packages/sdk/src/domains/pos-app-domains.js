// F06a: hostnames of the independent POS shell. `hostInfo` is public (no token): the answer depends only on the
// host the browser is on, resolved by the API; never on a parameter.
export function createPosAppDomainsDomain({ request, withAuthHeaders }) {
  const call = (path, token, init = {}) => request(path, { ...init, headers: withAuthHeaders(token, init.headers), onlineOnly: true });
  const post = (data) => ({ method: 'POST', body: JSON.stringify(data ?? {}) });
  const one = (hostname) => `/pos/app-domains/${encodeURIComponent(hostname)}`;
  return {
    hostInfo: () => request('/public/pos/host', { onlineOnly: true }),
    list: (token) => call('/pos/app-domains', token),
    claimSubdomain: (slug, token) => call('/pos/app-domains/subdomain', token, post({ slug })),
    addCustom: (hostname, token) => call('/pos/app-domains', token, post({ hostname })),
    status: (hostname, token) => call(one(hostname), token),
    verify: (hostname, token) => call(`${one(hostname)}/verify`, token, post()),
    checkHttps: (hostname, token) => call(`${one(hostname)}/check-https`, token, post()),
    release: (hostname, token) => call(`${one(hostname)}/release`, token, post()),
  };
}
