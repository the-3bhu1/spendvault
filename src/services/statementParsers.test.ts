import { describe, expect, it } from 'vitest';
import { htmlToText, parseAxisEmail, parseHdfcPdf, parseJupiterPdf } from './statementParsers';

// Made-up figures and names in each bank's real layout (as pdf.js / an email body yields it).
// Never paste a real statement in here: the repository is public.

const HDFC_TEXT = `TOTAL AMOUNT DUE
C 1,540.00
MINIMUM DUE
C 200.00
DUE DATE
05 Jan, 2027 Your Card Control Setting As on : 15 Dec, 2026
Domestic Transactions DATE & TIME TRANSACTION DESCRIPTION AMOUNT PI
JANE D [CKYC ID : 00000000000000 ]
20/11/2026| 18:12 Some Store CITY C 1,600.00 l
01/12/2026| 00:00 10% CashBack + C 60.00 l
PREVIOUS STATEMENT DUES PAYMENTS/CREDITS
RECEIVED
PURCHASES/DEBIT
(Current Billing Cycle) FINANCE CHARGES
C 900.00 C 960.00 C 1,600.00 C 0.00
TOTAL CREDIT LIMIT (Including Cash) AVAILABLE CREDIT LIMIT
Credit Card No.
Alternate Account Number
Statement Date
Billing Period
CKYC ID
400000XXXXXX1234
0000000000000000000
15 Dec, 2026
16 Nov, 2026 - 15 Dec, 2026
00000000000000`;

const JUPITER_TEXT = `JANE DOE Rs. 1,230.75 03 Jan 2027 Rs. 200.00 19/12/2026 Rs. 50,000 Rs. 48,769.25
Pay your bill now 19/11/2026 Rs. 4,000.00 Rs. 1,280.75 Rs. 0.00 Rs. 0.00 Rs. 0.00 Rs. 4,000.00
Rs. 50.00 Rs. 0.00 Rs. 1,230.75 19 NOV 2026 - 18 DEC 2026 Page 1 of 4`;

const AXIS_HTML = `<p>Dear Customer,<br>Please find enclosed your credit card statement for DECEMBER 2026.</p>
<table><tr><th>Total Amount Due<br>INR</th><th>Minimum Amount Due<br>(INR)</th><th>Payment Due Date<br>(DD-MM-YYYY)</th></tr>
<tr><td>2,105.40 Dr</td><td>110 Dr</td><td>07/01/2027</td></tr></table>`;

describe('parseHdfcPdf', () => {
  it('reads the summary figures, dates and card digits', () => {
    expect(parseHdfcPdf(HDFC_TEXT)).toEqual({
      totalDue: 1540,
      minDue: 200,
      dueDate: '2027-01-05',
      statementDate: '2026-12-15',
      periodStart: '2026-11-16',
      periodEnd: '2026-12-15',
      // Previous ₹900 was covered by the ₹960 of payments and credits, so nothing carried.
      carried: 0,
      billed: 1540,
      cardDigits: '1234',
    });
  });
  it('carries a credit balance as it is', () => {
    const p = parseHdfcPdf(HDFC_TEXT.replace('C 900.00 C 960.00', 'C -0.09 C 60.00'));
    expect(p?.carried).toBe(-0.09);
    expect(p?.billed).toBe(1540.09);
  });
  it('carries what the payments did not cover', () => {
    const p = parseHdfcPdf(HDFC_TEXT.replace('C 900.00 C 960.00', 'C 900.00 C 460.00'));
    expect(p?.carried).toBe(440);
    expect(p?.billed).toBe(1100);
  });
  it('returns null for text that is not an HDFC statement', () => {
    expect(parseHdfcPdf('Hello world')).toBeNull();
  });
});

describe('parseJupiterPdf', () => {
  it('reads values by position, since its labels are not text', () => {
    expect(parseJupiterPdf(JUPITER_TEXT)).toEqual({
      totalDue: 1230.75,
      minDue: 200,
      dueDate: '2027-01-03',
      statementDate: '2026-12-19',
      periodStart: '2026-11-19',
      periodEnd: '2026-12-18',
      carried: 0,
      billed: 1230.75,
    });
  });
  it('subtracts an unpaid previous balance from the new charges', () => {
    const p = parseJupiterPdf(JUPITER_TEXT.replace('Rs. 0.00 Rs. 4,000.00\nRs. 50.00', 'Rs. 0.00 Rs. 3,000.00\nRs. 50.00'));
    expect(p?.carried).toBe(1000);
    expect(p?.billed).toBe(230.75);
  });
});

describe('parseAxisEmail', () => {
  it('reads the body table, Dr as owed', () => {
    expect(parseAxisEmail(htmlToText(AXIS_HTML))).toEqual({
      totalDue: 2105.4,
      minDue: 110,
      dueDate: '2027-01-07',
      billed: 2105.4,
      cardDigits: undefined,
    });
  });
  it('reads Cr as a credit balance', () => {
    expect(parseAxisEmail(htmlToText(AXIS_HTML.replace('2,105.40 Dr', '35.00 Cr')))?.totalDue).toBe(-35);
  });
  it('takes the card digits from the subject when given', () => {
    expect(parseAxisEmail(`Card ending XX56 ${htmlToText(AXIS_HTML)}`)?.cardDigits).toBe('56');
  });
});
