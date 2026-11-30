import { describe, expect, it } from 'vitest';
import type { Account } from '../types';
import { applySmsReading, buildAccountRoster } from './smsAiFill';

const acc = (id: string, name: string, type: Account['type'], over: Partial<Account> = {}): Account =>
  ({ id, name, type, openingBalances: {}, ...over } as Account);

const accounts = [
  acc('bank1', 'HDFC', 'bank_account'),
  acc('cc1', 'Swiggy x HDFC', 'credit_card'),
  acc('dc1', 'HDFC Debit', 'debit_card', { linkedBankAccountId: 'bank1' }),
  acc('cc2', 'Supermoney x AXIS', 'credit_card'),
  acc('mf1', 'Some Fund', 'mutual_funds'),
  acc('old', 'Closed Card', 'credit_card', { archived: true }),
];

// Made-up digits and figures in an Axis Bank credit card SMS's layout.
const RAW = 'Spent INR 120 \nusing Axis Bank Credit Card no. XX1111 on 28-11-26 21:12:34 IST at \nMURALI. \nAvl limit: INR 66,452.92. Not you? SMS BLOCK 1111 to +919951860002.';
const parsed = { amount: 120, type: 'debit' as const, merchant: 'at MURALI.', raw: RAW };

describe('buildAccountRoster', () => {
  it('lists only accounts a bank SMS can be about, by short reference, with a debit card\'s bank', () => {
    const { entries, idByRef } = buildAccountRoster(accounts);
    expect(entries).toEqual([
      { ref: 'a1', name: 'HDFC', type: 'bank_account' },
      { ref: 'a2', name: 'Swiggy x HDFC', type: 'credit_card' },
      { ref: 'a3', name: 'HDFC Debit', type: 'debit_card', linkedBank: 'HDFC' },
      { ref: 'a4', name: 'Supermoney x AXIS', type: 'credit_card' },
    ]);
    expect(idByRef.get('a4')).toBe('cc2');
  });
});

describe('applySmsReading', () => {
  const roster = buildAccountRoster(accounts);

  it('takes a clean vendor, the amount and the account', () => {
    const out = applySmsReading(parsed, { isTransaction: true, amount: 120, type: 'debit', merchant: 'MURALI', account: 'a4' }, roster);
    expect(out).toMatchObject({ merchant: 'MURALI', amount: 120, type: 'debit', aiAccountId: 'cc2' });
  });

  it('corrects an amount the parser got wrong, but only to a number in the SMS', () => {
    expect(applySmsReading({ ...parsed, amount: 66452.92 }, { isTransaction: true, amount: 120 }, roster).amount).toBe(120);
    expect(applySmsReading(parsed, { isTransaction: true, amount: 125 }, roster).amount).toBe(120);
  });

  it('never accepts a vendor that is not written in the SMS', () => {
    expect(applySmsReading(parsed, { isTransaction: true, merchant: 'Murali Stores' }, roster).merchant).toBe('at MURALI.');
    expect(applySmsReading(parsed, { isTransaction: true, merchant: 'murali' }, roster).merchant).toBe('murali');
  });

  it('ignores an unknown account ref, an archived account and junk types', () => {
    const out = applySmsReading(parsed, { isTransaction: true, account: 'a9', type: 'refund', amount: '120', merchant: 42 }, roster);
    expect(out).toEqual(parsed);
  });
});
