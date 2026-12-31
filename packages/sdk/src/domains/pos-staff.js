// Point of Sale staff (HR employees who operate registers). Online only.
export function createPosStaffDomain({ request, withAuthHeaders, toQueryString }) {
  const call = (path, token, method, data) => request(path, { ...(method ? { method, ...(data ? { body: JSON.stringify(data) } : {}) } : {}), headers: withAuthHeaders(token), onlineOnly: true });
  const id = encodeURIComponent;
  return {
    list: (token) => call('/pos/staff', token),
    candidates: (q, token) => call(`/pos/staff/candidates${toQueryString({ q })}`, token),
    add: (body, token) => call('/pos/staff', token, 'POST', body),
    update: (staffId, body, token) => call(`/pos/staff/${id(staffId)}`, token, 'PATCH', body),
    remove: (staffId, token) => call(`/pos/staff/${id(staffId)}`, token, 'DELETE'),
  };
}
