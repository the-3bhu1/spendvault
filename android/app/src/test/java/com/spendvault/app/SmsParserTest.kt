package com.spendvault.app

import org.junit.Assert.assertEquals
import org.junit.Test

// Bank SMS layouts, with made-up card digits, merchants and amounts.
class SmsParserTest {

    private fun parse(msg: String, sender: String = "AX-AXISBK") =
        requireNotNull(SmsParser.parse(msg, sender)) { "not read as a transaction: $msg" }

    @Test
    fun axisMerchantAfterTheTimeLosesTheLeadingAtAndTheFullStop() {
        val tx = parse(
            "Spent INR 120 \nusing Axis Bank Credit Card no. XX1111 on 28-11-26 21:12:34 IST at \nMURALI. \n" +
                "Avl limit: INR 66452.92. Not you? SMS BLOCK 1111 to +919951860002."
        )
        assertEquals("MURALI", tx.merchant)
        assertEquals(120.0, tx.amount, 0.001)
        assertEquals("debit", tx.type)
        assertEquals("1111", tx.sourceIdentifier)
    }

    @Test
    fun axisMerchantWithSeveralWordsKeepsTheirCase() {
        val tx = parse(
            "Spent INR 999 using Axis Bank Credit Card no. XX1111 on 01-12-26 10:00:00 IST at ARTIST Coffee Roasters. " +
                "Avl limit: INR 5000. Not you? SMS BLOCK 1111 to +919951860002."
        )
        assertEquals("ARTIST Coffee Roasters", tx.merchant)
    }

    @Test
    fun axisOlderLayoutWithTheMerchantOnItsOwnLine() {
        val tx = parse(
            "INR 450.00 spent on Axis Bank Card no. XX1111 on 02-10-26 18:20:11 IST\nSWIGGY INSTAMART\n" +
                "Avl Limit: INR 10000.00\nNot you? SMS BLOCK 1111 to 919951860002"
        )
        assertEquals("SWIGGY INSTAMART", tx.merchant)
    }

    @Test
    fun hdfcMerchantEndsAtTheDate() {
        val tx = parse(
            "Spent Rs.250 On HDFC Bank Card 2222 At SWIGGY On 2026-11-20:18:10:11 Bal Rs.1000 " +
                "Not You? Call 18002586161/SMS BLOCK CC 2222 to 7308080808",
            sender = "VM-HDFCBK",
        )
        assertEquals("SWIGGY", tx.merchant)
    }

    @Test
    fun aDotInsideTheNameStaysButTheSentenceFullStopGoes() {
        val tx = parse(
            "Spent INR 649 using Axis Bank Credit Card no. XX1111 on 03-12-26 08:15:00 IST at NETFLIX.COM. " +
                "Avl limit: INR 5000. Not you? SMS BLOCK 1111 to +919951860002."
        )
        assertEquals("NETFLIX.COM", tx.merchant)
    }
}
