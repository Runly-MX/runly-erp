// Runly Games (Bump F04/F05): access, rooms, tickets, invitations, settings and statistics over REST; the match itself
// runs on the games socket.
const id = (value) => encodeURIComponent(value)

export function createGamesDomain({ request, withAuthHeaders, baseUrl }) {
  const send = (method, path, data, token) => request(path, {
    method,
    headers: withAuthHeaders(token),
    onlineOnly: true,
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  })
  return {
    access: (token) => send('GET', '/games/bump/access', undefined, token),
    netCheck: (token) => send('GET', '/games/bump/net-check', undefined, token),
    createRoom: (token) => send('POST', '/games/bump/rooms', {}, token),
    ticket: (code, token) => send('POST', `/games/bump/rooms/${id(code)}/ticket`, {}, token),
    invite: (code, userIds, token) => send('POST', `/games/bump/rooms/${id(code)}/invite`, { userIds }, token),
    invitable: (token) => send('GET', '/games/bump/invitable', undefined, token),
    invitations: (token) => send('GET', '/games/bump/invitations', undefined, token),
    decline: (code, token) => send('POST', `/games/bump/invitations/${id(code)}/decline`, {}, token),
    settings: (token) => send('GET', '/games/bump/settings', undefined, token),
    // patch: { multiplayer?, leaderboards?, previewUserIds? } (company admins)
    saveSettings: (patch, token) => send('PUT', '/games/bump/settings', patch, token),
    setMultiplayer: (multiplayer, token) => send('PUT', '/games/bump/settings', { multiplayer }, token),
    history: (token) => send('GET', '/games/bump/history', undefined, token),
    stats: (token) => send('GET', '/games/bump/stats', undefined, token),
    leaderboard: (period, token) => send('GET', `/games/bump/leaderboard?period=${id(period)}`, undefined, token),
    setLeaderboardOptIn: (on, token) => send('PUT', '/games/bump/leaderboard/opt-in', { on }, token),
    // ws(s) URL of the games socket on the same API origin.
    socketUrl: (wsPath) => `${String(baseUrl).replace(/^http/, 'ws').replace(/\/+$/, '')}${wsPath}`,
  }
}
