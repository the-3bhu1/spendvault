import { describe, expect, it } from 'vitest';
import { proposalFromCall, recheckProposal, describeProposalsForModel, findLikelyDuplicate } from './askVaultProposals';
import type { FinanceData } from '../types';

const TODAY = '2026-12-16';

const data = {
  accounts: [
    { id: 'a1', name: 'Canara', type: 'bank' },
    { id: 'a2', name: 'Offset Ledger', type: 'offset' },
    { id: 'a3', name: 'Old Wallet', type: 'wallet', archived: true },
  ],
  categories: ['Food', 'Bills', 'Transfer', 'Lending & Borrowing'],
  recurringBills: [
    { id: 'b1', name: 'Netflix+Spotify', amount: 155, category: 'Bills', isActive: true },
    { id: 'b2', name: 'Gym', amount: 999, category: 'Health', isActive: false },
  ],
  debts: [{ id: 'd1', personName: 'Kundan', transactions: [], status: 'active', createdAt: 0, updatedAt: 0 }],
  transactions: [],
} as unknown as FinanceData;

describe('proposalFromCall', () => {
  it('ignores calls that are not proposal functions', () => {
    expect(proposalFromCall({ name: 'delete_everything', args: {} }, data, TODAY)).toBeNull();
    expect(proposalFromCall({}, data, TODAY)).toBeNull();
  });

  it('resolves a bill payment on the offset ledger, case-insensitively', () => {
    const p = proposalFromCall({
      name: 'propose_transaction',
      args: { type: 'expense', amount: 155, date: '2026-12-05', description: 'Netflix+Spotify', category: 'bills', account: 'offset ledger', bill: 'netflix+spotify' },
    }, data, TODAY);
    expect(p).toMatchObject({ kind: 'transaction', flow: 'expense', amount: 155, category: 'Bills', accountId: 'a2', billId: 'b1', problems: [] });
  });

  it('takes the category from the bill when none is given', () => {
    const p = proposalFromCall({ name: 'propose_transaction', args: { type: 'expense', amount: 155, account: 'Canara', bill: 'Netflix+Spotify' } }, data, TODAY);
    expect(p).toMatchObject({ category: 'Bills', date: TODAY, problems: [] });
  });

  it('reports unknown or archived accounts, unknown categories, inactive bills', () => {
    const p = proposalFromCall({
      name: 'propose_transaction',
      args: { type: 'expense', amount: 10, category: 'Toys', account: 'Old Wallet', bill: 'Gym' },
    }, data, TODAY)!;
    expect(p.problems).toEqual([
      'No account called "Old Wallet".',
      'No active bill called "Gym".',
      'No category called "Toys".',
    ]);
  });

  it('refuses system categories as plain spends', () => {
    const p = proposalFromCall({ name: 'propose_transaction', args: { type: 'expense', amount: 10, category: 'Transfer', account: 'Canara' } }, data, TODAY)!;
    expect(p.problems[0]).toMatch(/logged from their own screen/);
  });

  it('refuses a zero amount and a future date', () => {
    const p = proposalFromCall({ name: 'propose_transaction', args: { type: 'income', amount: 0, date: '2026-12-17', category: 'Food', account: 'Canara' } }, data, TODAY)!;
    expect(p.problems).toEqual(['The amount must be more than ₹0.', "The date can't be in the future."]);
  });

  it('checks both sides of a transfer and that they differ', () => {
    const ok = proposalFromCall({ name: 'propose_transfer', args: { amount: 500, from_account: 'Canara', to_account: 'Offset Ledger' } }, data, TODAY);
    expect(ok).toMatchObject({ kind: 'transfer', fromId: 'a1', toId: 'a2', problems: [] });
    const same = proposalFromCall({ name: 'propose_transfer', args: { amount: 500, from_account: 'Canara', to_account: 'canara' } }, data, TODAY)!;
    expect(same.problems).toEqual(['The two accounts must be different.']);
  });

  it('matches an existing person for a repayment and allows a new person only for lent/borrowed', () => {
    const repay = proposalFromCall({ name: 'propose_debt_entry', args: { person: 'kundan', entry: 'repayment_received', amount: 155, account: 'Offset Ledger' } }, data, TODAY);
    expect(repay).toMatchObject({ kind: 'debt', person: 'Kundan', debtId: 'd1', accountId: 'a2', problems: [] });

    const newLent = proposalFromCall({ name: 'propose_debt_entry', args: { person: 'Asha', entry: 'lent', amount: 200 } }, data, TODAY);
    expect(newLent).toMatchObject({ person: 'Asha', debtId: undefined, problems: [] });

    const badRepay = proposalFromCall({ name: 'propose_debt_entry', args: { person: 'Asha', entry: 'repayment_sent', amount: 200 } }, data, TODAY)!;
    expect(badRepay.problems).toEqual([`There's no Lending & Borrowing record for "Asha" to repay.`]);
  });
});

describe('recheckProposal', () => {
  it('keeps id and status, and picks up an account that has since been archived', () => {
    const p = proposalFromCall({ name: 'propose_transfer', args: { amount: 50, from_account: 'Canara', to_account: 'Offset Ledger' } }, data, TODAY)!;
    const later = { ...data, accounts: data.accounts.map(a => (a.id === 'a2' ? { ...a, archived: true } : a)) } as FinanceData;
    const again = recheckProposal({ ...p, status: 'pending' }, later, TODAY);
    expect(again.id).toBe(p.id);
    expect(again.problems).toEqual(['No account called "Offset Ledger".']);
  });
});

describe('describeProposalsForModel', () => {
  it('says what each entry was and what the user did with it', () => {
    const p = proposalFromCall({ name: 'propose_debt_entry', args: { person: 'Kundan', entry: 'repayment_received', amount: 155, date: '2026-12-05', account: 'Offset Ledger' } }, data, TODAY)!;
    expect(describeProposalsForModel([{ ...p, status: 'logged' }]))
      .toBe('[Prepared entry on 2026-12-05: repayment received ₹155 with Kundan on Offset Ledger — user logged it]');
  });
});

describe('findLikelyDuplicate', () => {
  const logged = {
    ...data,
    transactions: [
      { id: 't1', date: '2026-12-16', amount: 20, type: 'debit', category: 'Food', accountId: 'a1', description: 'Tea' },
      { id: 't2', date: '2026-12-16', amount: 500, type: 'debit', category: 'Transfer', accountId: 'a1', paymentSourceAccountId: 'a2', description: 'Transfer to Offset Ledger' },
      { id: 't3', date: '2026-12-16', amount: 500, type: 'credit', category: 'Transfer', accountId: 'a2', description: 'Transfer from Canara' },
    ],
    debts: [{ id: 'd1', personName: 'Kundan', status: 'active', createdAt: 0, updatedAt: 0,
      transactions: [{ id: 'e1', date: '2026-12-16', amount: 155, type: 'repayment_received', description: 'Netflix share' }] }],
  } as unknown as FinanceData;
  const call = (name: string, args: Record<string, unknown>) => proposalFromCall({ name, args }, logged, TODAY)!;

  it('warns about a spend already logged on the same day, account and amount', () => {
    const p = call('propose_transaction', { type: 'expense', amount: 20, description: 'tea', category: 'Food', account: 'Canara' });
    expect(findLikelyDuplicate(p, logged)).toMatch(/^Already logged: .*20 on Canara on 16 Dec \("Tea"\)\. Log it again only if/);
  });

  it('does not warn for a different amount, account, day or direction', () => {
    for (const args of [
      { type: 'expense', amount: 21, account: 'Canara' },
      { type: 'expense', amount: 20, account: 'Offset Ledger' },
      { type: 'expense', amount: 20, account: 'Canara', date: '2026-12-15' },
      { type: 'income', amount: 20, account: 'Canara' },
    ]) {
      expect(findLikelyDuplicate(call('propose_transaction', { ...args, description: 'x', category: 'Food' }), logged)).toBeNull();
    }
  });

  it('matches a transfer by either leg, but not a spend against a transfer leg', () => {
    expect(findLikelyDuplicate(call('propose_transfer', { amount: 500, from_account: 'Canara', to_account: 'Offset Ledger' }), logged)).toMatch(/from Canara to Offset Ledger/);
    expect(findLikelyDuplicate(call('propose_transaction', { type: 'expense', amount: 500, description: 'x', category: 'Food', account: 'Canara' }), logged)).toBeNull();
  });

  it('matches a Lending & Borrowing entry of the same person, kind, day and amount', () => {
    expect(findLikelyDuplicate(call('propose_debt_entry', { person: 'kundan', entry: 'repayment_received', amount: 155 }), logged))
      .toMatch(/^Kundan already has a repayment received entry of .*155 on 16 Dec \("Netflix share"\)/);
    expect(findLikelyDuplicate(call('propose_debt_entry', { person: 'Kundan', entry: 'lent', amount: 155 }), logged)).toBeNull();
  });

  it('stays quiet on a card that cannot be logged anyway', () => {
    const p = call('propose_transaction', { type: 'expense', amount: 20, description: 'tea', category: 'Toys', account: 'Canara' });
    expect(p.problems.length).toBeGreaterThan(0);
    expect(findLikelyDuplicate(p, logged)).toBeNull();
  });
});
