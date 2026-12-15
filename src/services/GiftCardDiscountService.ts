import { format, parseISO } from 'date-fns';
import type { Account, Transaction } from '../types';
import { affectsRupeeBalance, isStatsExcludedCategory, statsAmount } from '../utils';

export interface WalletCostPool {
  value: number;
  cost: number;
}

const EMPTY_POOL: WalletCostPool = { value: 0, cost: 0 };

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

const addAtCost = (pool: WalletCostPool, value: number, cost: number): WalletCostPool =>
  ({ value: pool.value + value, cost: pool.cost + cost });

const drawDown = (pool: WalletCostPool, amount: number): WalletCostPool => {
  if (pool.value <= 0 || amount >= pool.value - 0.005) return EMPTY_POOL;
  const rate = pool.cost / pool.value;
  return { value: pool.value - amount, cost: pool.cost - amount * rate };
};

export const walletCostPool = (
  account: Account,
  transactions: Transaction[],
  asOfDate: string,
  excludeIds: ReadonlySet<string> = new Set(),
): WalletCostPool => {
  const asOfMonth = asOfDate.slice(0, 7);
  const openings = account.openingBalances || {};
  const baseMonth = Object.keys(openings).filter(m => m <= asOfMonth).sort().pop() ?? null;

  type Event = { date: string; rank: number; apply: (p: WalletCostPool) => WalletCostPool };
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
      ? { date: t.date, rank: 1, apply: p => addAtCost(p, t.amount, paidForLoad(t)) }
      : { date: t.date, rank: 2, apply: p => drawDown(p, t.amount) }));

  const opening = baseMonth ? openings[baseMonth] || 0 : 0;
  const start = opening > 0 ? { value: opening, cost: opening } : EMPTY_POOL;

  return events
    .sort((a, b) => a.date.localeCompare(b.date) || a.rank - b.rank)
    .reduce((pool, e) => e.apply(pool), start);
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

export const giftCardSavingsIn =(transactions: Transaction[]) =>
  round2(transactions
    .filter(t => t.type === 'debit' && !isStatsExcludedCategory(t.category || ''))
    .reduce((sum, t) => sum + (t.giftCardDiscount ? statsAmount({ ...t, giftCardDiscount: undefined }) - statsAmount(t) : 0), 0));
