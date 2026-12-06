// Offline devices (F01-C/F01-E): administration view. Provisioning is started on the device itself (it holds
// the key); the instance only lists, shows validity and revokes. No key material is ever returned.
export function createOfflineDevicesDomain({ request, withAuthHeaders }) {
  const send = (method, path, data, token) => request(path, {
    method,
    headers: withAuthHeaders(token),
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  })
  return {
    list: (token) => send('GET', '/offline-devices', undefined, token),
    revoke: (id, reason, token) => send('POST', `/offline-devices/${encodeURIComponent(id)}/revoke`, { reason }, token),
  }
}
