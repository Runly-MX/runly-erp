// Boot requests must fail instead of hanging: a stalled mobile connection (a tab resumed from suspension,
// radio not ready) leaves fetch pending forever, and every boot gate waits for its request.
export class BootTimeoutError extends Error {
  constructor(label, ms) {
    super(`${label} sin respuesta tras ${ms} ms`)
    this.name = 'BootTimeoutError'
    this.code = 'BOOT_TIMEOUT'
  }
}

export function withTimeout(promise, ms, label = 'solicitud') {
  let timer
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new BootTimeoutError(label, ms)), ms) })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

// Network-level failures only (timeout, fetch TypeError). HTTP errors (401, 403, 5xx bodies) are never retried here.
export function isTransientNetworkError(error) {
  return error?.code === 'BOOT_TIMEOUT' || error instanceof TypeError
}

export async function requestWithRetry(run, { ms = 8000, attempts = 2, label } = {}) {
  let lastError
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await withTimeout(run(), ms, label)
    } catch (error) {
      lastError = error
      if (!isTransientNetworkError(error)) throw error
    }
  }
  throw lastError
}
