// Which account a bank SMS's masked digits point at ("A/c XX1234 debited", "Card ending 5678"). The
// native parser (SmsParser.kt) hands over the last digits it found as `sourceIdentifier`. They are
// matched against the end of every saved card number AND bank account number, on the phone: an
// exact pick that needs no Gemini key, and the only way to tell two accounts at the same bank apart.

import type { Account } from '../types';

const digitsOf = (s?: string) => (s || '').replace(/\D/g, '');

/** The saved numbers an SMS could quote the end of: a card's number, a bank account's number. */
const ownNumbers = (a: Account): string[] =>
  [a.cardDetails?.cardNumber, a.bankDetails?.accountNumber].map(digitsOf).filter(Boolean);

/** Whether this account's saved card or account number ends with the SMS's digits. */
export const accountEndsWith = (a: Account, smsDigits?: string): boolean => {
  const d = digitsOf(smsDigits);
  // Fewer than 3 digits would match half the wallet by chance.
  return d.length >= 3 && ownNumbers(a).some(n => n.endsWith(d));
};

/**
 * The live account whose saved number ends with the SMS's digits, if any. When two do (the same
 * last four at two banks), the bank named in the SMS breaks the tie; failing that, the first.
 */
export const accountByDigits = (accounts: Account[], smsDigits?: string, source?: string): Account | undefined => {
  const hits = accounts.filter(a => !a.archived && accountEndsWith(a, smsDigits));
  if (hits.length <= 1) return hits[0];
  const src = (source || '').toLowerCase().replace(/\s+bank$/i, '').trim();
  return (src && hits.find(a => a.name.toLowerCase().includes(src))) || hits[0];
};
