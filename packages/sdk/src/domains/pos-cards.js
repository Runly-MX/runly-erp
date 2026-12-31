// Card terminals: the connected account, the terminal of each register, charges and refunds. Online only: the provider decides.
export function createPosCardsDomain({ request, withAuthHeaders, toQueryString }) {
  const call = (path, token, method, data) => request(path, { ...(method ? { method, body: JSON.stringify(data ?? {}) } : {}), headers: withAuthHeaders(token), onlineOnly: true });
  const id = encodeURIComponent;
  return {
    settings: (token) => call('/pos/card-terminals', token),
    connect: (data, token) => call('/pos/card-terminals/account', token, 'PUT', data),
    disconnect: (provider, token) => call(`/pos/card-terminals/account${toQueryString({ provider })}`, token, 'DELETE'),
    sync: (token) => call('/pos/card-terminals/sync', token, 'POST'),
    assign: (readerId, terminalId, token) => call(`/pos/card-terminals/readers/${id(readerId)}`, token, 'PUT', { terminalId }),
    context: (query, token) => call(`/pos/card-charges/context${toQueryString(query)}`, token),
    start: (data, token) => call('/pos/card-charges', token, 'POST', data),
    status: (chargeId, token) => call(`/pos/card-charges/${id(chargeId)}`, token),
    cancel: (chargeId, token) => call(`/pos/card-charges/${id(chargeId)}/cancel`, token, 'POST'),
    simulate: (chargeId, approved, token) => call(`/pos/card-charges/${id(chargeId)}/simulate`, token, 'POST', { approved }),
    pending: (token) => call('/pos/card-charges/pending', token),
    refundUnused: (chargeId, token) => call(`/pos/card-charges/${id(chargeId)}/refund`, token, 'POST'),
    close: (chargeId, note, token) => call(`/pos/card-charges/${id(chargeId)}/close`, token, 'POST', { note }),
    refundable: (paymentId, token) => call(`/pos/payments/${id(paymentId)}/card-charge`, token),
    refund: (paymentId, amount, token) => call(`/pos/payments/${id(paymentId)}/card-refund`, token, 'POST', { amount }),
  };
}
