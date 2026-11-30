import type { Account } from '../types';
import { linkedBankOf } from '../utils';

// ── Gemini's reading of a bank SMS, and what the app lets it change ──────────────────────────────
//
// With the Smarter SMS Filter on, the same Gemini call that decides whether an SMS is a real
// transaction also READS it: the amount, debit or credit, the vendor, and which of the user's accounts
// it's about. The on-device parser (SmsParser.kt) has already filled those in; Gemini's reading
// replaces a field only when it passes a check that it didn't invent anything:
//   - amount: must be a number that actually appears in the SMS (it may pick the right one where the
//     parser took, say, the available limit)
//   - vendor: every word of it must appear in the SMS (it may trim "at MURALI." to "MURALI", never
//     rename or expand a merchant)
//   - account: must be one of the accounts it was shown
// Anything that fails a check, or a failed call, leaves the parser's value as it was.
//
// What Gemini is shown about accounts: a short reference, the name, the type, and a linked debit
// card's bank name. No balances, card numbers or the app's own ids.

/** The account kinds a bank or wallet SMS can be about. */
const SMS_ACCOUNT_TYPES = new Set(['bank_account', 'credit_card', 'debit_card', 'e_wallet']);

export interface RosterEntry { ref: string; name: string; type: string; linkedBank?: string }
export interface AccountRoster { entries: RosterEntry[]; idByRef: Map<string, string> }

export const buildAccountRoster = (accounts: Account[]): AccountRoster => {
  const entries: RosterEntry[] = [];
  const idByRef = new Map<string, string>();
  accounts
    .filter(a => !a.archived && SMS_ACCOUNT_TYPES.has(a.type))
    .forEach((a, i) => {
      const ref = `a${i + 1}`;
      const bank = a.type === 'debit_card' ? linkedBankOf(a, accounts)?.name : undefined;
      entries.push({ ref, name: a.name, type: a.type, ...(bank ? { linkedBank: bank } : {}) });
      idByRef.set(ref, a.id);
    });
  return { entries, idByRef };
};

/** What Gemini answered, before any checks. */
export interface SmsReading {
  isTransaction: boolean;
  amount?: unknown;
  type?: unknown;
  merchant?: unknown;
  account?: unknown;
}

export interface SmsFillable {
  amount: number;
  type: 'debit' | 'credit' | 'unknown';
  merchant: string | null;
  raw: string;
  aiAccountId?: string;
}

/** Every number written in the SMS, commas dropped ("INR 66,452.92" → 66452.92). */
const numbersIn = (text: string): number[] =>
  (text.replace(/(\d),(?=\d)/g, '$1').match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

const wordsOf = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 0);

/** The parser's fields, with Gemini's reading applied wherever it passes its check. */
export const applySmsReading = <T extends SmsFillable>(tx: T, reading: SmsReading, roster: AccountRoster): T => {
  const out: T = { ...tx };

  if (typeof reading.amount === 'number' && reading.amount > 0
      && numbersIn(tx.raw).some(n => Math.abs(n - (reading.amount as number)) < 0.005)) {
    out.amount = Math.round(reading.amount * 100) / 100;
  }

  if (reading.type === 'debit' || reading.type === 'credit') out.type = reading.type;

  if (typeof reading.merchant === 'string') {
    const merchant = reading.merchant.replace(/\s+/g, ' ').trim();
    const smsWords = new Set(wordsOf(tx.raw));
    const words = wordsOf(merchant);
    if (merchant.length >= 2 && words.length > 0 && words.every(w => smsWords.has(w))) out.merchant = merchant;
  }

  if (typeof reading.account === 'string') {
    const id = roster.idByRef.get(reading.account);
    if (id) out.aiAccountId = id;
  }

  return out;
};
