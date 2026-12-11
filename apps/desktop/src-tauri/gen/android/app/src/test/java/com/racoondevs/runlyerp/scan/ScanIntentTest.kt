package com.racoondevs.runlyerp.scan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// F04-C JVM unit tests: parser rules and the capture lifecycle with a fake Registrar. Evidence kind: unit test only (no
// emulator, no device, no DataWedge). The action below is a lab value, as an administrator would type it in DataWedge.
class ScanIntentTest {
    private val action = "mx.runly.lab.SCAN"
    private val dw = IntentScanConfig.dataWedge(action, setOf("com.symbol.datawedge"))!!
    private fun dwExtras(data: Any?, label: String? = "LABEL-TYPE-EAN13") = mapOf(IntentScanConfig.DW_DATA to data, IntentScanConfig.DW_LABEL to label, IntentScanConfig.DW_SOURCE to "scanner")
    private fun parse(extras: Map<String, Any?>, a: String? = action, sender: String? = null) = ScanIntentParser.parse(dw, a, extras, sender, "e1")

    @Test fun keepsRawTextAndMapsOnlyKnownSymbologies() {
        val r = (parse(dwExtras("0075012345678")) as ParseResult.Accepted).read
        assertEquals("0075012345678", r.raw); assertEquals("EAN13", r.symbology); assertEquals("ANDROID_INTENT", r.origin); assertEquals("scanner", r.sourceKind)
        assertFalse("sender unknown before API 34", r.senderVerified)
        val odd = (parse(dwExtras("SN-ab12", "LABEL-TYPE-SOMETHING-NEW")) as ParseResult.Accepted).read
        assertNull("an unknown label is never guessed", odd.symbology); assertEquals("LABEL-TYPE-SOMETHING-NEW", odd.vendorLabel); assertEquals("SN-ab12", odd.raw)
        assertEquals("GS1_128", ScanIntentParser.dataWedgeSymbology("LABEL-TYPE-GS1-128"))
        assertTrue((parse(dwExtras("01\u001d10ABC")) is ParseResult.Accepted))
    }

    @Test fun rejectsMalformedOrForeignInput() {
        fun reason(r: ParseResult) = (r as ParseResult.Rejected).reason
        assertEquals("ACTION_MISMATCH", reason(parse(dwExtras("123456"), a = "android.intent.action.BOOT_COMPLETED")))
        assertEquals("NO_DATA", reason(parse(mapOf("x" to "1"))))
        assertEquals("DATA_NOT_TEXT", reason(parse(dwExtras(12345))))
        assertEquals("EMPTY", reason(parse(dwExtras(""))))
        assertEquals("TOO_LONG", reason(parse(dwExtras("7".repeat(257)))))
        assertEquals("CONTROL_CHARS", reason(parse(dwExtras("750\u0007111"))))
        assertEquals("TOO_MANY_EXTRAS", reason(parse((1..40).associate { "k$it" to "v" })))
        assertEquals("SENDER_NOT_ALLOWED", reason(parse(dwExtras("123456"), sender = "com.example.other")))
        assertTrue((parse(dwExtras("123456"), sender = "com.symbol.datawedge") as ParseResult.Accepted).read.senderVerified)
        assertNull("invalid configuration is refused", IntentScanConfig.of(IntentVendor.GENERIC, "not an action", "data", null, null))
        assertNull(IntentScanConfig.of(IntentVendor.GENERIC, action, "a;rm -rf", null, null))
    }

    @Test fun genericVendorUsesConfiguredKeysAndNeverInventsSymbology() {
        val g = IntentScanConfig.of(IntentVendor.GENERIC, "com.example.vendor.SCAN", "com.example.vendor.data", "com.example.vendor.type", null)!!
        val r = (ScanIntentParser.parse(g, "com.example.vendor.SCAN", mapOf("com.example.vendor.data" to "ABC-001", "com.example.vendor.type" to "EAN13"), null, "e2") as ParseResult.Accepted).read
        assertEquals("ABC-001", r.raw); assertNull(r.symbology); assertEquals("EAN13", r.vendorLabel)
    }

    private class FakeRegistrar : Registrar {
        var active = 0; var registrations = 0
        var handler: ((String?, Map<String, Any?>, String?) -> Unit)? = null
        override fun register(action: String, onIntent: (String?, Map<String, Any?>, String?) -> Unit): () -> Unit {
            active++; registrations++; handler = onIntent
            return { active--; handler = null }
        }
    }

    @Test fun receiverExistsOnlyWithAContextInTheForeground() {
        val reg = FakeRegistrar(); val got = mutableListOf<Pair<String, String>>()
        var t = 0L
        val s = ScanCaptureSession(dw, reg, { c, r -> got += c to r.raw }, clock = { t })
        s.acquire("inventory.lookup", "c1|u1"); assertEquals("no receiver in the background", 0, reg.active)
        s.onResume(); assertEquals(1, reg.active)
        s.acquire("inventory.lookup", "c1|u1"); assertEquals("re-acquire: no duplicate receiver", 1, reg.registrations)
        val h = reg.handler!!
        h(action, dwExtras("7501"), null); h(action, dwExtras("7501"), null)
        assertEquals("the same code twice is two reads (the consumer decides)", listOf("inventory.lookup" to "7501", "inventory.lookup" to "7501"), got)
        s.onPause(); assertEquals(0, reg.active)
        h(action, dwExtras("late"), null); assertEquals("a late broadcast after pause goes nowhere", 2, got.size)
        s.onResume(); s.release("other.screen"); assertEquals("a stale release does nothing", 1, reg.active)
        s.release("inventory.lookup"); assertEquals(0, reg.active)
        s.acquire("inventory.lookup", "c1|u1"); assertEquals(1, reg.active)
        s.setIdentity("c2|u1"); assertEquals("company change drops the context and the receiver", 0, reg.active)
        s.acquire("pos.sale", "c2|u1"); val h2 = reg.handler!!
        repeat(30) { h2(action, dwExtras("SKU-$it"), null) }
        // 2 reads already in this second + 18 more = 20; the other 12 are dropped, never queued
        assertEquals("a flood is cut at 20 reads per second", 20, got.size); assertEquals(12, s.rejected["RATE_LIMITED"])
        t += 1000; h2(action, dwExtras("SKU-next"), null); assertEquals(21, got.size)
        h2(action, dwExtras(""), null); assertEquals(1, s.rejected["EMPTY"])
    }
}
