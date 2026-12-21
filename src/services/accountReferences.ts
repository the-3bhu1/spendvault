// Whether anything still points at an account. Deleting an account ARCHIVES it by default, so the
// transactions filed under it keep resolving its name ("<name> (deleted)") instead of "Unknown". An
// account nothing points at has no history to protect, and is deleted outright instead.
//
// "Nothing" is wider than the transactions filed under it: a row can name an account as a reward
// source, the wallet a reward or instant cashback went into, a source that paid part of it, or the
// card a debit went through; a cashback statement, an Upcoming Bill and another account (a card's
// linked bank, its cashback destination) can name it too, and so can an SMS still waiting to be
// confirmed. Removing an account any of those name would leave that id resolving to nothing.

import type { Account, FinanceData } from '../types';
import { formatCurrency } from '../utils';

export type AccountReferenceKind =
  | 'transactions'       // filed under it
  | 'reward_source'      // paid part of a purchase with its rewards
  | 'reward_into'        // a reward was earned into it
  | 'cashback_into'      // an instant cashback went into it
  | 'payment_source'     // paid for another account's row (a part-paid purchase, a transfer's source…)
  | 'paid_via_card'      // the card a debit went through
  | 'cashback_statement' // a card's statement, or where its cashback was deposited
  | 'bill'               // an Upcoming Bill pays from it
  | 'linked_account'     // another account links to it
  | 'pending_sms';       // an SMS waiting to be confirmed was read as being about it

export type AccountReferences = Partial<Record<AccountReferenceKind, number>>;

type Data = Pick<FinanceData, 'accounts' | 'transactions'> & Partial<Pick<FinanceData, 'cashbackStatements' | 'recurringBills'>>;

export function accountReferences(data: Data, accountId: string, pendingSms: { aiAccountId?: string }[] = []): AccountReferences {
  const refs: AccountReferences = {};
  const count = (kind: AccountReferenceKind, hit: boolean) => { if (hit) refs[kind] = (refs[kind] || 0) + 1; };
  for (const t of data.transactions) {
    count('transactions', t.accountId === accountId);
    count('reward_source', t.rewardUsedAccountId === accountId || (t.rewardSplits || []).some(s => s.accountId === accountId));
    count('reward_into', t.rewardEarnedAccountId === accountId);
    count('cashback_into', (t.instantCashbacks || []).some(c => c.accountId === accountId));
    count('payment_source', t.paymentSourceAccountId === accountId);
    count('paid_via_card', t.paidViaCardId === accountId);
  }
  for (const s of data.cashbackStatements || []) count('cashback_statement', s.accountId === accountId || s.realizedIntoAccountId === accountId);
  for (const b of data.recurringBills || []) count('bill', b.accountId === accountId);
  for (const a of data.accounts) {
    if (a.id !== accountId) count('linked_account', a.linkedBankAccountId === accountId || a.cashbackDestinationAccountId === accountId);
  }
  for (const sms of pendingSms) count('pending_sms', sms.aiAccountId === accountId);
  return refs;
}

export const isAccountUnused = (data: Data, accountId: string, pendingSms: { aiAccountId?: string }[] = []) =>
  Object.keys(accountReferences(data, accountId, pendingSms)).length === 0;

/** What a permanent delete takes with it: the data held on the account itself, for the confirmation
 *  ("its ₹500 opening balance and saved card details"). Empty when there is nothing to name. */
export function accountOwnData(account: Account): string[] {
  const parts: string[] = [];
  const months = Object.keys(account.openingBalances || {}).filter(m => account.openingBalances![m]).sort();
  if (months.length > 0) parts.push(`its ${formatCurrency(account.openingBalances![months[months.length - 1]])} opening balance`);
  // The adjustment maps are keyed by month; EPF's is a list.
  const monthsSet = (m?: Record<string, number>) => Object.values(m || {}).filter(v => v).length;
  const edits = monthsSet(account.balanceAdjustments) + monthsSet(account.rewardBalanceAdjustments)
    + monthsSet(account.travelBalanceAdjustments) + (account.epfBalanceAdjustments?.length || 0);
  if (edits > 0) parts.push(`${edits} balance ${edits === 1 ? 'edit' : 'edits'}`);
  if (account.cardDetails) parts.push('saved card details');
  return parts;
}
