// F05-C customers, credit book (receivables) and points. Online only: balances are the server's books.
export function createPosCustomersDomain({ request, withAuthHeaders, toQueryString }) {
  const call = (path, token, init = {}) => request(path, { ...init, headers: withAuthHeaders(token, init.headers), onlineOnly: true });
  const body = (method, data, headers) => ({ method, headers, body: JSON.stringify(data) });
  return {
    list: (query, token) => call(`/pos/customers${toQueryString(query)}`, token),
    saveProfile: (contactId, data, token) => call(`/pos/customers/${encodeURIComponent(contactId)}/profile`, token, body('PUT', data)),
    statement: (contactId, query, token) => call(`/pos/customers/${encodeURIComponent(contactId)}/statement${toQueryString(query)}`, token),
    history: (contactId, token) => call(`/pos/customers/${encodeURIComponent(contactId)}/history`, token),
    pay: (contactId, data, token, idempotencyKey) => call(`/pos/customers/${encodeURIComponent(contactId)}/payments`, token, body('POST', data, { 'Idempotency-Key': idempotencyKey })),
    quotes: (query, token) => call(`/pos/quotes${toQueryString(query)}`, token),
    createQuote: (data, token) => call('/pos/quotes', token, body('POST', data)),
    quoteAction: (id, action, data, token) => call(`/pos/quotes/${encodeURIComponent(id)}/${action}`, token, body('POST', data ?? {})),
    layaways: (query, token) => call(`/pos/layaways${toQueryString(query)}`, token),
    createLayaway: (data, token) => call('/pos/layaways', token, body('POST', data)),
    layawayAction: (orderId, action, data, token) => call(`/pos/layaways/${encodeURIComponent(orderId)}/${action}`, token, body('POST', data ?? {})),
    // AirFlow closure: card reconciliation, transfer verification (four-eyes) and register holds without a sale.
    reviews: (query, token) => call(`/pos/payment-reviews${toQueryString(query)}`, token),
    decideReview: (id, data, token) => call(`/pos/payment-reviews/${encodeURIComponent(id)}/decide`, token, body('POST', data)),
    reconcileCards: (data, token) => call('/pos/payment-reviews/reconcile', token, body('POST', data)),
    releaseHold: (id, data, token) => call(`/pos/payment-reviews/${encodeURIComponent(id)}/release`, token, body('POST', data ?? {})),
    requestTransfer: (orderId, data, token) => call(`/pos/orders/${encodeURIComponent(orderId)}/transfer-requests`, token, body('POST', data)),
    requestAbonoTransfer: (contactId, data, token) => call(`/pos/customers/${encodeURIComponent(contactId)}/transfer-requests`, token, body('POST', data)),
    transferRequest: (id, token) => call(`/pos/transfer-requests/${encodeURIComponent(id)}`, token),
    loyaltySettings: (token) => call('/pos/loyalty/settings', token),
    saveLoyaltySettings: (data, token) => call('/pos/loyalty/settings', token, body('PUT', data)),
  };
}
