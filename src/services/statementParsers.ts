// ── Reading a credit card statement's figures out of a bank's email or PDF ─────────────────────────
//
// Each supported bank says the same few things in its own layout: what is due in total, the minimum,
// when, and for which period. These parsers take TEXT (the email body with tags stripped, or a PDF's
// text layer joined into one line by pdfText.ts) and pull those figures out. They are pure, so the
// tests run them on made-up text laid out exactly the way the banks lay theirs out.
//
// Formats as of November 2026:
//  - HDFC: amounts only in the PDF. Labels are in the text layer; the rupee sign comes out as a stray
//    glyph ("C") from the bank's font, so amounts are matched with an optional 1–3 character prefix.
//  - Jupiter (CSB Edge): amounts only in the PDF, and its LABELS are drawn as graphics — only the
//    values are text. Read by position: total + due date, then minimum + statement date, then the
//    statement summary's nine figures in a fixed order.
//  - Axis: amounts in the email body's table (Total Due, Minimum Due, Payment Due Date), "Dr"/"Cr"
//    after each. The PDF is attached too but isn't needed.

export type StatementIssuer = 'hdfc' | 'axis' | 'csb';

export interface ParsedStatement {
  /** What the bank says is due in total, including anything carried from the last statement. */
  totalDue: number;
  minDue?: number;
  /** yyyy-MM-dd */
  dueDate?: string;
  /** yyyy-MM-dd: the day the statement was generated. */
  statementDate?: string;
  periodStart?: string;
  periodEnd?: string;
  /** Balance carried in from the previous statement, when the statement makes it derivable. */
  carried?: number;
  /** New charges this statement billed (purchases and fees less refunds and cashback): the figure
   *  the app's own statement amount is comparable with. totalDue less `carried`. */
  billed: number;
  /** Trailing digits of the card number the statement names, if any (for matching among several
   *  cards from one bank). */
  cardDigits?: string;
}

const MONTHS: Record<string, string> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

/** "03 Dec, 2026" / "17 OCT 2026" → 2026-12-03. */
const fromDayMonYear = (s: string): string | undefined => {
  const m = /(\d{1,2})\s+([A-Za-z]{3})[A-Za-z]*,?\s+(\d{4})/.exec(s);
  const mm = m && MONTHS[m[2].toLowerCase()];
  return m && mm ? `${m[3]}-${mm}-${m[1].padStart(2, '0')}` : undefined;
};

/** "17/11/2026" or "17-11-2026" (day first) → 2026-11-17. */
const fromDmy = (s: string): string | undefined => {
  const m = /(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(s);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : undefined;
};

const amount = (s: string): number => Number(s.replace(/,/g, ''));
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Collapses whitespace so a pattern doesn't depend on how a PDF or a mail client broke the lines. */
export const normalizeText = (s: string) => s.replace(/\s+/g, ' ').trim();

// An amount, optionally led by a currency mark the font may have mangled ("C", "₹", "Rs.").
const AMT = String.raw`(?:[^\d\s-]{1,3}\s*)?(-?[\d,]+\.\d{2})`;
const DMY_WORDS = String.raw`\d{1,2} [A-Za-z]{3},? \d{4}`;

export const parseHdfcPdf = (raw: string): ParsedStatement | null => {
  const text = normalizeText(raw);
  const total = new RegExp(String.raw`TOTAL AMOUNT DUE\s+${AMT}`, 'i').exec(text);
  if (!total) return null;
  const totalDue = amount(total[1]);
  const min = new RegExp(String.raw`MINIMUM DUE\s+${AMT}`, 'i').exec(text);
  const due = new RegExp(String.raw`DUE DATE\s+(${DMY_WORDS})`, 'i').exec(text);
  // "<statement date> <period start> - <period end>", the values under the labels
  // "Statement Date  Billing Period".
  const dates = new RegExp(String.raw`(${DMY_WORDS})\s+(${DMY_WORDS})\s*-\s*(${DMY_WORDS})`).exec(text);
  const period = dates ?? new RegExp(String.raw`()(${DMY_WORDS})\s*-\s*(${DMY_WORDS})`).exec(text);
  // Previous dues, payments/credits, purchases, finance charges: four amounts after the labels.
  const summary = new RegExp(String.raw`FINANCE CHARGES\s+${AMT}\s+${AMT}\s+${AMT}\s+${AMT}`, 'i').exec(text);
  // HDFC lumps payments and credits (cashback, refunds) together, so what was carried can only be
  // estimated: a credit balance carries as it is; a debit balance carries whatever the period's
  // payments and credits didn't cover. Exact whenever the last bill was paid in full.
  let carried: number | undefined;
  if (summary) {
    const prev = amount(summary[1]);
    const paid = amount(summary[2]);
    carried = prev < 0 ? prev : Math.max(0, round2(prev - paid));
  }
  const digits = /\d{4,6}X{4,}X*(\d{4})\b/.exec(text);
  return {
    totalDue,
    minDue: min ? amount(min[1]) : undefined,
    dueDate: due ? fromDayMonYear(due[1]) : undefined,
    statementDate: (dates && fromDayMonYear(dates[1])) || (period ? fromDayMonYear(period[3]) : undefined),
    periodStart: period ? fromDayMonYear(period[2]) : undefined,
    periodEnd: period ? fromDayMonYear(period[3]) : undefined,
    carried,
    billed: round2(totalDue - (carried ?? 0)),
    cardDigits: digits?.[1],
  };
};

export const parseJupiterPdf = (raw: string): ParsedStatement | null => {
  const text = normalizeText(raw);
  const RS = String.raw`Rs\.?\s*(-?[\d,]+(?:\.\d{2})?)`;
  // Bill summary: total due, payment due date, minimum due, statement generation date.
  const head = new RegExp(String.raw`${RS}\s+(\d{1,2} [A-Za-z]{3} \d{4})\s+${RS}\s+(\d{2}/\d{2}/\d{4})`).exec(text);
  if (!head) return null;
  const totalDue = amount(head[1]);
  // Statement summary: previous balance (as on <date>), spends, interest, fees, taxes, repayments,
  // refunds, waivers, total due.
  const s = new RegExp(String.raw`(\d{2}/\d{2}/\d{4})\s+${Array(9).fill(RS).join(String.raw`\s+`)}`).exec(text);
  const carried = s ? round2(amount(s[2]) - amount(s[7])) : undefined;
  const period = /(\d{1,2} [A-Za-z]{3} \d{4})\s*-\s*(\d{1,2} [A-Za-z]{3} \d{4})/.exec(text);
  return {
    totalDue,
    minDue: amount(head[3]),
    dueDate: fromDayMonYear(head[2]),
    statementDate: fromDmy(head[4]),
    periodStart: period ? fromDayMonYear(period[1]) : undefined,
    periodEnd: period ? fromDayMonYear(period[2]) : undefined,
    carried,
    billed: round2(totalDue - (carried ?? 0)),
  };
};

export const parseAxisEmail = (raw: string): ParsedStatement | null => {
  const text = normalizeText(raw);
  const NUM = String.raw`([\d,]+(?:\.\d+)?)\s*(Dr|Cr)?`;
  const m = new RegExp(String.raw`Payment Due Date[^0-9]{0,40}?${NUM}\s+${NUM}\s+(\d{1,2}[/-]\d{1,2}[/-]\d{4})`, 'i').exec(text);
  if (!m) return null;
  // "Cr" is a credit balance: the bank owes you, which the app reads as a negative due.
  const signed = (n: string, side?: string) => (side?.toLowerCase() === 'cr' ? -1 : 1) * amount(n);
  const totalDue = signed(m[1], m[2]);
  const digits = /ending\s+X*(\d{2,4})\b/i.exec(text);
  return {
    totalDue,
    minDue: signed(m[3], m[4]),
    dueDate: fromDmy(m[5]),
    billed: totalDue,
    cardDigits: digits?.[1],
  };
};

/** Turns an HTML email body into the plain text the Axis parser reads: cells and blocks become
 *  spaces, entities are decoded. DOMParser would do, but this also runs in the tests (node). */
export const htmlToText = (html: string): string =>
  normalizeText(
    html
      .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&#8377;|&#x20b9;/gi, '₹')
      .replace(/&[a-z]+;|&#\d+;/gi, ' ')
  );
