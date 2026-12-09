// Runly Games realtime (Bump F04): rooms and connection tickets over REST; the match itself runs on the games socket.
const id = (value) => encodeURIComponent(value)

export function createGamesDomain({ request, withAuthHeaders, baseUrl }) {
  const send = (method, path, data, token) => request(path, {
    method,
    headers: withAuthHeaders(token),
    onlineOnly: true,
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  })
  return {
    netCheck: (token) => send('GET', '/games/bump/net-check', undefined, token),
    createRoom: (token) => send('POST', '/games/bump/rooms', {}, token),
    ticket: (code, token) => send('POST', `/games/bump/rooms/${id(code)}/ticket`, {}, token),
    invite: (code, userIds, token) => send('POST', `/games/bump/rooms/${id(code)}/invite`, { userIds }, token),
    settings: (token) => send('GET', '/games/bump/settings', undefined, token),
    setMultiplayer: (multiplayer, token) => send('PUT', '/games/bump/settings', { multiplayer }, token),
    history: (token) => send('GET', '/games/bump/history', undefined, token),
    // ws(s) URL of the games socket on the same API origin.
    socketUrl: (wsPath) => `${String(baseUrl).replace(/^http/, 'ws').replace(/\/+$/, '')}${wsPath}`,
  }
}
