import type { Account, BankDetails } from '../types';

/** Indian account numbers run from 9 digits (some PSU banks) to 18 (most private banks). */
export const ACCOUNT_NUMBER_DIGITS = { min: 9, max: 18 } as const;
/** Four letters for the bank, a 0, then six letters or digits for the branch. */
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/** What's wrong with the details as typed. Every field is optional, so a blank one is never an
 *  error: a field is checked only once it has something in it. */
export function bankDetailsErrors(bd: BankDetails | undefined): Partial<Record<'accountNumber' | 'ifsc' | 'mpin', string>> {
  const errors: Partial<Record<'accountNumber' | 'ifsc' | 'mpin', string>> = {};
  if (!bd) return errors;
  const acc = bd.accountNumber || '';
  if (acc && (acc.length < ACCOUNT_NUMBER_DIGITS.min || acc.length > ACCOUNT_NUMBER_DIGITS.max)) {
    errors.accountNumber = `An account number is ${ACCOUNT_NUMBER_DIGITS.min} to ${ACCOUNT_NUMBER_DIGITS.max} digits`;
  }
  if (bd.ifsc && !IFSC_PATTERN.test(bd.ifsc)) {
    errors.ifsc = bd.ifsc.length !== 11 ? 'An IFSC is 11 characters, like HDFC0001234' : 'The 5th character of an IFSC is 0, like HDFC0001234';
  }
  if (bd.mpin && bd.mpin.length !== 4 && bd.mpin.length !== 6) errors.mpin = 'An MPIN is 4 or 6 digits';
  return errors;
}

/** The details as they're saved: trimmed, blanks dropped, and nothing at all when every field is empty. */
export function cleanBankDetails(bd: BankDetails | undefined): BankDetails | undefined {
  if (!bd) return undefined;
  const out: BankDetails = {};
  const keep = (k: 'holderName' | 'accountNumber' | 'ifsc' | 'customerId' | 'notes' | 'mpin') => {
    const v = bd[k]?.trim();
    if (v) out[k] = v;
  };
  (['holderName', 'accountNumber', 'ifsc', 'customerId', 'notes', 'mpin'] as const).forEach(keep);
  return Object.keys(out).length ? out : undefined;
}

/** What "Share details" sends: only what someone needs to transfer money INTO the account (the IFSC
 *  names the bank and branch). The account's own name is the user's label, and the customer ID, MPIN
 *  and notes are private: none of them leave through here. Null when there's nothing worth sending. */
export function bankShareText(account: Pick<Account, 'bankDetails'>, fallbackName?: string): string | null {
  const bd = account.bankDetails;
  if (!bd?.accountNumber) return null;
  const name = bd.holderName?.trim() || fallbackName?.trim();
  return [
    name && `Name: ${name}`,
    `A/c No: ${bd.accountNumber}`,
    bd.ifsc && `IFSC: ${bd.ifsc}`,
  ].filter(Boolean).join('\n');
}

/** "50100123456789" → "•••• 6789", for the account tile. */
export const maskedAccountNumber = (n: string) => `•••• ${n.slice(-4)}`;
