import { describe, it, expect } from 'vitest';
import { syncDebtLedgerPassive, carveUncarvedDebtLinks, healDebtBackLinks, previewDebtCarve } from './debtLedgerPassive';
import { statsAmount } from '../utils';
import { minifyPayload, expandPayload } from './backupCodec';
import type { Debt, DebtTransaction, SplitEvent, Transaction } from '../types';

const row = (over: Partial<Transaction> = {}): Transaction => ({
  id: 'tx1', date: '2026-11-21', description: 'Movie Tickets', accountId: 'sbi', type: 'debit',
  amount: 1000, category: 'Entertainment', ...over,
} as Transaction);

const entry = (over: Partial<DebtTransaction> = {}): DebtTransaction => ({
  id: 'e1', amount: 500, date: '2026-11-21', description: 'Movie', type: 'lent', linkedTxId: 'tx1', ...over,
});

const person = (entries: DebtTransaction[], id = 'd1'): Debt => ({
  id, personName: id === 'd1' ? 'Kundan' : 'Abhi', transactions: entries, status: 'active', createdAt: 0, updatedAt: 0,
});

const sync = (txs: Transaction[], before: Debt[], after: Debt[], passive = true, splits: SplitEvent[] = []) =>
  syncDebtLedgerPassive(txs, before, after, splits, passive);

const txOf = (txs: Transaction[], id = 'tx1') => txs.find(t => t.id === id)!;
const carveOf = (debts: Debt[], id = 'e1') => debts.flatMap(d => d.transactions).find(e => e.id === id)?.ledgerCarve;

describe('linking a lending entry to an ordinary ledger row', () => {
  it('Lent on a spend leaves the friend\'s part out of Spends', () => {
    const { transactions, debts } = sync([row()], [], [person([entry()])]);
    expect(statsAmount(txOf(transactions))).toBe(500);
    expect(carveOf(debts)).toEqual({ added: 500 });
  });

  it('Repayment Sent on a spend leaves it out of Spends', () => {
    const { transactions } = sync([row({ amount: 2000, category: 'Other/Misc' })], [], [person([entry({ type: 'repayment_sent', amount: 2000 })])]);
    expect(statsAmount(txOf(transactions))).toBe(0);
  });

  it('Repayment Received on a credit leaves it out of Income', () => {
    const credit = row({ type: 'credit', amount: 500, category: 'Income' });
    const { transactions } = sync([credit], [], [person([entry({ type: 'repayment_received' })])]);
    expect(statsAmount(txOf(transactions))).toBe(0);
  });

  it('Borrowed on part of a bigger credit leaves only that part out of Income', () => {
    // ₹1,500 in: ₹500 a loan, ₹1,000 a real sale that stays income.
    const credit = row({ type: 'credit', amount: 1500, category: 'Income' });
    const { transactions } = sync([credit], [], [person([entry({ type: 'borrowed' })])]);
    expect(statsAmount(txOf(transactions))).toBe(1000);
  });

  it('never takes out more than the row holds', () => {
    const { transactions, debts } = sync([row({ amount: 300 })], [], [person([entry({ amount: 500 })])]);
    expect(statsAmount(txOf(transactions))).toBe(0);
    expect(carveOf(debts)).toEqual({ added: 300 });
  });
});

describe('rows it leaves alone', () => {
  it('a mismatched direction: Lent on money coming in', () => {
    const credit = row({ type: 'credit', category: 'Income' });
    const { transactions, debts, skipped } = sync([credit], [], [person([entry()])]);
    expect(statsAmount(txOf(transactions))).toBe(1000);
    expect(carveOf(debts)).toBeUndefined();
    expect(skipped.get('e1')).toBe('direction');
  });

  it('a row already outside the stats (a Log in Ledger mirror)', () => {
    const { transactions, skipped } = sync([row({ category: 'Lending & Borrowing' })], [], [person([entry()])]);
    expect(txOf(transactions).excludeFromStats).toBeUndefined();
    expect(skipped.get('e1')).toBe('category');
  });

  it('a row a group split has carved', () => {
    const split: SplitEvent = {
      id: 'ev', name: 'Movie night', people: ['Kundan'], createdAt: 0,
      items: [{ id: 'it', transactionId: 'tx1', amount: 1000, description: 'Movie', involvedPeople: ['Kundan'], includeMe: true,
        splitType: 'equal', paidBy: 'me', ledgerPassive: { excludedAmount: 500, prior: {} } }],
    } as unknown as SplitEvent;
    const { transactions, skipped } = sync([row({ excludeFromStats: true, excludedAmount: 500 })], [], [person([entry()])], true, [split]);
    expect(txOf(transactions).excludedAmount).toBe(500);
    expect(skipped.get('e1')).toBe('split');
  });

  it('a new link with Passive Logs off', () => {
    const { transactions, skipped } = sync([row()], [], [person([entry()])], false);
    expect(statsAmount(txOf(transactions))).toBe(1000);
    expect(skipped.get('e1')).toBe('passive_off');
  });

  it('a link whose row is gone', () => {
    const { skipped } = sync([], [], [person([entry()])]);
    expect(skipped.get('e1')).toBe('no_row');
  });
});

describe('stacking and hand carves', () => {
  it('two friends\' shares on one row add up', () => {
    const a = entry({ id: 'e1', amount: 250 });
    const b = entry({ id: 'e2', amount: 250 });
    const first = sync([row()], [], [person([a])]);
    const second = sync(first.transactions, first.debts, [first.debts[0], person([b], 'd2')]);
    expect(statsAmount(txOf(second.transactions))).toBe(500);
    expect(carveOf(second.debts, 'e2')).toEqual({ added: 250 });
  });

  it('two shares linked in one change also add up, and each takes back only its own', () => {
    const both = sync([row()], [], [person([entry({ id: 'e1', amount: 250 }), entry({ id: 'e2', amount: 250 })])]);
    expect(statsAmount(txOf(both.transactions))).toBe(500);
    const oneLeft = sync(both.transactions, both.debts, [person([both.debts[0].transactions[0]])]);
    expect(statsAmount(txOf(oneLeft.transactions))).toBe(750);
  });

  it('adopts a hand carve that already covers the link instead of adding on top', () => {
    const carved = row({ excludeFromStats: true, excludedAmount: 500 });
    const { transactions, debts } = sync([carved], [], [person([entry()])]);
    expect(txOf(transactions).excludedAmount).toBe(500);
    expect(carveOf(debts)).toEqual({ added: 0 });
  });

  it('tops up a hand carve that covers only part of the link', () => {
    const carved = row({ excludeFromStats: true, excludedAmount: 300 });
    const { transactions, debts } = sync([carved], [], [person([entry()])]);
    expect(txOf(transactions).excludedAmount).toBe(500);
    expect(carveOf(debts)).toEqual({ added: 200 });
  });
});

describe('taking a carve back', () => {
  const linked = () => sync([row()], [], [person([entry()])]);

  it('unlinking puts the row back', () => {
    const l = linked();
    const { transactions, debts } = sync(l.transactions, l.debts, [person([{ ...l.debts[0].transactions[0], linkedTxId: undefined }])]);
    expect(statsAmount(txOf(transactions))).toBe(1000);
    expect(txOf(transactions).excludedAmount).toBeUndefined();
    expect(carveOf(debts)).toBeUndefined();
  });

  it('deleting the entry or the person puts the row back', () => {
    const l = linked();
    expect(statsAmount(txOf(sync(l.transactions, l.debts, [person([])]).transactions))).toBe(1000);
    expect(statsAmount(txOf(sync(l.transactions, l.debts, []).transactions))).toBe(1000);
  });

  it('relinking moves the carve to the new row', () => {
    const l = linked();
    const txs = [...l.transactions, row({ id: 'tx2' })];
    const { transactions } = sync(txs, l.debts, [person([{ ...l.debts[0].transactions[0], linkedTxId: 'tx2' }])]);
    expect(statsAmount(txOf(transactions, 'tx1'))).toBe(1000);
    expect(statsAmount(txOf(transactions, 'tx2'))).toBe(500);
  });

  it('a hand carve outlives its link', () => {
    const carved = row({ excludeFromStats: true, excludedAmount: 500 });
    const l = sync([carved], [], [person([entry()])]);
    const { transactions } = sync(l.transactions, l.debts, []);
    expect(txOf(transactions).excludedAmount).toBe(500);
  });

  it('a hand carve that was topped up keeps the user\'s part on unlink', () => {
    const l = sync([row({ excludeFromStats: true, excludedAmount: 300 })], [], [person([entry()])]);
    const { transactions } = sync(l.transactions, l.debts, []);
    expect(txOf(transactions).excludedAmount).toBe(300);
  });

  it('an entry linked before this existed, never carved by the app, changes nothing on unlink', () => {
    const carved = row({ excludeFromStats: true, excludedAmount: 500 });
    const legacy = person([entry()]);
    const { transactions } = sync([carved], [legacy], []);
    expect(txOf(transactions).excludedAmount).toBe(500);
  });
});

describe('editing a linked entry', () => {
  it('a new amount re-carves', () => {
    const l = sync([row()], [], [person([entry()])]);
    const { transactions, debts } = sync(l.transactions, l.debts, [person([{ ...l.debts[0].transactions[0], amount: 600 }])]);
    expect(statsAmount(txOf(transactions))).toBe(400);
    expect(carveOf(debts)).toEqual({ added: 600 });
  });

  it('a change that does not touch the link leaves the row and the record alone', () => {
    const l = sync([row()], [], [person([entry()])]);
    const renamed = { ...l.debts[0].transactions[0], description: 'Movie night', markedDone: true };
    const { transactions, debts } = sync(l.transactions, l.debts, [person([renamed])]);
    expect(transactions).toBe(l.transactions);
    expect(carveOf(debts)).toEqual({ added: 500 });
  });

  it('an entry that carved keeps its row in step after Passive Logs is switched off', () => {
    const l = sync([row()], [], [person([entry()])]);
    const { transactions } = sync(l.transactions, l.debts, [person([{ ...l.debts[0].transactions[0], amount: 200 }])], false);
    expect(statsAmount(txOf(transactions))).toBe(800);
  });
});

describe('a part-paid purchase linked whole', () => {
  // ₹1,095: ₹19 from the bank (the anchor), ₹1,076 from a wallet leg.
  const anchor = row({ id: 'tx1', amount: 19, linkedTransactionIds: ['leg'], rewardSplits: [{ accountId: 'w', amount: 1076, legId: 'leg' }] } as Partial<Transaction>);
  const leg = row({ id: 'leg', accountId: 'w', amount: 1076, linkedTransactionIds: ['tx1'] });

  it('spreads the carve anchor-first across the rows', () => {
    const { transactions } = sync([anchor, leg], [], [person([entry({ amount: 600, wholePurchase: true })])]);
    expect(txOf(transactions, 'tx1').excludedAmount).toBe(19);
    expect(txOf(transactions, 'leg').excludedAmount).toBe(581);
  });

  it('reads an older link worth more than the anchor as whole', () => {
    const { transactions } = sync([anchor, leg], [], [person([entry({ amount: 600 })])]);
    expect(txOf(transactions, 'leg').excludedAmount).toBe(581);
  });
});

describe('the one-time carve of existing links', () => {
  it('carves links whose row leaves nothing out, and leaves carved rows exactly as they are', () => {
    const txs = [row(), row({ id: 'tx2', excludeFromStats: true, excludedAmount: 100 })];
    const debts = [person([entry(), entry({ id: 'e2', linkedTxId: 'tx2' })])];
    const out = carveUncarvedDebtLinks(txs, debts, [], true);
    expect(statsAmount(txOf(out.transactions))).toBe(500);
    expect(txOf(out.transactions, 'tx2').excludedAmount).toBe(100);
    expect(carveOf(out.debts, 'e1')).toEqual({ added: 500 });
    expect(carveOf(out.debts, 'e2')).toBeUndefined();
  });

  it('does nothing with Passive Logs off', () => {
    const out = carveUncarvedDebtLinks([row()], [person([entry()])], [], false);
    expect(statsAmount(txOf(out.transactions))).toBe(1000);
  });
});

describe('back-links', () => {
  it('adds a missing back-link and nothing else', () => {
    const txs = [row({ linkedTransactionIds: ['other'] })];
    const healed = healDebtBackLinks(txs, [person([entry()])]);
    expect(txOf(healed).linkedTransactionIds).toEqual(['other', 'e1']);
    expect(healDebtBackLinks(healed, [person([entry()])])).toBe(healed);
  });
});

describe('the entry form preview', () => {
  it('says how much a new link leaves out, and where', () => {
    expect(previewDebtCarve([row()], [], [], true, entry())).toEqual({ added: 500, total: 'Spends' });
    expect(previewDebtCarve([row({ type: 'credit', category: 'Income' })], [], [], true, entry({ type: 'repayment_received' })))
      .toEqual({ added: 500, total: 'Income' });
  });

  it('reads an existing link the same whether or not it changed', () => {
    const l = sync([row()], [], [person([entry()])]);
    expect(previewDebtCarve(l.transactions, l.debts, [], true, l.debts[0].transactions[0])).toEqual({ added: 500, total: 'Spends' });
  });

  it('reports 0 when a hand carve covers it, and a reason when nothing happens', () => {
    expect(previewDebtCarve([row({ excludeFromStats: true, excludedAmount: 500 })], [], [], true, entry())).toEqual({ added: 0, total: 'Spends' });
    expect(previewDebtCarve([row()], [], [], false, entry())).toEqual({ skip: 'passive_off' });
  });
});

describe('backups', () => {
  it('round-trips the new entry fields', () => {
    const payload = { debts: [person([entry({ wholePurchase: true, ledgerCarve: { added: 500 } })])] };
    expect(expandPayload(minifyPayload(payload))).toEqual(payload);
  });
});
