package com.racoondevs.runlyerp.scan

// F04-C: reads from an industrial Android scanner delivered as a broadcast intent. Pure Kotlin (no Android types), so the
// rules are unit-tested on the JVM. It produces the input of the shared Scan Engine (packages/core/src/scan, contract
// runly.scan-event/v1): origin and transport ANDROID_INTENT, the raw text exactly as received, and a symbology only when
// the vendor reported one we can map. Nothing else is guessed (no device id, no model).
//
// Vendor names below are ONLY the ones verified in public vendor documentation:
//  - Zebra DataWedge Intent Output (techdocs.zebra.com/datawedge/latest/guide/output/intent): extras
//    com.symbol.datawedge.data_string, com.symbol.datawedge.label_type, com.symbol.datawedge.source. The ACTION is whatever
//    the administrator typed in the DataWedge profile, so it is configuration here, never a hard-coded guess.
//  - Any other vendor (Honeywell, Datalogic, Urovo, Newland, ...): GENERIC, with action and extra keys taken from the
//    terminal's configuration as the vendor's own tool shows them. No vendor extra name is invented in code.

enum class IntentVendor { DATAWEDGE, GENERIC }

/** What a configured intent source looks like. Built only through [IntentScanConfig.of], which validates it. */
class IntentScanConfig private constructor(
    val vendor: IntentVendor,
    val action: String,
    val dataKey: String,
    val symbologyKey: String?,
    val sourceKey: String?,
    /** Packages allowed to send (checked when Android tells us the sender, API 34+). Empty = sender not restricted. */
    val allowedSenders: Set<String>,
) {
    companion object {
        const val DW_DATA = "com.symbol.datawedge.data_string"
        const val DW_LABEL = "com.symbol.datawedge.label_type"
        const val DW_SOURCE = "com.symbol.datawedge.source"
        private val NAME = Regex("^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_]+)+$")

        /** DataWedge: only the action is configurable (as set in the DataWedge profile); the extras are Zebra's. */
        fun dataWedge(action: String, allowedSenders: Set<String> = emptySet()) = of(IntentVendor.DATAWEDGE, action, DW_DATA, DW_LABEL, DW_SOURCE, allowedSenders)

        /** Returns null for an invalid configuration (an action or key that is not a dotted Java-style name, or too long). */
        fun of(vendor: IntentVendor, action: String, dataKey: String, symbologyKey: String?, sourceKey: String?, allowedSenders: Set<String> = emptySet()): IntentScanConfig? {
            val names = listOfNotNull(action, dataKey, symbologyKey, sourceKey) + allowedSenders
            if (names.any { it.length > 128 || !NAME.matches(it) }) return null
            if (allowedSenders.size > 8) return null
            return IntentScanConfig(vendor, action, dataKey, symbologyKey, sourceKey, allowedSenders)
        }
    }
}

/** The Scan Engine `submit()` input. `senderVerified` is false when Android did not say who sent it (before API 34). */
data class ScanRead(
    val eventId: String,
    val raw: String,
    val symbology: String?,
    val vendorLabel: String?,
    val sourceKind: String?,
    val senderVerified: Boolean,
) {
    val origin = "ANDROID_INTENT"
    val transport = "ANDROID_INTENT"
}

sealed class ParseResult {
    data class Accepted(val read: ScanRead) : ParseResult()
    data class Rejected(val reason: String) : ParseResult()
}

object ScanIntentParser {
    const val MAX_LENGTH = 256 // same limit as the engine (SCAN_LIMITS.maxLength)
    const val MAX_EXTRAS = 32
    private const val GS = '\u001d' // GS1 group separator: data, not a control character

    /** Engine symbology names (packages/core + Rust SYMBOLOGIES), compared without separators. */
    private val KNOWN = listOf("EAN13", "EAN8", "UPCA", "UPCE", "CODE128", "CODE39", "QR", "DATAMATRIX", "GS1_128").associateBy { it.replace("_", "") }

    /** DataWedge reports e.g. "LABEL-TYPE-EAN13" (the exact form varies by DataWedge version): the label maps only when,
     *  without "LABEL-TYPE-" and separators, it IS an engine symbology. Anything else stays null (vendorLabel keeps it). */
    fun dataWedgeSymbology(label: String): String? = KNOWN[label.uppercase().removePrefix("LABEL-TYPE-").replace("-", "").replace("_", "")]

    /**
     * @param action        the received intent's action
     * @param extras        the intent extras (any value type; only String values are read)
     * @param senderPackage the sender when the platform reports it (API 34+ getSentFromPackage), else null
     */
    fun parse(config: IntentScanConfig, action: String?, extras: Map<String, Any?>, senderPackage: String?, eventId: String): ParseResult {
        if (action != config.action) return ParseResult.Rejected("ACTION_MISMATCH")
        if (extras.size > MAX_EXTRAS) return ParseResult.Rejected("TOO_MANY_EXTRAS")
        if (config.allowedSenders.isNotEmpty() && senderPackage != null && senderPackage !in config.allowedSenders) return ParseResult.Rejected("SENDER_NOT_ALLOWED")
        val raw = extras[config.dataKey] as? String ?: return ParseResult.Rejected(if (extras.containsKey(config.dataKey)) "DATA_NOT_TEXT" else "NO_DATA")
        if (raw.isEmpty()) return ParseResult.Rejected("EMPTY")
        if (raw.length > MAX_LENGTH) return ParseResult.Rejected("TOO_LONG")
        // Surrounding CR/LF/TAB (a configured suffix) are allowed like in the engine; any other control character is not.
        if (raw.trim('\r', '\n', '\t', ' ').any { (it < ' ' && it != GS) || it in '\u007f'..'\u009f' }) return ParseResult.Rejected("CONTROL_CHARS")
        val label = (config.symbologyKey?.let { extras[it] } as? String)?.takeIf { it.length <= 64 && it.all { c -> c.isLetterOrDigit() || c == '-' || c == '_' } }
        val source = (config.sourceKey?.let { extras[it] } as? String)?.takeIf { it.length <= 32 && it.all { c -> c.isLetterOrDigit() || c == '_' } }
        val symbology = if (config.vendor == IntentVendor.DATAWEDGE) label?.let { dataWedgeSymbology(it) } else null
        val verified = senderPackage != null && (config.allowedSenders.isEmpty() || senderPackage in config.allowedSenders)
        return ParseResult.Accepted(ScanRead(eventId, raw, symbology, label, source, verified))
    }
}
