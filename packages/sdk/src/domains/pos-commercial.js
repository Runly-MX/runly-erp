// POS commercial authority (F02-B): receipt series, folio ranges and terminal stock quotas. Administration only;
// devices fetch their own range/quota with their key (never through this client). No key material is returned.
export function createPosCommercialDomain({ request, withAuthHeaders }) {
  const send = (method, path, data, token) => request(path, { method, headers: withAuthHeaders(token), ...(data === undefined ? {} : { body: JSON.stringify(data) }) })
  const q = (params) => { const s = new URLSearchParams(Object.entries(params ?? {}).filter(([, v]) => v)).toString(); return s ? `?${s}` : '' }
  return {
    listSeries: (params, token) => send('GET', `/pos/commercial/series${q(params)}`, undefined, token),
    createSeries: (data, token) => send('POST', '/pos/commercial/series', data, token),
    revokeSeries: (id, token) => send('POST', `/pos/commercial/series/${encodeURIComponent(id)}/revoke`, {}, token),
    listQuotas: (params, token) => send('GET', `/pos/commercial/quotas${q(params)}`, undefined, token),
    quotaEvents: (id, token) => send('GET', `/pos/commercial/quotas/${encodeURIComponent(id)}/events`, undefined, token),
    assignQuota: (data, token) => send('POST', '/pos/commercial/quotas', data, token),
    returnQuota: (id, data, token) => send('POST', `/pos/commercial/quotas/${encodeURIComponent(id)}/return`, data, token),
    closeQuotaWithWriteOff: (id, data, token) => send('POST', `/pos/commercial/quotas/${encodeURIComponent(id)}/close-write-off`, data, token),
    // F02-D receipt profile: edits are versioned (send the loaded `version`) and only reach documents issued afterwards.
    getReceiptProfile: (token) => send('GET', '/pos/commercial/receipt-profile', undefined, token),
    updateReceiptProfile: (data, token) => send('PUT', '/pos/commercial/receipt-profile', data, token),
    previewReceiptProfile: (data, token) => send('POST', '/pos/commercial/receipt-profile/preview', data, token),
    // F05-B Ticket Designer: drafts (send the loaded draftRevision), immutable published versions and assignments.
    listReceiptTemplates: (token) => send('GET', '/pos/commercial/receipt-templates', undefined, token),
    createReceiptTemplate: (data, token) => send('POST', '/pos/commercial/receipt-templates', data, token),
    importReceiptTemplate: (data, token) => send('POST', '/pos/commercial/receipt-templates/import', data, token),
    getReceiptTemplate: (id, token) => send('GET', `/pos/commercial/receipt-templates/${encodeURIComponent(id)}`, undefined, token),
    updateReceiptTemplate: (id, data, token) => send('PUT', `/pos/commercial/receipt-templates/${encodeURIComponent(id)}`, data, token),
    publishReceiptTemplate: (id, data, token) => send('POST', `/pos/commercial/receipt-templates/${encodeURIComponent(id)}/publish`, data, token),
    archiveReceiptTemplate: (id, token) => send('POST', `/pos/commercial/receipt-templates/${encodeURIComponent(id)}/archive`, {}, token),
    exportReceiptTemplate: (id, params, token) => send('GET', `/pos/commercial/receipt-templates/${encodeURIComponent(id)}/export${q(params)}`, undefined, token),
    assignReceiptTemplate: (data, token) => send('PUT', '/pos/commercial/receipt-templates/assignments', data, token),
    // F02-E offline terminal synchronization: reconciliation center and supervised recovery of revoked devices.
    syncTerminals: (token) => send('GET', '/pos/commercial/sync/terminals', undefined, token),
    syncInbox: (params, token) => send('GET', `/pos/commercial/sync/inbox${q(params)}`, undefined, token),
    syncInboxDetail: (id, token) => send('GET', `/pos/commercial/sync/inbox/${encodeURIComponent(id)}`, undefined, token),
    resolveSyncOp: (id, data, token) => send('POST', `/pos/commercial/sync/inbox/${encodeURIComponent(id)}/resolve`, data, token),
    listRecoveries: (params, token) => send('GET', `/pos/commercial/sync/recoveries${q(params)}`, undefined, token),
    authorizeRecovery: (data, token) => send('POST', '/pos/commercial/sync/recoveries', data, token),
    cancelRecovery: (id, token) => send('POST', `/pos/commercial/sync/recoveries/${encodeURIComponent(id)}/cancel`, {}, token),
    uploadRecoveryPackage: (id, pkg, token) => send('POST', `/pos/commercial/sync/recoveries/${encodeURIComponent(id)}/package`, pkg, token),
    // F02-E2: move refund authority of an offline sale from its revoked terminal to the instance (audited, never automatic).
    transferRefundAuthority: (orderId, data, token) => send('POST', `/pos/commercial/sync/orders/${encodeURIComponent(orderId)}/refund-authority`, data, token),
  }
}
