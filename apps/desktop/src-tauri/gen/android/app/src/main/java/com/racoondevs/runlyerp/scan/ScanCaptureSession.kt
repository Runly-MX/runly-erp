package com.racoondevs.runlyerp.scan

// F04-C: when the app may listen for scanner intents. The receiver exists ONLY while a capture context is held AND the
// activity is in the foreground: acquire + resume registers it, release / pause / identity change unregisters it. A read
// is only ever handed to the active context as input for the Scan Engine; it grants nothing (no printing, drawer, files,
// shell or admin), and a broadcast is never a commercial authorization. Pure Kotlin: Android registration sits behind
// [Registrar] (see AndroidScanReceiver), so the lifecycle is unit-tested on the JVM.

/** Registers one receiver for one action. The real implementation is exported (another app, the vendor's scanner
 *  service, must reach it) but registered dynamically, never declared in the manifest. */
fun interface Registrar {
    fun register(action: String, onIntent: (action: String?, extras: Map<String, Any?>, sender: String?) -> Unit): () -> Unit
}

class ScanCaptureSession(
    private val config: IntentScanConfig,
    private val registrar: Registrar,
    private val deliver: (contextId: String, read: ScanRead) -> Unit,
    private val clock: () -> Long = { System.currentTimeMillis() },
    private val newId: () -> String = { java.util.UUID.randomUUID().toString() },
    /** Most reads accepted per second; a flood (a stuck trigger, a hostile sender) is dropped, never queued. */
    private val maxPerSecond: Int = 20,
) {
    private var context: String? = null
    private var identity: String? = null
    private var foreground = false
    private var unregister: (() -> Unit)? = null
    private val window = ArrayDeque<Long>()
    val rejected = mutableMapOf<String, Int>()
    val registered get() = unregister != null

    /** A screen takes the scanner. The same id again is a no-op (no duplicate receiver after a remount). */
    @Synchronized fun acquire(contextId: String, identityKey: String) {
        if (identity != null && identity != identityKey) dropAll()
        identity = identityKey; context = contextId; sync()
    }

    /** Only the holder can release (a stale release from an old screen does nothing). */
    @Synchronized fun release(contextId: String) { if (context == contextId) { context = null; sync() } }

    /** Company or user changed: nothing acquired before survives. */
    @Synchronized fun setIdentity(identityKey: String?) { if (identityKey != identity) { dropAll(); identity = identityKey } }

    @Synchronized fun onResume() { foreground = true; sync() }
    @Synchronized fun onPause() { foreground = false; sync() }

    private fun dropAll() { context = null; sync() }

    private fun sync() {
        val want = foreground && context != null
        if (want && unregister == null) unregister = registrar.register(config.action, ::onIntent)
        if (!want && unregister != null) { unregister?.invoke(); unregister = null }
    }

    private fun reject(reason: String) { rejected[reason] = (rejected[reason] ?: 0) + 1 }

    @Synchronized private fun onIntent(action: String?, extras: Map<String, Any?>, sender: String?) {
        val ctx = context
        if (ctx == null || !foreground) return reject("NO_CONTEXT") // a late broadcast after release/pause goes nowhere
        val now = clock()
        while (window.isNotEmpty() && now - window.first() >= 1000) window.removeFirst()
        if (window.size >= maxPerSecond) return reject("RATE_LIMITED")
        when (val r = ScanIntentParser.parse(config, action, extras, sender, newId())) {
            is ParseResult.Rejected -> reject(r.reason)
            is ParseResult.Accepted -> { window.addLast(now); deliver(ctx, r.read) }
        }
    }
}
