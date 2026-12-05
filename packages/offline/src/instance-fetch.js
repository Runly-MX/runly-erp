// fetch for requests to the Runly instance (F01-B, D6 + D3). Wraps the platform fetch for the SDK and the
// blueprint renderer:
//   - requests outside the instance's API pass through untouched;
//   - a failed request (network error, gateway 502/503/504) asks the detector to probe at once, and a
//     received answer tells it the instance is reachable (no extra polling);
//   - GET requests for OFFLINE_READ resources are answered from the device while the instance is not
//     reachable, or when the request itself fails. Writes are never answered here (the SDK queues them).
// The runtime (detector, local reader, API base) is attached by OfflineProvider for the signed-in identity
// and detached on logout or identity change, after which every request passes through.
const GATEWAY_FAILURE = new Set([502, 503, 504])

export function createInstanceFetch({ baseFetch = (...args) => globalThis.fetch(...args) } = {}) {
  let runtime = null

  async function instanceFetch(input, init = {}) {
    const rt = runtime
    if (!rt) return baseFetch(input, init)
    const href = typeof input === 'string' ? input : input?.url ?? String(input)
    const base = rt.apiBaseUrl.replace(/\/+$/, '')
    if (!href.startsWith(`${base}/`)) return baseFetch(input, init)
    const method = String(init.method ?? input?.method ?? 'GET').toUpperCase()
    const local = rt.reader.match(href.slice(base.length), method)
    const companyHeader = new Headers(init.headers ?? input?.headers).get('X-Runly-Company-Id')
    const serveLocal = () => rt.reader.respond(local, { companyHeader })

    if (local && !rt.connectivity.isOnline()) return serveLocal()
    let response
    try {
      response = await baseFetch(input, init)
    } catch (err) {
      if (init.signal?.aborted) throw err
      rt.connectivity.reportFailure()
      if (local) return serveLocal()
      throw err
    }
    if (GATEWAY_FAILURE.has(response.status)) {
      rt.connectivity.reportFailure()
      if (local) return serveLocal()
    } else {
      rt.connectivity.reportSuccess()
    }
    return response
  }

  // runtime: { apiBaseUrl, connectivity: { isOnline, reportFailure, reportSuccess }, reader } or null.
  instanceFetch.attach = (next) => { runtime = next }
  instanceFetch.detach = (current) => { if (!current || runtime === current) runtime = null }
  return instanceFetch
}

// One per page: the SDK client and the renderer share it (apps/desktop/src/lib/runly.js).
export const instanceFetch = createInstanceFetch()
