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
    // kind (F02-E): ADMINISTRATIVE | LOST | COMPROMISED; only escalates. Decides what its pending sales may still import.
    revoke: (id, reason, token, kind) => send('POST', `/offline-devices/${encodeURIComponent(id)}/revoke`, { reason, ...(kind ? { kind } : {}) }, token),
  }
}
