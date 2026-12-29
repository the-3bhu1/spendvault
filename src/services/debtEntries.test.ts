import { describe, it, expect } from 'vitest';
import { ledgerDescriptionAfterEdit, ledgerDescriptionFor, parseDebtDescription, withoutEntryPrefix } from './debtEntries';

const read = (description: string, txType: 'debit' | 'credit' = 'debit', category = 'Lending & Borrowing') =>
  parseDebtDescription(description, category, txType);

describe('parseDebtDescription', () => {
  it('splits person, kind and own description', () => {
    expect(read('Dad: Lent movie tickets')).toEqual({ personName: 'Dad', type: 'lent', description: 'movie tickets' });
    expect(read('Ravi K : borrowed - Goa trip', 'credit')).toEqual({ personName: 'Ravi K', type: 'borrowed', description: 'Goa trip' });
    expect(read('Dad: Repayment: rent: June')).toMatchObject({ type: 'repayment_sent', description: 'rent: June' });
  });

  it('falls back to the word when nothing follows it', () => {
    expect(read('Dad: Lent')?.description).toBe('Lent');
    expect(read('dad:BORROWED - ', 'credit')?.description).toBe('Borrowed');
    expect(read('Dad: Repayment received', 'credit')).toMatchObject({ type: 'repayment_received', description: 'Repayment' });
  });

  it('takes a repayment’s direction from the money', () => {
    expect(read('Dad: Repayment via GPay', 'debit')?.type).toBe('repayment_sent');
    expect(read('Dad: Repayment via GPay', 'credit')?.type).toBe('repayment_received');
  });

  it('ignores other wording and other categories', () => {
    expect(read('Dad: Lentils')).toBeNull();
    expect(read('Dad: gave money')).toBeNull();
    expect(read('Lent movie tickets')).toBeNull();
    expect(read(': Lent')).toBeNull();
    expect(read('Dad: Lent movie tickets', 'debit', 'Food')).toBeNull();
  });
});

describe('the ledger row of an entry', () => {
  it('carries the person, the kind and the own text, and reads back as the same entry', () => {
    expect(ledgerDescriptionFor('Dad', { type: 'lent', description: 'movie tickets' })).toBe('Dad: Lent movie tickets');
    expect(ledgerDescriptionFor('Dad', { type: 'repayment_sent', description: 'Repayment' })).toBe('Dad: Repayment');
    expect(ledgerDescriptionFor('Dad', { type: 'lent', description: '' })).toBe('Dad: Lent');
    expect(read(ledgerDescriptionFor('Dad', { type: 'borrowed', description: 'Goa trip' }), 'credit'))
      .toEqual({ personName: 'Dad', type: 'borrowed', description: 'Goa trip' });
  });

  it('follows an edit to the entry only when the row is in that format', () => {
    const row = (description: string) => ({ description, category: 'Lending & Borrowing', type: 'debit' as const });
    const before = { type: 'lent' as const, description: 'movie tickets' };
    const after = { type: 'lent' as const, description: 'dinner' };
    expect(ledgerDescriptionAfterEdit(row('Dad: Lent movie tickets'), 'Dad', before, after)).toBe('Dad: Lent dinner');
    expect(ledgerDescriptionAfterEdit(row('Dad: Lent - movie tickets'), 'Dad', before, before)).toBe('Dad: Lent - movie tickets');
    expect(ledgerDescriptionAfterEdit(row('movie tickets'), 'Dad', before, after)).toBe('movie tickets');
  });
});

it('suggests only the own part of a row', () => {
  expect(withoutEntryPrefix('Dad: Lent movie tickets')).toBe('movie tickets');
  expect(withoutEntryPrefix('Dad: Repayment')).toBe('');
  expect(withoutEntryPrefix('Swiggy Order')).toBe('Swiggy Order');
});
