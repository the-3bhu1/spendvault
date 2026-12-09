package com.spendvault.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.Calendar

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

    private val pnbCardDebit =
        "Ac XX1111 Debited by INR 1.00,09-12-2026 10:59:32 RRN-600000000001 thru Debitcard XXXX2222." +
            "Aval Bal INR 46.00 CR.Helpline 18001800/18002021. If not done by you, pl. forward this SMS " +
            "from registered mobile to 9000000000 to report unauthorized txn & block debit card." +
            "Download PNB One App for better experience-PNB"

    @Test
    fun pnbSafetyFooterIsNeverTheMerchant() {
        val tx = parse(pnbCardDebit, sender = "JD-PNBSMS")
        assertNull(tx.merchant)
        assertEquals(1.0, tx.amount, 0.001)
        assertEquals("debit", tx.type)
    }

    @Test
    fun pnbDateRightAfterTheAmountIsRead() {
        val cal = Calendar.getInstance().apply { timeInMillis = parse(pnbCardDebit, sender = "JD-PNBSMS").timestamp }
        assertEquals(2026, cal.get(Calendar.YEAR))
        assertEquals(Calendar.DECEMBER, cal.get(Calendar.MONTH))
        assertEquals(9, cal.get(Calendar.DAY_OF_MONTH))
        assertEquals(10, cal.get(Calendar.HOUR_OF_DAY))
        assertEquals(59, cal.get(Calendar.MINUTE))
    }

    @Test
    fun aWholeAmountFollowedByACommaAndTheDateKeepsItsOwnDigits() {
        val tx = parse(pnbCardDebit.replace("INR 1.00,", "INR 100,"), sender = "JD-PNBSMS")
        assertEquals(100.0, tx.amount, 0.001)
    }

    @Test
    fun thousandsSeparatorsStillDrop() {
        assertEquals(100000.0, parse("Spent INR 1,00,000.00 using Axis Bank Card no. XX1111 on 01-12-26 10:00:00 IST at CROMA.").amount, 0.001)
        assertEquals(66452.92, parse("Spent INR 66,452.92 using Axis Bank Card no. XX1111 on 01-12-26 10:00:00 IST at CROMA.").amount, 0.001)
    }

    @Test
    fun aMerchantBeforeTheFooterIsStillFound() {
        val tx = parse(
            "Ac XX1111 debited by Rs.250.00 at AMAZON PAY on 05-12-26. If not done by you, forward this SMS to 9000000000",
            sender = "JD-PNBSMS",
        )
        assertEquals("AMAZON PAY", tx.merchant)
    }

    @Test
    fun aMaskedAcNumberAfterFromIsNotTheMerchant() {
        val tx = parse("Rs.250.00 debited from Ac XX1111 at AMAZON PAY on 05-12-26.", sender = "JD-PNBSMS")
        assertEquals("AMAZON PAY", tx.merchant)
        assertEquals("1111", tx.sourceIdentifier)
    }

    @Test
    fun aMaskedAcNumberWithoutXsIsNotTheMerchantEither() {
        val tx = parse("INR 500 debited from AC 1111 to swiggy@upi on 05-12-26.", sender = "JD-PNBSMS")
        assertEquals("swiggy@upi", tx.merchant)
    }

    @Test
    fun aMerchantNamedAcStillReads() {
        val tx = parse("Spent INR 999 using Axis Bank Credit Card no. XX1111 on 01-12-26 10:00:00 IST at AC Market.")
        assertEquals("AC Market", tx.merchant)
    }
}
