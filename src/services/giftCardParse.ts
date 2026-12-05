// Reads a gift card or e-voucher from the text the phone's OCR found on it (see recognizeVoucherText).
//
// Pure, so it can be tested without a camera. It's deliberately cautious: a field it can't place
// with some confidence is left out rather than guessed, because the user fills the gap by hand
// and a wrong value looks just like a right one. Gemini, when the user has a key, gets a second
// look at the photo and corrects what this missed (GeminiService.reviewGiftCardWithGemini).

export interface VoucherFields {
  brand?: string;
  cardNumber?: string;
  pin?: string;
  value?: number;
  expiry?: string; // 'YYYY-MM-DD'
}
export type VoucherField = keyof VoucherFields;

const NUMBER_LABEL = /\b(?:e-?\s?gift\s*card|gift\s*card|card|voucher|claim)\s*(?:no\.?|number|num|#|code)\b|\bvoucher\s*code\b|\bclaim\s*code\b|\bcard\s*no\b/i;
const PIN_LABEL = /\b(?:card\s*)?pin(?:\s*(?:no\.?|number|code))?\b|\bsecurity\s*code\b|\bpasscode\b/i;
const EXPIRY_LABEL = /\bvalid\s*(?:till|until|upto|up\s*to|thru|through|to)\b|\bexpir(?:y|es|ation|ing)\b(?:\s*(?:date|on))?|\bvalidity\b|\bexp\.?\s*date\b|\bvalid\s*before\b/i;
const VALUE_LABEL = /\b(?:amount|value|denomination|worth|card\s*balance|balance)\b/i;
const CURRENCY_AMOUNT = /(?:₹|\brs\.?|\binr)\s*([\d,]+(?:\.\d{1,2})?)/gi;

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(y, m, 0).getDate();
const fullYear = (y: number) => (y < 100 ? 2000 + y : y);

const isoDate = (y: number, m: number, d: number): string | undefined => {
  if (m < 1 || m > 12 || d < 1 || d > lastDay(y, m) || y < 2000 || y > 2100) return undefined;
  return `${y}-${pad(m)}-${pad(d)}`;
};

/** Every date written in `text`, as YYYY-MM-DD. An Indian card writes the day first, so 05/03/2027 is 5 March. */
export const findDates = (text: string): string[] => {
  const out: string[] = [];
  const push = (d?: string) => { if (d) out.push(d); };
  let m: RegExpExecArray | null;
  // 2027-03-05
  const iso = /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g;
  while ((m = iso.exec(text))) push(isoDate(+m[1], +m[2], +m[3]));
  // 05/03/2027, 05-03-27, 05.03.2027
  const dmy = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/g;
  while ((m = dmy.exec(text))) push(isoDate(fullYear(+m[3]), +m[2], +m[1]));
  // 5 Mar 2027, 05-Mar-2027, 5th March, 2027
  const dMonY = /\b(\d{1,2})(?:st|nd|rd|th)?[\s-]*([a-z]{3,9})[\s,.-]*(\d{4}|\d{2})\b/gi;
  while ((m = dMonY.exec(text))) {
    const mon = MONTHS[m[2].slice(0, m[2].toLowerCase().startsWith('sept') ? 4 : 3).toLowerCase()];
    if (mon) push(isoDate(fullYear(+m[3]), mon, +m[1]));
  }
  // March 5, 2027
  const monDY = /\b([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/gi;
  while ((m = monDY.exec(text))) {
    const mon = MONTHS[m[1].slice(0, 3).toLowerCase()];
    if (mon) push(isoDate(+m[3], mon, +m[2]));
  }
  // 03/27 or 03/2027 (month/year only): valid through the month's last day
  if (!out.length) {
    const my = /\b(\d{1,2})\/(\d{4}|\d{2})\b/g;
    while ((m = my.exec(text))) {
      const y = fullYear(+m[2]);
      push(isoDate(y, +m[1], lastDay(y, +m[1])));
    }
  }
  return out;
};

/** OCR reads 0 as O, 1 as I or l, and 5 as S inside a number. Fixed only when those are the ONLY
 *  letters in the code and digits outnumber them: a claim code with real letters is left alone. */
const fixDigits = (code: string): string => {
  const digits = (code.match(/\d/g) || []).length;
  const letters = code.match(/[A-Za-z|]/g) || [];
  if (!letters.length || digits < letters.length || letters.some(c => !/[OoIlS|]/.test(c))) return code;
  return code.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1').replace(/S/g, '5');
};

/** The text after a label on its line, or the next line when the label stands alone (a table layout). */
const afterLabel = (lines: string[], i: number, label: RegExp): string => {
  const line = lines[i];
  const match = line.match(label);
  const rest = match ? line.slice((match.index ?? 0) + match[0].length) : '';
  const cleaned = rest.replace(/^[\s:#.\-–—=]+/, '').trim();
  if (cleaned) return cleaned;
  return (lines[i + 1] || '').trim();
};

const STOP_WORDS = /^(?:pin|code|no|number|valid|validity|exp|expiry|expires|rs|inr|amount|value|card|till|upto)$/i;

const codeFrom = (text: string, { min, max }: { min: number; max: number }): string | undefined => {
  // A code may be split into groups by spaces or dashes ("1234 5678 9012 3456", "AQ3X-7G9K5-N2PQ").
  // Groups are joined while each one looks like part of a code: it has a digit, or it's a short
  // all-capitals group after one that did. A word ("Valid", "PIN") ends the run.
  const tokens = text.split(/\s+/).map(t => t.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')).filter(Boolean);
  const runs: string[] = [];
  let run = '';
  for (const tok of tokens) {
    const codeLike = /^[A-Za-z0-9-]+$/.test(tok) && !STOP_WORDS.test(tok)
      && (/\d/.test(tok) || (!!run && /^[A-Z]{2,6}$/.test(tok)));
    if (codeLike) run += tok.replace(/-/g, '');
    else { if (run) runs.push(run); run = ''; }
  }
  if (run) runs.push(run);
  for (const joined of runs) {
    const code = fixDigits(joined);
    if (code.length < min || code.length > max) continue;
    return code.toUpperCase();
  }
  return undefined;
};

const BRAND_SUFFIX = /\s*(?:e-?\s?gift\s*(?:card|voucher)s?|gift\s*(?:card|voucher)s?|e-?vouchers?|vouchers?|gift\s*certificates?)\b/i;
const BRAND_NOISE = /^(?:your|the|an?|dear|hi|hello|congratulations|here(?:'s| is)|you(?:'ve| have) (?:received|got)|this|my)\b\s*/i;

const brandFrom = (lines: string[]): string | undefined => {
  for (const line of lines.slice(0, 12)) {
    const m = line.match(BRAND_SUFFIX);
    if (!m || m.index === undefined) continue;
    let before = line.slice(0, m.index).trim();
    // "Congratulations! You have received a Croma" → keep the last few words only
    before = before.split(/[!:,.]/).pop()!.trim();
    while (BRAND_NOISE.test(before)) before = before.replace(BRAND_NOISE, '').trim();
    const words = before.split(/\s+/).filter(Boolean).slice(-3);
    const brand = words.join(' ');
    if (brand.length >= 2 && brand.length <= 30 && /[A-Za-z]/.test(brand)) return brand;
  }
  // A plastic card often has only the brand on its first line.
  const first = (lines[0] || '').trim();
  if (/^[A-Za-z][A-Za-z&' .-]{1,23}$/.test(first) && !BRAND_NOISE.test(first)) return first;
  return undefined;
};

const amountsIn = (text: string): number[] => {
  const out: number[] = [];
  for (const m of text.matchAll(CURRENCY_AMOUNT)) {
    const n = parseFloat(m[1].replace(/,/g, ''));
    if (n > 0 && n < 10_000_000) out.push(n);
  }
  return out;
};

export const parseVoucherText = (rawLines: string[]): VoucherFields => {
  const lines = rawLines.map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const out: VoucherFields = {};

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!out.pin && PIN_LABEL.test(line)) {
      // The PIN often shares a line with the number ("Card No: 1234… PIN: 567890"); read only past "PIN".
      const pin = codeFrom(afterLabel(lines, i, PIN_LABEL), { min: 4, max: 10 });
      if (pin) out.pin = pin;
    }
    if (!out.cardNumber && NUMBER_LABEL.test(line)) {
      let rest = afterLabel(lines, i, NUMBER_LABEL);
      // Stop at a PIN on the same line.
      const pinAt = rest.search(PIN_LABEL);
      if (pinAt > 0) rest = rest.slice(0, pinAt);
      const num = codeFrom(rest, { min: 8, max: 25 });
      if (num) out.cardNumber = num;
    }
    if (!out.expiry && EXPIRY_LABEL.test(line)) {
      const dates = findDates(line.slice(line.search(EXPIRY_LABEL)));
      const next = dates.length ? dates : findDates(lines[i + 1] || '');
      if (next.length) out.expiry = next[0];
    }
    if (out.value === undefined && VALUE_LABEL.test(line)) {
      const amounts = amountsIn(line);
      const near = amounts.length ? amounts : amountsIn(lines[i + 1] || '');
      if (near.length) out.value = near[0];
      else {
        // "Value: 1000" with no currency sign
        const bare = afterLabel(lines, i, VALUE_LABEL).match(/^([\d,]+(?:\.\d{1,2})?)\b/);
        if (bare) {
          const n = parseFloat(bare[1].replace(/,/g, ''));
          if (n > 0 && n < 10_000_000) out.value = n;
        }
      }
    }
  }

  const all = lines.join('\n');

  // No label: the longest 12–19 digit run that isn't the PIN or part of a date is the card number.
  if (!out.cardNumber) {
    const runs = (all.match(/\d[\d -]{10,24}\d/g) || [])
      .map(r => r.replace(/[ -]/g, ''))
      .filter(r => r.length >= 12 && r.length <= 19 && r !== out.pin)
      .sort((a, b) => b.length - a.length);
    if (runs[0]) out.cardNumber = runs[0];
  }

  if (out.value === undefined) {
    const amounts = amountsIn(all);
    if (amounts.length) out.value = Math.max(...amounts);
  }

  // No label: a card names one date at most besides the issue date, and the expiry is the later one.
  if (!out.expiry) {
    const dates = findDates(all).sort();
    if (dates.length) out.expiry = dates[dates.length - 1];
  }

  const brand = brandFrom(lines);
  if (brand) out.brand = brand;

  return out;
};

// ---- cleaning Gemini's answer (pure) -----------------------------------------------------------

const cleanCode = (v: unknown, min: number, max: number): string | undefined => {
  if (typeof v !== 'string' && typeof v !== 'number') return undefined;
  const code = String(v).replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z0-9]+$/.test(code) && code.length >= min && code.length <= max ? code : undefined;
};

export const cleanGeminiVoucher = (raw: unknown): VoucherFields => {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: VoucherFields = {};
  if (typeof r.brand === 'string') {
    const brand = r.brand.trim();
    if (brand.length >= 2 && brand.length <= 30) out.brand = brand;
  }
  const cardNumber = cleanCode(r.cardNumber, 8, 25);
  if (cardNumber) out.cardNumber = cardNumber;
  const pin = cleanCode(r.pin, 4, 10);
  if (pin) out.pin = pin;
  const value = typeof r.value === 'number' ? r.value : parseFloat(String(r.value ?? '').replace(/[₹,\s]|rs\.?|inr/gi, ''));
  if (isFinite(value) && value > 0 && value < 10_000_000) out.value = Math.round(value * 100) / 100;
  if (typeof r.expiry === 'string') {
    // Asked for YYYY-MM-DD; run it through the same date reader so a slip in format still lands right.
    const [d] = findDates(r.expiry.trim());
    if (d) out.expiry = d;
  }
  return out;
};

/** Gemini's reading laid over the phone's: its fields win, its blanks don't erase. `corrected` names
 *  the fields it changed or added, so the form can ask the user to look at those. */
export const mergeVoucherReadings = (onDevice: VoucherFields, gemini: VoucherFields): { fields: VoucherFields; corrected: VoucherField[] } => {
  const fields: VoucherFields = { ...onDevice };
  const corrected: VoucherField[] = [];
  for (const key of Object.keys(gemini) as VoucherField[]) {
    const next = gemini[key];
    if (next === undefined || next === onDevice[key]) continue;
    (fields as Record<string, unknown>)[key] = next;
    corrected.push(key);
  }
  return { fields, corrected };
};
