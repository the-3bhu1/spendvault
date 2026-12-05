import { describe, it, expect } from 'vitest';
import { sealAccounts, openAccounts, stripCardSecrets, ciphertextsOf } from './cardSecrets';
import { minifyPayload, expandPayload, KEY_MAP } from './backupCodec';
import { accountByDigits, accountEndsWith } from './smsAccountMatch';
import { bankDetailsErrors, bankShareText, cleanBankDetails } from './bankDetails';
import type { Account } from '../types';

const bank = (over: Partial<Account> = {}): Account => ({
  id: 'b1', name: 'HDFC', type: 'bank_account', openingBalances: {},
  bankDetails: { holderName: 'TRIBHUVAN K', accountNumber: '50100123456789', ifsc: 'HDFC0001234', customerId: '12345678', notes: 'Branch: Madhapur', mpin: '4321' },
  ...over,
} as Account);

const DETAILS = JSON.stringify({ holderName: 'TRIBHUVAN K', accountNumber: '50100123456789', ifsc: 'HDFC0001234', customerId: '12345678', notes: 'Branch: Madhapur' });

describe('bank details at the storage boundary', () => {
  it('stores ciphertexts only: the MPIN on its own, the rest together', () => {
    const { accounts, missing } = sealAccounts([bank()], new Map([['4321', 'a1:mpin'], [DETAILS, 'a1:bank']]));
    expect(missing).toEqual([]);
    expect(accounts[0].bankDetails).toEqual({ mpinEnc: 'a1:mpin', detailsEnc: 'a1:bank' });
    expect(JSON.stringify(accounts)).not.toMatch(/4321|50100123456789|HDFC0001234/);
  });

  it('asks for what it has no ciphertext for, keeping details in the clear but never the MPIN', () => {
    const { accounts, missing } = sealAccounts([bank()], new Map());
    expect(missing).toEqual(['4321', DETAILS]);
    expect(accounts[0].bankDetails?.mpin).toBeUndefined();
    expect(accounts[0].bankDetails?.accountNumber).toBe('50100123456789');
  });

  it('opens back on launch, and lists every ciphertext to open', () => {
    const stored = sealAccounts([bank()], new Map([['4321', 'a1:mpin'], [DETAILS, 'a1:bank']])).accounts;
    expect(ciphertextsOf(stored).sort()).toEqual(['a1:bank', 'a1:mpin']);
    const back = openAccounts(stored, new Map([['a1:mpin', '4321'], ['a1:bank', DETAILS]]));
    expect(back[0].bankDetails).toEqual(bank().bankDetails);
  });
});

describe('bank details in a backup', () => {
  it('keeps the account number, IFSC, customer ID and notes, but never the MPIN', () => {
    const out = stripCardSecrets([bank(), bank({ id: 'b2', bankDetails: { mpinEnc: 'a1:x', detailsEnc: 'a1:y' } })]);
    expect(out[0].bankDetails).toEqual({ holderName: 'TRIBHUVAN K', accountNumber: '50100123456789', ifsc: 'HDFC0001234', customerId: '12345678', notes: 'Branch: Madhapur' });
    expect(out[1].bankDetails).toEqual({});
    const restored = expandPayload(minifyPayload({ accounts: out }));
    expect(restored.accounts[0]).toEqual(out[0]);
  });

  it('backup short codes stay unique', () => {
    const codes = Object.values(KEY_MAP);
    expect(new Set(codes).size).toBe(codes.length);
  });
});

describe('matching a bank SMS to an account by its digits', () => {
  const card = { id: 'c1', name: 'Swiggy x HDFC', type: 'credit_card', openingBalances: {}, cardDetails: { cardNumber: '4111222233335678' } } as Account;
  const sbi = { id: 'b2', name: 'SBI', type: 'bank_account', openingBalances: {}, bankDetails: { accountNumber: '30012346789' } } as Account;
  const accounts = [bank(), card, sbi];

  it('finds a bank account by the end of its account number', () => {
    expect(accountByDigits(accounts, '6789', 'HDFC Bank')?.id).toBe('b1');
    expect(accountByDigits(accounts, '56789')?.id).toBe('b1');
  });

  it('still finds a card by the end of its number', () => {
    expect(accountByDigits(accounts, '5678')?.id).toBe('c1');
  });

  it('lets the bank named in the SMS break a tie between two accounts ending alike', () => {
    expect(accountByDigits(accounts, '6789', 'SBI')?.id).toBe('b2');
  });

  it('ignores too few digits, no digits, and deleted accounts', () => {
    expect(accountByDigits(accounts, '89')).toBeUndefined();
    expect(accountByDigits(accounts, undefined)).toBeUndefined();
    expect(accountByDigits([{ ...card, archived: true }], '5678')).toBeUndefined();
    expect(accountEndsWith(bank({ bankDetails: undefined }), '6789')).toBe(false);
  });
});

describe('bank details in the form', () => {
  it('checks only the fields that are filled', () => {
    expect(bankDetailsErrors({})).toEqual({});
    expect(bankDetailsErrors(bank().bankDetails)).toEqual({});
    expect(Object.keys(bankDetailsErrors({ accountNumber: '12345678', ifsc: 'HDFC1001234', mpin: '12345' })).sort())
      .toEqual(['accountNumber', 'ifsc', 'mpin']);
    expect(bankDetailsErrors({ ifsc: 'HDFC000123' }).ifsc).toMatch(/11 characters/);
    expect(bankDetailsErrors({ accountNumber: '123456789', mpin: '123456' })).toEqual({});
  });

  it('saves trimmed details, and nothing when every field is blank', () => {
    expect(cleanBankDetails({ holderName: '  ', notes: '' })).toBeUndefined();
    expect(cleanBankDetails({ holderName: ' Tribhuvan K ', ifsc: 'HDFC0001234', mpin: undefined }))
      .toEqual({ holderName: 'Tribhuvan K', ifsc: 'HDFC0001234' });
  });
});

describe('Share details', () => {
  it('sends only the name, account number and IFSC', () => {
    const text = bankShareText(bank())!;
    expect(text).toBe('Name: TRIBHUVAN K\nA/c No: 50100123456789\nIFSC: HDFC0001234');
    expect(text).not.toMatch(/4321|12345678\b|Madhapur|HDFC$/m);
  });

  it('falls back to the profile name, and has nothing to share without an account number', () => {
    expect(bankShareText({ bankDetails: { accountNumber: '123456789' } }, 'Tribhuvan')).toBe('Name: Tribhuvan\nA/c No: 123456789');
    expect(bankShareText({ bankDetails: { ifsc: 'HDFC0001234' } }, 'Tribhuvan')).toBeNull();
  });
});
