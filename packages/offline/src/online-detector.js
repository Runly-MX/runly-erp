// Reachability of the Runly instance (F01-B, D6). navigator.onLine only says a network interface is up;
// it is true on a Wi-Fi without the server and says nothing about a server reachable on a LAN without
// internet. The answer comes from probing the instance itself (`/health`):
//   online       the instance answered
//   degraded     it answered with a server error (500/503): up, but writes would fail
//   unreachable  network up, no answer (timeout, connection refused, proxy 502/504)
//   offline      no network interface at all (no probe is sent)
// Probing is event driven (network change, tab shown, resume, a failed request) with a slow heartbeat
// while online and exponential backoff with jitter while not, so a lost server is not hammered.
const HEARTBEAT_MS = 60_000
const BACKOFF_BASE_MS = 5_000
const BACKOFF_MAX_MS = 60_000
const PROBE_TIMEOUT_MS = 5_000
const MIN_PROBE_GAP_MS = 2_000

const isDocumentHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'

export function classifyProbe(response) {
  if (!response) return 'unreachable'
  if (response.status === 502 || response.status === 504) return 'unreachable'
  if (response.status >= 500) return 'degraded'
  return 'online'
}

export function backoffDelay(failures, random = Math.random) {
  const base = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, failures - 1))
  return Math.round(base * (0.8 + random() * 0.4))
}

export class OnlineDetector {
  constructor({
    getNavigatorOnline = () => (typeof navigator !== 'undefined' ? navigator.onLine : true),
    probeUrl = null,
    fetchImpl = (...args) => globalThis.fetch(...args),
    timers = { setTimeout: (...a) => globalThis.setTimeout(...a), clearTimeout: (...a) => globalThis.clearTimeout(...a) },
    now = () => Date.now(),
    random = Math.random,
  } = {}) {
    this._getNavigatorOnline = getNavigatorOnline
    this._probeUrl = probeUrl
    this._fetch = fetchImpl
    this._timers = timers
    this._now = now
    this._random = random
    this._callbacks = []
    // Until the first probe answers, trust the interface: a cold start with network is assumed online.
    this._status = getNavigatorOnline() ? 'online' : 'offline'
    this._failures = 0
    this._timer = null
    this._probing = null
    this._lastProbeAt = 0
    this._destroyed = false

    this._handleOnline = () => this._probeSoon(0)
    this._handleOffline = () => this._set('offline')
    this._handleVisibility = () => { if (!isDocumentHidden()) this._probeSoon(0) }
    this._handlePageShow = (event) => { if (event?.persisted) this._probeSoon(0) }
    this._handleConnection = () => this._probeSoon(0)

    if (typeof window !== 'undefined') {
      window.addEventListener('online', this._handleOnline)
      window.addEventListener('offline', this._handleOffline)
      window.addEventListener('pageshow', this._handlePageShow)
    }
    this._connection = typeof navigator !== 'undefined' ? navigator.connection ?? null : null
    this._connection?.addEventListener?.('change', this._handleConnection)
    if (probeUrl) {
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this._handleVisibility)
      this._schedule()
    }
  }

  status() { return this._status }

  // Reachable enough to send requests to: only a server that answered normally.
  isOnline() { return this._status === 'online' }

  onChange(callback) { this._callbacks.push(callback) }

  destroy() {
    this._destroyed = true
    this._callbacks = []
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this._handleOnline)
      window.removeEventListener('offline', this._handleOffline)
      window.removeEventListener('pageshow', this._handlePageShow)
    }
    this._connection?.removeEventListener?.('change', this._handleConnection)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this._handleVisibility)
    if (this._timer) this._timers.clearTimeout(this._timer)
    this._timer = null
    // A probe still in flight (company change, sign-out, unmount) is cancelled instead of outliving the detector.
    this._controller?.abort()
  }

  // A request to the instance failed at the network level or through a gateway: check now.
  reportFailure() { this._probeSoon(MIN_PROBE_GAP_MS) }

  // A request got an answer from the instance: it is reachable, no probe needed.
  reportSuccess() {
    if (this._status !== 'online' && this._getNavigatorOnline()) { this._failures = 0; this._set('online'); this._schedule() }
  }

  // Manual reconnect: probes right away. Resolves to the resulting online state.
  async checkNow() {
    if (!this._probeUrl) {
      this._set(this._getNavigatorOnline() ? 'online' : 'offline')
      return this.isOnline()
    }
    await this._probe()
    return this.isOnline()
  }

  _set(status) {
    if (this._destroyed || status === this._status) return
    this._status = status
    for (const cb of this._callbacks) {
      try { cb(status === 'online', status) } catch {}
    }
  }

  _schedule() {
    if (!this._probeUrl || this._destroyed) return
    if (this._timer) this._timers.clearTimeout(this._timer)
    const delay = this._status === 'online' ? HEARTBEAT_MS : backoffDelay(this._failures, this._random)
    this._timer = this._timers.setTimeout(() => {
      this._timer = null
      // Hidden tabs skip the heartbeat; showing the tab probes at once.
      if (isDocumentHidden() && this._status === 'online') this._schedule()
      else this._probe()
    }, delay)
  }

  // Coalesces bursts: at most one probe per `gap` (several failing requests cause one probe).
  _probeSoon(gap) {
    if (!this._probeUrl) { this._set(this._getNavigatorOnline() ? 'online' : 'offline'); return }
    if (this._probing) return
    const wait = Math.max(0, this._lastProbeAt + gap - this._now())
    if (wait === 0) { this._probe(); return }
    if (this._timer) this._timers.clearTimeout(this._timer)
    this._timer = this._timers.setTimeout(() => { this._timer = null; this._probe() }, wait)
  }

  _probe() {
    if (this._probing) return this._probing
    if (!this._probeUrl || this._destroyed) return Promise.resolve()
    this._probing = (async () => {
      this._lastProbeAt = this._now()
      let status
      if (!this._getNavigatorOnline()) {
        status = 'offline'
      } else {
        const controller = new AbortController()
        this._controller = controller
        const timer = this._timers.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
        try {
          status = classifyProbe(await this._fetch(this._probeUrl, { method: 'HEAD', cache: 'no-store', signal: controller.signal }))
        } catch {
          status = 'unreachable'
        } finally {
          this._timers.clearTimeout(timer)
          if (this._controller === controller) this._controller = null
        }
      }
      this._failures = status === 'online' ? 0 : this._failures + 1
      this._set(status)
    })().finally(() => {
      this._probing = null
      this._schedule()
    })
    return this._probing
  }
}
