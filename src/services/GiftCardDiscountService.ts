import { format, parseISO } from 'date-fns';
import type { Account, Transaction } from '../types';
import { affectsRupeeBalance, cardEarnsCashback, cardRewardOn, isStatsExcludedCategory, statsAmount } from '../utils';

export interface WalletCostPool {
  value: number;
  cost: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export const isDiscountWallet = (account?: Pick<Account, 'type'> | null) =>
  account?.type === 'e_wallet' || account?.type === 'gift_card';

export const earnsGiftCardDiscount = (
  account: Pick<Account, 'type'> | null | undefined,
  tx: Pick<Transaction, 'type' | 'category'>,
) => isDiscountWallet(account) && tx.type === 'debit' && !isStatsExcludedCategory(tx.category || '');

const paidForLoad = (t: Transaction) => {
  const paid = t.counterpartAmount;
  const isTransfer = (t.category || '').toLowerCase() === 'transfer';
  return isTransfer && paid !== undefined && paid >= 0 && paid < t.amount ? paid : t.amount;
};

type PoolState = WalletCostPool & { lastSpendRate: number };

const addAtCost = (pool: PoolState, value: number, cost: number): PoolState =>
  ({ ...pool, value: pool.value + value, cost: pool.cost + cost });

const drawDown = (pool: PoolState, amount: number): PoolState => {
  if (pool.value <= 0) return { ...pool, value: 0, cost: 0 };
  const rate = pool.cost / pool.value;
  if (amount >= pool.value - 0.005) return { value: 0, cost: 0, lastSpendRate: rate };
  return { value: pool.value - amount, cost: pool.cost - amount * rate, lastSpendRate: rate };
};

const isRefund = (t: Transaction) => (t.category || '').toLowerCase() === 'refunds';

const credit = (pool: PoolState, t: Transaction): PoolState =>
  addAtCost(pool, t.amount, isRefund(t) ? t.amount * pool.lastSpendRate : paidForLoad(t));

export const walletCostPool = (
  account: Account,
  transactions: Transaction[],
  asOfDate: string,
  excludeIds: ReadonlySet<string> = new Set(),
): WalletCostPool => {
  const asOfMonth = asOfDate.slice(0, 7);
  const openings = account.openingBalances || {};
  const baseMonth = Object.keys(openings).filter(m => m <= asOfMonth).sort().pop() ?? null;

  type Event = { date: string; rank: number; apply: (p: PoolState) => PoolState };
  const events: Event[] = [];

  Object.entries(account.balanceAdjustments || {})
    .filter(([m, v]) => (!baseMonth || m >= baseMonth) && m <= asOfMonth && v)
    .forEach(([m, v]) => events.push({
      date: `${m}-01`,
      rank: 0,
      apply: p => (v > 0 ? addAtCost(p, v, v) : drawDown(p, -v)),
    }));

  transactions
    .filter(t => t.accountId === account.id && affectsRupeeBalance(t) && !excludeIds.has(t.id))
    .filter(t => !baseMonth || format(parseISO(t.date), 'yyyy-MM') >= baseMonth)
    .filter(t => t.date < asOfDate || (t.date === asOfDate && t.type === 'credit'))
    .forEach(t => events.push(t.type === 'credit'
      ? { date: t.date, rank: 1, apply: p => credit(p, t) }
      : { date: t.date, rank: 2, apply: p => drawDown(p, t.amount) }));

  const opening = baseMonth ? openings[baseMonth] || 0 : 0;
  const start: PoolState = { value: Math.max(0, opening), cost: Math.max(0, opening), lastSpendRate: 1 };

  const { value, cost } = events
    .sort((a, b) => a.date.localeCompare(b.date) || a.rank - b.rank)
    .reduce((pool, e) => e.apply(pool), start);
  return { value, cost };
};

export const discountFromPool = (pool: WalletCostPool, amount: number) => {
  if (pool.value <= 0 || amount <= 0 || pool.cost >= pool.value) return 0;
  const covered = Math.min(amount, pool.value);
  const discount = round2(covered * (1 - pool.cost / pool.value));
  return discount >= 0.01 ? discount : 0;
};

export const poolDiscountRate = (pool: WalletCostPool) =>
  pool.value > 0 && pool.cost < pool.value ? 1 - pool.cost / pool.value : 0;

export const suggestGiftCardDiscount = (params: {
  account: Account | undefined;
  transactions: Transaction[];
  date: string;
  amount: number;
  excludeIds?: ReadonlySet<string>;
}) => {
  const { account, transactions, date, amount, excludeIds } = params;
  if (!account || !isDiscountWallet(account) || !date) return 0;
  return discountFromPool(walletCostPool(account, transactions, date, excludeIds), amount);
};

export const backfillGiftCardDiscounts = (accounts: Account[], transactions: Transaction[]): Transaction[] => {
  const wallets = new Map(accounts.filter(isDiscountWallet).map(a => [a.id, a]));
  if (wallets.size === 0) return transactions;
  return transactions.map(t => {
    const account = wallets.get(t.accountId);
    if (!account || t.giftCardDiscount !== undefined || !affectsRupeeBalance(t) || !earnsGiftCardDiscount(account, t)) return t;
    const discount = suggestGiftCardDiscount({ account, transactions, date: t.date, amount: t.amount, excludeIds: new Set([t.id]) });
    if (discount <= 0) return t;
    const passiveWasTheDiscount = !!t.excludeFromStats && t.excludedAmount !== undefined
      && Math.abs(t.excludedAmount - discount) < 0.01;
    return passiveWasTheDiscount
      ? { ...t, giftCardDiscount: discount, excludeFromStats: false, excludedAmount: undefined }
      : { ...t, giftCardDiscount: discount };
  });
};

export const giftCardPurchaseLegs = (params: {
  giftCard: Pick<Account, 'id' | 'name'>;
  source: Account;
  value: number;
  paid: number;
  date: string;
  sourceLegId: string;
  cardLegId: string;
  cashbackLevelId?: string;
}): [Transaction, Transaction] => {
  const { giftCard, source, value, paid, date, sourceLegId, cardLegId, cashbackLevelId } = params;
  const differs = Math.abs(value - paid) >= 0.005;
  const earns = cardEarnsCashback(source) && !!cashbackLevelId;
  return [
    {
      id: sourceLegId,
      date,
      description: `Transfer to ${giftCard.name}`,
      accountId: source.id,
      type: 'debit',
      amount: paid,
      counterpartAmount: differs ? value : undefined,
      category: 'Transfer',
      isRecurring: false,
      paymentSourceAccountId: giftCard.id,
      linkedTransactionIds: [cardLegId],
      rewardEarned: earns ? cardRewardOn(source, cashbackLevelId, paid) : 0,
      rewardEarnedType: earns ? 'delayed' : 'none',
      cashbackLevelId: earns ? cashbackLevelId : undefined,
    },
    {
      id: cardLegId,
      date,
      description: `Transfer from ${source.name}`,
      accountId: giftCard.id,
      type: 'credit',
      amount: value,
      counterpartAmount: differs ? paid : undefined,
      category: 'Transfer',
      isRecurring: false,
      paymentSourceAccountId: source.id,
      linkedTransactionIds: [sourceLegId],
      rewardEarned: 0,
      rewardEarnedType: 'none',
    },
  ];
};

export const giftCardSavingsIn = (transactions: Transaction[]) =>
  round2(transactions
    .filter(t => t.type === 'debit' && !isStatsExcludedCategory(t.category || ''))
    .reduce((sum, t) => sum + (t.giftCardDiscount ? statsAmount({ ...t, giftCardDiscount: undefined }) - statsAmount(t) : 0), 0));
