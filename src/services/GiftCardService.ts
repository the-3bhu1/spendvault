// Pure helpers about gift card accounts, shared by the Accounts tile, the bill banner, Upcoming Bills
// and Ask Vault's context, so they all agree on what "expiring" means.

import { parseISO } from 'date-fns';
import type { Account, Transaction } from '../types';
import { calculateBalance, getCurrentMonthStr } from '../utils';

/** Warn this many days ahead of a gift card's last valid day. Longer than a bill's 3 days: spending
 *  a voucher means a trip to that particular shop. */
export const GIFT_CARD_WARN_DAYS = 7;

/** Days until the card's last valid day (0 = today, negative = expired); null when it has no expiry. */
export const giftCardDaysLeft = (acc: Pick<Account, 'giftCardExpiry'>, today = new Date()): number | null => {
  if (!acc.giftCardExpiry) return null;
  const end = parseISO(acc.giftCardExpiry);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((end.getTime() - start.getTime()) / 86_400_000);
};

/** What to call a gift card's number where it's shown: an alphanumeric one (an Amazon claim code,
 *  say) is a "Code"; an all-digit one is a "Card number", as printed on the card. */
export const giftCardNumberLabel = (value: string): 'Code' | 'Card number' =>
  /[A-Za-z]/.test(value) ? 'Code' : 'Card number';

/** The page "Check balance" opens: the brand's own page if the user saved one, else a web search for it. */
export const giftCardBalanceHref = (acc: Pick<Account, 'name' | 'giftCardBalanceUrl'>): string => {
  const url = acc.giftCardBalanceUrl?.trim();
  if (url) return /^https?:\/\//i.test(url) ? url : `https://${url}`;
  return `https://www.google.com/search?q=${encodeURIComponent(`${acc.name} gift card balance check`)}`;
};

export interface GiftCardWatch { account: Account; balance: number; daysLeft: number }

/**
 * Gift cards with money still on them whose last valid day is today or within `withinDays`.
 * An expired card is left out (its money can't be spent any more), and so is a spent-out one.
 * Sorted soonest first.
 */
export const giftCardsToWatch = (
  accounts: Account[], transactions: Transaction[],
  { withinDays = GIFT_CARD_WARN_DAYS, today = new Date() }: { withinDays?: number; today?: Date } = {},
): GiftCardWatch[] => {
  const month = getCurrentMonthStr();
  return accounts
    .filter(a => a.type === 'gift_card' && !a.archived && !a.id.startsWith('demo_'))
    .flatMap(account => {
      const daysLeft = giftCardDaysLeft(account, today);
      if (daysLeft === null || daysLeft < 0 || daysLeft > withinDays) return [];
      const balance = calculateBalance(account, transactions, month);
      return balance > 0.004 ? [{ account, balance, daysLeft }] : [];
    })
    .sort((a, b) => a.daysLeft - b.daysLeft);
};
