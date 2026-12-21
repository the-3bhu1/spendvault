import { describe, it, expect } from 'vitest';
import { accountReferences, isAccountUnused, accountOwnData } from './accountReferences';
import type { Account, CashbackStatement, RecurringBill, Transaction } from '../types';

const acc = (over: Partial<Account> = {}): Account => ({ id: 'gone', name: 'Croma', type: 'gift_card', openingBalances: {}, ...over } as Account);
const other = (over: Partial<Account> = {}): Account => ({ id: 'card', name: 'Card', type: 'credit_card', openingBalances: {}, ...over } as Account);
const tx = (over: Partial<Transaction> = {}): Transaction =>
  ({ id: 't', date: '2026-12-01', description: 'x', amount: 100, type: 'debit', category: 'Food', accountId: 'card', ...over } as Transaction);
const data = (over: { transactions?: Transaction[]; accounts?: Account[]; cashbackStatements?: CashbackStatement[]; recurringBills?: RecurringBill[] } = {}) =>
  ({ accounts: [acc(), other()], transactions: [], ...over });

describe('an account nothing points at', () => {
  it('is unused', () => {
    expect(accountReferences(data({ transactions: [tx()] }), 'gone')).toEqual({});
    expect(isAccountUnused(data(), 'gone')).toBe(true);
  });
});

describe('every way something can point at an account', () => {
  const cases: [string, Parameters<typeof data>[0], string][] = [
    ['a row filed under it', { transactions: [tx({ accountId: 'gone' })] }, 'transactions'],
    ['a legacy single reward source', { transactions: [tx({ rewardUsedAccountId: 'gone' })] }, 'reward_source'],
    ['one of several reward sources', { transactions: [tx({ rewardSplits: [{ accountId: 'x', amount: 1 }, { accountId: 'gone', amount: 2 }] })] }, 'reward_source'],
    ['a reward earned into it', { transactions: [tx({ rewardEarnedAccountId: 'gone' })] }, 'reward_into'],
    ['an instant cashback into it', { transactions: [tx({ instantCashbacks: [{ accountId: 'gone', amount: 5 }] })] }, 'cashback_into'],
    ['a row it paid for', { transactions: [tx({ paymentSourceAccountId: 'gone' })] }, 'payment_source'],
    ['a debit through it as a card', { transactions: [tx({ paidViaCardId: 'gone' })] }, 'paid_via_card'],
    ['its cashback statement', { cashbackStatements: [{ id: 's', accountId: 'gone', billingCycleYearMonth: '2026-11', expected: 1, realized: 0, confirmed: false }] }, 'cashback_statement'],
    ['a statement deposited into it', { cashbackStatements: [{ id: 's', accountId: 'card', billingCycleYearMonth: '2026-11', expected: 1, realized: 1, confirmed: true, realizedIntoAccountId: 'gone' }] }, 'cashback_statement'],
    ['a bill paying from it', { recurringBills: [{ id: 'b', name: 'Rent', amount: 1, category: 'Bills', frequency: 'monthly', nextDueDate: '2026-12-30', type: 'debit', isActive: true, accountId: 'gone' }] }, 'bill'],
    ['a card linked to it as its bank', { accounts: [acc(), other({ linkedBankAccountId: 'gone' })] }, 'linked_account'],
    ['a card depositing cashback into it', { accounts: [acc(), other({ cashbackDestinationAccountId: 'gone' })] }, 'linked_account'],
  ];
  for (const [what, over, kind] of cases) {
    it(`counts ${what}`, () => {
      const refs = accountReferences(data(over), 'gone');
      expect(refs[kind as keyof typeof refs]).toBe(1);
      expect(isAccountUnused(data(over), 'gone')).toBe(false);
    });
  }

  it('counts an SMS waiting to be confirmed', () => {
    expect(accountReferences(data(), 'gone', [{ aiAccountId: 'gone' }])).toEqual({ pending_sms: 1 });
  });

  it('does not count the account pointing at itself', () => {
    expect(isAccountUnused(data({ accounts: [acc({ linkedBankAccountId: 'gone' })] }), 'gone')).toBe(true);
  });
});

describe('what a permanent delete takes with it', () => {
  it('names the latest opening balance, balance edits and saved card details', () => {
    const a = acc({
      openingBalances: { '2026-11': 300, '2026-12': 500 },
      balanceAdjustments: { '2026-12': 20, '2026-11': 0 },
      cardDetails: { cardNumber: '1234' } as Account['cardDetails'],
    });
    expect(accountOwnData(a)).toEqual(['its ₹500 opening balance', '1 balance edit', 'saved card details']);
  });

  it('is empty for a bare account', () => {
    expect(accountOwnData(acc())).toEqual([]);
  });
});
