// F05-A Commerce Analytics (/pos/analytics/*). Read-only; every call is online (the report is the server's, never a local guess).
export function createPosAnalyticsDomain({ request, requestBlob, withAuthHeaders, toQueryString }) {
  const get = (path, query, token) => request(`/pos/analytics/${path}${toQueryString(query)}`, { headers: withAuthHeaders(token), onlineOnly: true });
  return {
    overview: (query, token) => get('overview', query, token),
    sales: (query, token) => get('sales', query, token),
    transactions: (query, token) => get('transactions', query, token),
    transaction: (id, token) => get(`transactions/${encodeURIComponent(id)}`, undefined, token),
    returns: (query, token) => get('returns', query, token),
    cancellations: (query, token) => get('cancellations', query, token),
    cash: (query, token) => get('cash', query, token),
    inventory: (query, token) => get('inventory', query, token),
    waste: (query, token) => get('waste', query, token),
    profitability: (query, token) => get('profitability', query, token),
    costs: (query, token) => get('costs', query, token),
    setCost: (productId, body, token) => request(`/pos/analytics/costs/${encodeURIComponent(productId)}`, { method: 'PUT', headers: withAuthHeaders(token), body: JSON.stringify(body), onlineOnly: true }),
    setProductMeta: (productId, body, token) => request(`/pos/analytics/products/${encodeURIComponent(productId)}`, { method: 'PATCH', headers: withAuthHeaders(token), body: JSON.stringify(body), onlineOnly: true }),
    backfillCosts: (body, token) => request('/pos/analytics/costs/backfill', { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify(body), onlineOnly: true }),
    exportReport: (query, token) => requestBlob(`/pos/analytics/export${toQueryString(query)}`, { headers: withAuthHeaders(token) }),
  };
}
