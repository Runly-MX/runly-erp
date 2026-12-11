package com.racoondevs.runlyerp.scan

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import androidx.core.content.ContextCompat

// F04-C: the Android side of [Registrar]. Registered at runtime only while a capture context is active and the activity
// is in the foreground (ScanCaptureSession decides). RECEIVER_EXPORTED is required because the sender is another app (the
// vendor's scanner service); Android 14+ makes that flag mandatory for dynamic receivers. Nothing is declared in the
// manifest, so the app is never started by a broadcast. Not wired to the Tauri webview yet (see the F04-C report).
class AndroidScanReceiver(private val context: Context) : Registrar {
    override fun register(action: String, onIntent: (String?, Map<String, Any?>, String?) -> Unit): () -> Unit {
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(c: Context, intent: Intent) {
                val bundle = intent.extras
                // Only String values are ever read by the parser; keep the rest out (no Parcelable unparceling here).
                val extras = bundle?.keySet()?.take(ScanIntentParser.MAX_EXTRAS + 1)?.associateWith { k -> bundle.getString(k) } ?: emptyMap()
                // API 34+: the platform can name the sender (null if it chose not to share); earlier: unknown.
                val sender = if (Build.VERSION.SDK_INT >= 34) sentFromPackage else null
                onIntent(intent.action, extras, sender)
            }
        }
        ContextCompat.registerReceiver(context, receiver, IntentFilter(action), ContextCompat.RECEIVER_EXPORTED)
        return { runCatching { context.unregisterReceiver(receiver) } }
    }
}
