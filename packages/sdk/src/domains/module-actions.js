// Declarative actions of a Builder module (entity.actions): list what the signed-in person may run and run it.
// Thin wrapper over the generated routes <module>/<entities>/actions[/<key>] (docs/developers/acciones.md).
// The server is the authority: permissions, conditions, limits (100 records) and idempotency are enforced there.
export function createModuleActionsDomain({ request, withAuthHeaders }) {
  const base = (apiPath) => {
    if (!/^\/[a-z][a-z0-9_]*\/[a-z][a-z0-9_]*s$/.test(apiPath ?? '')) throw new Error('INVALID_API_PATH')
    return apiPath
  }
  return {
    // Actions the caller may run on this entity, with their parameters, placements and conditions.
    list: (token, apiPath) => request(`${base(apiPath)}/actions`, { headers: withAuthHeaders(token) }),
    // ids: up to the action's limit; params: validated by the server; idempotencyKey: 8-100 characters, one per distinct operation.
    run: (token, apiPath, key, { ids = [], params = {}, idempotencyKey } = {}) => {
      if (!/^[a-z][a-z0-9_]*$/.test(key ?? '')) throw new Error('INVALID_ACTION_KEY')
      return request(`${base(apiPath)}/actions/${key}`, {
        method: 'POST',
        headers: withAuthHeaders(token, { 'Content-Type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) }),
        body: JSON.stringify({ ids, params, ...(idempotencyKey ? { idempotencyKey } : {}) }),
      })
    },
  }
}
