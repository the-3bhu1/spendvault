import { describe, it, expect } from 'vitest';
import { statsAmount } from '../utils';
import { minifyPayload, expandPayload } from './backupCodec';
import {
  walletCostPool, discountFromPool, suggestGiftCardDiscount, giftCardSavingsIn, earnsGiftCardDiscount, poolDiscountRate, backfillGiftCardDiscounts, giftCardPurchaseLegs,
} from './GiftCardDiscountService';
import { resolveRewardLegPlan } from './RewardLegService';
import type { Account, Transaction } from '../types';

const wallet: Account = { id: 'w', name: 'Myntra Wallet', type: 'e_wallet', openingBalances: { '2026-11': 0 } };

const row = (over: Partial<Transaction>): Transaction => ({
  id: Math.random().toString(36).slice(2), accountId: 'w', amount: 0, date: '2026-12-01',
  description: 'row test', type: 'debit', category: 'Shopping', isRecurring: false, ...over,
} as Transaction);

const load = (date: string, value: number, paid: number) =>
  row({ date, type: 'credit', category: 'Transfer', amount: value, counterpartAmount: paid });

describe('gift card discount', () => {
  it('prices a ₹500 card bought for ₹480 at 4% off', () => {
    const pool = walletCostPool(wallet, [load('2026-12-01', 500, 480)], '2026-12-02');
    expect(pool).toEqual({ value: 500, cost: 480 });
    expect(discountFromPool(pool, 500)).toBe(20);
    expect(discountFromPool(pool, 300)).toBe(12);
  });

  it('counts a load made the same day as the spend', () => {
    expect(suggestGiftCardDiscount({ account: wallet, transactions: [load('2026-12-01', 500, 480)], date: '2026-12-01', amount: 500 })).toBe(20);
  });

  it('only discounts the part of a spend the balance covers', () => {
    const pool = walletCostPool(wallet, [load('2026-12-01', 500, 480)], '2026-12-02');
    expect(discountFromPool(pool, 800)).toBe(20);
  });

  it('blends cards bought at different discounts into one rate', () => {
    const txs = [load('2026-12-01', 500, 480), load('2026-12-02', 1000, 940)];
    const pool = walletCostPool(wallet, txs, '2026-12-03');
    expect(pool).toEqual({ value: 1500, cost: 1420 });
    expect(discountFromPool(pool, 300)).toBe(16);
  });

  it('keeps the rate as the balance is spent, and empties with it', () => {
    const txs = [load('2026-12-01', 500, 480), row({ date: '2026-12-02', amount: 300 })];
    const pool = walletCostPool(wallet, txs, '2026-12-03');
    expect(pool.value).toBe(200);
    expect(poolDiscountRate(pool)).toBeCloseTo(0.04);
    const spentOut = walletCostPool(wallet, [...txs, row({ date: '2026-12-03', amount: 200 })], '2026-12-04');
    expect(spentOut).toEqual({ value: 0, cost: 0 });
  });

  it('counts cashback and other credits at full value, and a refund before any spend too', () => {
    const txs = [
      load('2026-12-01', 500, 480),
      row({ date: '2026-12-02', type: 'credit', category: 'Cashback', amount: 100 }),
      row({ date: '2026-12-02', type: 'credit', category: 'Refunds', amount: 400 }),
    ];
    expect(discountFromPool(walletCostPool(wallet, txs, '2026-12-03'), 1000)).toBe(20);
  });

  it('brings a refund back at the rate of the wallet\'s last spend', () => {
    const txs = [
      load('2026-12-01', 500, 480),
      row({ date: '2026-12-02', amount: 500 }),
      row({ date: '2026-12-03', type: 'credit', category: 'Refunds', amount: 200 }),
    ];
    expect(walletCostPool(wallet, txs, '2026-12-04')).toEqual({ value: 200, cost: 192 });
  });

  it('follows gift card money through two refunds into a later order', () => {
    const txs = [
      load('2026-11-22', 1076, 1032.96), row({ date: '2026-11-22', amount: 1076 }),
      load('2026-11-24', 547, 525.12), row({ date: '2026-11-24', amount: 547 }),
      row({ date: '2026-11-25', type: 'credit', category: 'Refunds', amount: 510 }),
      row({ date: '2026-11-30', amount: 510 }),
      row({ date: '2026-12-01', type: 'credit', category: 'Refunds', amount: 671 }),
      row({ date: '2026-12-04', type: 'credit', category: 'Refunds', amount: 489.13 }),
      row({ date: '2026-12-09', type: 'credit', category: 'Income', amount: 500 }),
      load('2026-12-13', 276, 264.95),
    ];
    expect(suggestGiftCardDiscount({ account: wallet, transactions: txs, date: '2026-11-30', amount: 510 })).toBe(20.4);
    expect(suggestGiftCardDiscount({ account: wallet, transactions: txs, date: '2026-12-13', amount: 1936.13 })).toBe(57.46);
  });

  it('never prices a balance above its value when a transfer charged a fee', () => {
    expect(suggestGiftCardDiscount({ account: wallet, transactions: [load('2026-12-01', 197, 200)], date: '2026-12-02', amount: 197 })).toBe(0);
  });

  it('leaves the row being edited out of its own pool', () => {
    const spend = row({ id: 'me', date: '2026-12-01', amount: 500 });
    const txs = [load('2026-12-01', 500, 480), spend];
    expect(suggestGiftCardDiscount({ account: wallet, transactions: txs, date: '2026-12-02', amount: 500 })).toBe(0);
    expect(suggestGiftCardDiscount({ account: wallet, transactions: txs, date: '2026-12-02', amount: 500, excludeIds: new Set(['me']) })).toBe(20);
  });

  it('only applies to spends from a wallet or gift card', () => {
    expect(earnsGiftCardDiscount(wallet, { type: 'debit', category: 'Shopping' })).toBe(true);
    expect(earnsGiftCardDiscount({ type: 'gift_card' }, { type: 'debit', category: 'Food' })).toBe(true);
    expect(earnsGiftCardDiscount(wallet, { type: 'debit', category: 'Transfer' })).toBe(false);
    expect(earnsGiftCardDiscount(wallet, { type: 'credit', category: 'Shopping' })).toBe(false);
    expect(earnsGiftCardDiscount({ type: 'bank_account' }, { type: 'debit', category: 'Shopping' })).toBe(false);
    expect(suggestGiftCardDiscount({ account: { ...wallet, type: 'bank_account' }, transactions: [load('2026-12-01', 500, 480)], date: '2026-12-02', amount: 500 })).toBe(0);
  });

  it('takes the discount out of Spends', () => {
    expect(statsAmount({ amount: 500, giftCardDiscount: 20 })).toBe(480);
    expect(statsAmount({ amount: 1000, excludeFromStats: true, excludedAmount: 750, giftCardDiscount: 40 })).toBe(210);
    expect(statsAmount({ amount: 500, excludeFromStats: true, giftCardDiscount: 20 })).toBe(0);
    expect(statsAmount({ amount: 500 })).toBe(500);
  });

  it('totals the month\'s savings from spends only', () => {
    expect(giftCardSavingsIn([
      row({ amount: 500, giftCardDiscount: 20 }),
      row({ amount: 300, giftCardDiscount: 12.5 }),
      row({ amount: 100, category: 'Transfer', giftCardDiscount: 4 }),
      row({ amount: 200, excludeFromStats: true, giftCardDiscount: 8 }),
      row({ amount: 200, excludeFromStats: true, excludedAmount: 190, giftCardDiscount: 8 }),
    ])).toBe(40.5);
  });

  it('survives a backup round trip', () => {
    const payload = { transactions: [row({ id: 'x', amount: 500, giftCardDiscount: 20 })] };
    const restored = expandPayload(minifyPayload(payload)) as typeof payload;
    expect(restored.transactions[0].giftCardDiscount).toBe(20);
  });
});

describe('gift card discount on a split leg', () => {
  const bank: Account = { id: 'bank1', name: 'Canara', type: 'bank_account', openingBalances: {} };
  const accounts = [wallet, bank];
  const gcLoad = load('2026-12-01', 500, 480);
  const anchor = row({
    id: 'anchor', accountId: 'bank1', date: '2026-12-05', amount: 100, rewardUsed: 300, rewardUsedAccountId: 'w',
    rewardSplits: [{ accountId: 'w', amount: 300, legId: 'leg' }], linkedTransactionIds: ['leg'],
  });
  const leg = row({ id: 'leg', accountId: 'w', date: '2026-12-05', amount: 300, linkedTransactionIds: ['anchor'] });

  it('works the discount out when the leg has none yet', () => {
    const { syncs } = resolveRewardLegPlan({ anchor, storedAnchor: anchor, transactions: [gcLoad, anchor, leg], accounts });
    expect(syncs[0].patch.giftCardDiscount).toBe(12);
  });

  it('keeps a stored discount while the leg is unchanged, and redoes it when the amount moves', () => {
    const kept = resolveRewardLegPlan({ anchor, storedAnchor: anchor, transactions: [gcLoad, anchor, { ...leg, giftCardDiscount: 5 }], accounts });
    expect(kept.syncs[0].patch.giftCardDiscount).toBe(5);
    const raised = { ...anchor, amount: 0, rewardUsed: 400, rewardSplits: [{ accountId: 'w', amount: 400, legId: 'leg' }] };
    const moved = resolveRewardLegPlan({ anchor: raised, storedAnchor: anchor, transactions: [gcLoad, anchor, { ...leg, giftCardDiscount: 5 }], accounts });
    expect(moved.syncs[0].patch.giftCardDiscount).toBe(16);
  });

  it('gives a CC payment leg none', () => {
    const cc = { ...anchor, category: 'CC Payment' };
    const { syncs } = resolveRewardLegPlan({ anchor: cc, storedAnchor: cc, transactions: [gcLoad, cc, leg], accounts });
    expect(syncs[0].patch.giftCardDiscount).toBeUndefined();
  });
});

describe('backfilling gift card discounts', () => {
  const dominos: Account = { id: 'w', name: 'Dominos Wallet', type: 'e_wallet', openingBalances: { '2026-09': 0 } };
  const gcLoad = load('2026-09-14', 850, 705.5);

  it('adds the discount to wallet spends that have none', () => {
    const spend = row({ id: 's', date: '2026-10-24', amount: 340.21 });
    const [, filled] = backfillGiftCardDiscounts([dominos], [gcLoad, spend]);
    expect(filled.giftCardDiscount).toBe(57.84);
  });

  it('moves a passive exclusion that was the discount into the discount field', () => {
    const spend = row({ id: 's', date: '2026-10-27', amount: 218.15, excludeFromStats: true, excludedAmount: 37.09 });
    const [, filled] = backfillGiftCardDiscounts([dominos], [gcLoad, spend]);
    expect(filled).toMatchObject({ giftCardDiscount: 37.09, excludeFromStats: false, excludedAmount: undefined });
    expect(statsAmount(filled)).toBe(181.06);
  });

  it('keeps a passive exclusion that is something else, and a discount already saved', () => {
    const shared = row({ id: 'a', date: '2026-10-24', amount: 340.21, excludeFromStats: true, excludedAmount: 200 });
    const kept = row({ id: 'b', date: '2026-10-25', amount: 100, giftCardDiscount: 0 });
    const [, s1, s2] = backfillGiftCardDiscounts([dominos], [gcLoad, shared, kept]);
    expect(s1).toMatchObject({ giftCardDiscount: 57.84, excludeFromStats: true, excludedAmount: 200 });
    expect(s2).toBe(kept);
  });

  it('leaves transfers, bank spends and undiscounted wallets alone', () => {
    const bank: Account = { id: 'b', name: 'Canara', type: 'bank_account', openingBalances: {} };
    const out = row({ id: 'o', date: '2026-10-24', amount: 100, category: 'Transfer' });
    const bankSpend = row({ id: 'p', accountId: 'b', date: '2026-10-24', amount: 100 });
    const txs = [gcLoad, out, bankSpend];
    expect(backfillGiftCardDiscounts([dominos, bank], txs)).toEqual(txs);
  });
});

describe('buying a gift card from the add account form', () => {
  const card: Account = { id: 'gc', name: 'Croma', type: 'gift_card', openingBalances: { '2026-12': 0 } };
  const axis: Account = {
    id: 'axis', name: 'Supermoney x AXIS', type: 'credit_card', openingBalances: {}, isCashbackEnabled: true, defaultCashbackRate: 3, roundOffCashback: true,
    cashbackRates: [{ id: 'vouchers', name: 'Vouchers', rate: 1.5, roundOffCashback: false }],
  };
  const bank: Account = { id: 'bank', name: 'Canara', type: 'bank_account', openingBalances: {} };

  it('logs a discounted transfer whose card spends then carry the discount', () => {
    const [out, into] = giftCardPurchaseLegs({ giftCard: card, source: axis, value: 500, paid: 480, date: '2026-12-15', sourceLegId: 's', cardLegId: 'c', cashbackLevelId: 'default' });
    expect(out).toMatchObject({ accountId: 'axis', type: 'debit', amount: 480, counterpartAmount: 500, category: 'Transfer', linkedTransactionIds: ['c'], paymentSourceAccountId: 'gc', rewardEarned: 14, rewardEarnedType: 'delayed', cashbackLevelId: 'default' });
    expect(into).toMatchObject({ accountId: 'gc', type: 'credit', amount: 500, counterpartAmount: 480, category: 'Transfer', linkedTransactionIds: ['s'], paymentSourceAccountId: 'axis' });
    expect(suggestGiftCardDiscount({ account: card, transactions: [out, into], date: '2026-12-16', amount: 300 })).toBe(12);
  });

  it('leaves the amounts implicit when the card cost its value, and earns nothing from a bank', () => {
    const [out, into] = giftCardPurchaseLegs({ giftCard: card, source: bank, value: 500, paid: 500, date: '2026-12-15', sourceLegId: 's', cardLegId: 'c' });
    expect(out.counterpartAmount).toBeUndefined();
    expect(into.counterpartAmount).toBeUndefined();
    expect(out).toMatchObject({ rewardEarned: 0, rewardEarnedType: 'none' });
  });

  it('earns nothing from a card when no cashback mode is picked', () => {
    const [out] = giftCardPurchaseLegs({ giftCard: card, source: axis, value: 500, paid: 480, date: '2026-12-15', sourceLegId: 's', cardLegId: 'c' });
    expect(out).toMatchObject({ rewardEarned: 0, rewardEarnedType: 'none', cashbackLevelId: undefined });
  });

  it('earns the picked named rate on the amount paid', () => {
    const [out] = giftCardPurchaseLegs({ giftCard: card, source: axis, value: 500, paid: 480, date: '2026-12-15', sourceLegId: 's', cardLegId: 'c', cashbackLevelId: 'vouchers' });
    expect(out).toMatchObject({ rewardEarned: 7.2, rewardEarnedType: 'delayed', cashbackLevelId: 'vouchers' });
  });

  it('ignores a cashback mode on a source that earns no cashback', () => {
    const [out] = giftCardPurchaseLegs({ giftCard: card, source: bank, value: 500, paid: 480, date: '2026-12-15', sourceLegId: 's', cardLegId: 'c', cashbackLevelId: 'default' });
    expect(out).toMatchObject({ rewardEarned: 0, rewardEarnedType: 'none', cashbackLevelId: undefined });
  });
});
