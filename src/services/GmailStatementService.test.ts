import { describe, expect, it } from 'vitest';
import { format } from 'date-fns';
import type { Account, BankStatementRecord } from '../types';
import type { CardCycleFigures } from './CardDuesService';
import {
  cardsDueForAutoCheck, cycleForStatement, latestStatementDate, matchCard, reconcileStatement,
} from './GmailStatementService';

const card = (over: Partial<Account> = {}): Account => ({
  id: 'c1', name: 'Swiggy x HDFC', type: 'credit_card', openingBalances: {}, statementDay: 13, ...over,
} as Account);

const rec = (billed: number): BankStatementRecord => ({
  totalDue: billed, billed, statementDate: '2026-11-13', source: 'gmail', messageId: 'm1', fetchedAt: '',
});

const figs = (over: Partial<CardCycleFigures>): CardCycleFigures => ({
  cycle: '2026-11', spend: 0, payment: 0, net: 0, payable: 0, statementAmount: 0, settlement: 0, credits: 0,
  charged: 0, due: 0, computed: 0, adjusted: false, settled: false, overpaid: false, ...over,
});

const at = (iso: string) => new Date(`${iso}T10:00:00`);

describe('latestStatementDate', () => {
  it('is this month once the day has come, else last month', () => {
    expect(format(latestStatementDate(13, at('2026-11-13')), 'yyyy-MM-dd')).toBe('2026-11-13');
    expect(format(latestStatementDate(13, at('2026-11-12')), 'yyyy-MM-dd')).toBe('2026-10-13');
  });
  it('turns a 31st into the last day of a shorter month', () => {
    expect(format(latestStatementDate(31, at('2026-11-30')), 'yyyy-MM-dd')).toBe('2026-11-30');
  });
});

describe('cardsDueForAutoCheck', () => {
  it('checks on the statement day and keeps retrying for a few days', () => {
    expect(cardsDueForAutoCheck([card()], at('2026-11-13'), {})).toHaveLength(1);
    expect(cardsDueForAutoCheck([card()], at('2026-11-16'), {})).toHaveLength(1);
    expect(cardsDueForAutoCheck([card()], at('2026-11-18'), {})).toHaveLength(0);
    expect(cardsDueForAutoCheck([card()], at('2026-11-12'), {})).toHaveLength(0);
  });
  it('stops once the cycle has its statement', () => {
    expect(cardsDueForAutoCheck([card({ bankStatements: { '2026-11': rec(100) } })], at('2026-11-14'), {})).toHaveLength(0);
  });
  it('waits a few hours between retries', () => {
    const now = at('2026-11-14');
    expect(cardsDueForAutoCheck([card()], now, { c1: now.getTime() - 60 * 60 * 1000 })).toHaveLength(0);
    expect(cardsDueForAutoCheck([card()], now, { c1: now.getTime() - 7 * 60 * 60 * 1000 })).toHaveLength(1);
  });
  it('checks a card with no statement day once a day', () => {
    const now = at('2026-11-14');
    expect(cardsDueForAutoCheck([card({ statementDay: undefined })], now, {})).toHaveLength(1);
    expect(cardsDueForAutoCheck([card({ statementDay: undefined })], now, { c1: at('2026-11-14').getTime() - 3600_000 })).toHaveLength(0);
  });
});

describe('cycleForStatement', () => {
  it('maps a statement cut on, a day before or a day after the statement day to that month', () => {
    expect(cycleForStatement('2026-11-13', 13)).toBe('2026-11');
    expect(cycleForStatement('2026-11-14', 13)).toBe('2026-11');
    expect(cycleForStatement('2026-11-12', 13)).toBe('2026-11');
  });
  it('handles a statement day near the month edge', () => {
    expect(cycleForStatement('2026-12-01', 30)).toBe('2026-11');
  });
  it('uses the statement month when the card has no statement day', () => {
    expect(cycleForStatement('2026-11-17')).toBe('2026-11');
  });
});

describe('reconcileStatement', () => {
  it('agrees within a rupee of rounding', () => {
    expect(reconcileStatement(rec(412.07), figs({ spend: 450, credits: 38, computed: 412 })).kind).toBe('match');
  });
  it('reports spends missing from the logs', () => {
    expect(reconcileStatement(rec(500), figs({ spend: 300, computed: 300 }))).toEqual({ kind: 'missing', bank: 500, logged: 300, diff: 200 });
  });
  it('reports logs that come to more than the bank billed', () => {
    expect(reconcileStatement(rec(300), figs({ spend: 450, computed: 450 }))).toEqual({ kind: 'extra', bank: 300, logged: 450, diff: 150 });
  });
  it('compares the logs, not a hand-entered figure', () => {
    expect(reconcileStatement(rec(500), figs({ spend: 300, computed: 300, charged: 500, adjusted: true })).kind).toBe('missing');
  });
  it('says when nothing is logged, and whether the bank figure is in use', () => {
    expect(reconcileStatement(rec(500), figs({ charged: 500, adjusted: true }))).toEqual({ kind: 'noLogs', bank: 500, applied: true });
    expect(reconcileStatement(rec(500), figs({}))).toEqual({ kind: 'noLogs', bank: 500, applied: false });
  });
});

describe('matchCard', () => {
  const swiggy = card({ id: 's', name: 'Swiggy x HDFC' });
  const millennia = card({ id: 'm', name: 'HDFC Millennia', cardDetails: { cardNumber: '4000 0000 0000 7788' } });
  it('takes the only card from that bank', () => {
    expect(matchCard([swiggy], 'anything')?.id).toBe('s');
  });
  it('matches by card digits, then by a product word in the subject', () => {
    expect(matchCard([swiggy, millennia], 'statement', '7788')?.id).toBe('m');
    expect(matchCard([swiggy, millennia], 'Your HDFC Bank - Swiggy HDFC Bank Credit Card Statement')?.id).toBe('s');
  });
  it("gives up rather than guess", () => {
    expect(matchCard([swiggy, millennia], 'HDFC Bank Credit Card Statement')).toBeUndefined();
  });
});
