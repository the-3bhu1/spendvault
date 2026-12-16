import { describe, it, expect } from 'vitest';
import { calculateBalance } from '../utils';
import { sealAccounts, openAccounts, stripCardSecrets } from './cardSecrets';
import { minifyPayload, expandPayload, KEY_MAP } from './backupCodec';
import { BUILT_IN_ACCOUNT_TYPES, isGiftCardTypeAlias, type Account, type Transaction } from '../types';

const giftCard: Account = {
  id: 'gc', name: 'Croma', type: 'gift_card', openingBalances: { '2026-12': 1000 },
  cardDetails: { cardNumber: '6001220012345678', pin: '482913' },
  giftCardExpiry: '2027-03-05', giftCardBalanceUrl: 'https://example.com/balance',
};

const spend = (over: Partial<Transaction>): Transaction => ({
  id: 't1', accountId: 'gc', amount: 300, date: '2026-12-04', description: 'Headphones test',
  type: 'debit', category: 'Shopping', ...over,
} as Transaction);

describe('gift card accounts', () => {
  it('is a built-in type, and hand-made spellings fold onto it', () => {
    expect(BUILT_IN_ACCOUNT_TYPES).toContain('gift_card');
    expect(['Gift Card', 'giftcard', ' Gift Cards ', 'gift-card'].every(isGiftCardTypeAlias)).toBe(true);
    expect(isGiftCardTypeAlias('Gift')).toBe(false);
  });

  it('spends down from its value, and a refund puts money back', () => {
    const txs = [spend({}), spend({ id: 't2', amount: 50, type: 'credit', description: 'Refund test' })];
    expect(calculateBalance(giftCard, txs, '2026-12')).toBe(750);
  });

  it('seals the PIN on the device together with the number', () => {
    const packed = JSON.stringify({ cardNumber: '6001220012345678', pin: '482913' });
    const { accounts, missing } = sealAccounts([giftCard], new Map([[packed, 'a1:gc']]));
    expect(missing).toEqual([]);
    expect(accounts[0].cardDetails).toEqual({ detailsEnc: 'a1:gc' });
    expect(JSON.stringify(accounts)).not.toContain('482913');
    expect(openAccounts(accounts, new Map([['a1:gc', packed]]))[0].cardDetails).toEqual(giftCard.cardDetails);
  });

  it('keeps the PIN in a backup, unlike a CVV, and every gift card field survives the round trip', () => {
    const exported = stripCardSecrets([giftCard]);
    expect(exported[0].cardDetails?.pin).toBe('482913');
    const restored = expandPayload(minifyPayload({ accounts: exported }));
    expect(restored.accounts[0]).toEqual(giftCard);
  });

  it('backup short codes stay unique', () => {
    const codes = Object.values(KEY_MAP);
    expect(new Set(codes).size).toBe(codes.length);
  });
});

describe('giftCardNumberLabel', () => {
  it('calls an all-digit number a card number and anything with letters a code', async () => {
    const { giftCardNumberLabel } = await import('./GiftCardService');
    expect(giftCardNumberLabel('6001220012345678')).toBe('Card number');
    expect(giftCardNumberLabel('AQ7XK2LMNP9TR')).toBe('Code');
    expect(giftCardNumberLabel('1234ABCD')).toBe('Code');
  });
});
