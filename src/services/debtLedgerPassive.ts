// Linking a Lending & Borrowing entry to an ordinary ledger row ("Link Ledger") leaves the entry's
// share of that row out of Spends or Income, as a Passive Log, so it no longer has to be carved by
// hand. A ₹1,000 movie booking with "Lent ₹500" to a friend linked to it counts ₹500 as your spend.
//
// Which way the money moves decides which total it leaves:
//   - Lent and Repayment Sent are money going out, and carve a spend out of Spends;
//   - Borrowed and Repayment Received are money coming in, and carve a credit out of Income.
// A mismatched pair (a Lent entry on a credit) is left alone, as is a row already outside the stats
// (Lending & Borrowing — every "Log in Ledger" mirror — transfers, refunds…) and a row a group split
// has already carved (syncSplitLedgerPassive), which would otherwise be taken out twice.
//
// THE ARITHMETIC IS ADDITIVE, NOT A SNAPSHOT. Splits keep the row's prior Passive Log and restore it;
// that cannot work here, where one row can carry several entries (₹250 to each of two friends) and
// a carve the user already made by hand. So:
//   - linking sets the row's exclusion to min(row total, max(what it leaves out now, every linked
//     entry's amount)) and records on the entry how much that ADDED — 0 when a hand carve already
//     covers it, so nothing is ever taken out twice;
//   - unlinking, deleting the entry or the person, or relinking takes back exactly that `added`, so
//     a hand carve outlives its link;
//   - changing an entry's amount, type or row is an unlink and a fresh link.
// An entry that carved before keeps its row in step even with Passive Logs since switched off, as a
// split does; a new link only carves with it on.

import type { Debt, DebtTransaction, SplitEvent, Transaction } from '../types';
import { isStatsExcludedCategory, rowExclusion, splitPurchaseRows } from '../utils';

export type DebtCarveSkip =
  | 'no_row'        // not linked, or the row is gone
  | 'category'      // the row is already outside Spends and Income
  | 'direction'     // e.g. a Lent entry on money coming in
  | 'split'         // a group split already carved this row
  | 'passive_off';  // Passive Logs is off in Settings

const OUTGOING: ReadonlySet<DebtTransaction['type']> = new Set(['lent', 'repayment_sent']);
/** Which way the money in an entry moves, as the ledger row it should sit on would record it. */
export const debtEntryRowType = (type: DebtTransaction['type']): Transaction['type'] =>
  OUTGOING.has(type) ? 'debit' : 'credit';

const r2 = (n: number) => Math.round(n * 100) / 100;
type Passive = Pick<Transaction, 'excludeFromStats' | 'excludedAmount'>;

/** The rows an entry stands for: the one row, or a part-paid purchase's anchor and legs. An entry
 *  linked before `wholePurchase` was stored is read as whole when it is worth more than the anchor
 *  alone holds and the anchor has legs: that is the only way the picker could have filled it so. */
const rowsFor = (entry: DebtTransaction, transactions: Transaction[]): Transaction[] => {
  const anchor = entry.linkedTxId ? transactions.find(t => t.id === entry.linkedTxId) : undefined;
  if (!anchor) return [];
  const purchase = splitPurchaseRows(anchor, transactions);
  const whole = entry.wholePurchase || (entry.wholePurchase === undefined && purchase.length > 1 && entry.amount > anchor.amount + 0.005);
  return whole ? purchase : [anchor];
};

/** The rows group splits have carved (their ledgerPassive), which this module stays off. */
const splitCarvedRowIds = (transactions: Transaction[], splitEvents: SplitEvent[]): Set<string> => {
  const ids = new Set<string>();
  for (const event of splitEvents) for (const item of event.items || []) {
    if (!item.ledgerPassive || !item.transactionId) continue;
    const anchor = transactions.find(t => t.id === item.transactionId);
    if (!anchor) continue;
    (item.wholePurchase ? splitPurchaseRows(anchor, transactions) : [anchor]).forEach(r => ids.add(r.id));
  }
  return ids;
};

const sameLink = (a: DebtTransaction, b: DebtTransaction | undefined) =>
  !!b && a.linkedTxId === b.linkedTxId && !!a.wholePurchase === !!b.wholePurchase
  && a.type === b.type && Math.abs(a.amount - b.amount) < 0.005;

export interface DebtCarveResult {
  transactions: Transaction[];
  debts: Debt[];
  /** Why an entry that was linked or relinked in this change carved nothing; absent when it carved
   *  or a hand carve already covered it (its `ledgerCarve.added` is then 0). */
  skipped: Map<string, DebtCarveSkip>;
}

/** Brings ledger rows in line with a change to the debts: `oldDebts` as they were, `newDebts` as
 *  they will be (a person deleted is simply absent). Returns the rows patched and the debts with each
 *  entry's `ledgerCarve` set, carried or dropped. */
export const syncDebtLedgerPassive = (
  transactions: Transaction[],
  oldDebts: Debt[],
  newDebts: Debt[],
  splitEvents: SplitEvent[],
  passiveEnabled: boolean,
): DebtCarveResult => {
  const patches = new Map<string, Passive>();
  const current = () => transactions.map(t => (patches.has(t.id) ? { ...t, ...patches.get(t.id) } : t));
  let view = transactions;
  const exclusionOf = (rows: Transaction[]) => r2(rows.reduce((s, r) => s + rowExclusion(r), 0));
  // Spread a combined exclusion over the rows anchor-first, each taking up to its own amount — how
  // the log form stores a passive amount on a part-paid purchase. One row is just its own figure.
  const writeTotal = (rows: Transaction[], total: number) => {
    let rest = r2(Math.max(0, total));
    rows.forEach(r => {
      const take = r2(Math.min(r.amount, rest));
      rest = r2(rest - take);
      patches.set(r.id, take >= 0.005 ? { excludeFromStats: true, excludedAmount: take } : { excludeFromStats: false, excludedAmount: undefined });
    });
    view = current();
  };
  // The entry's rows as they stand after the writes so far, in spreading order.
  const rowsOf = (entry: DebtTransaction) => {
    const byId = new Map(view.map(t => [t.id, t]));
    return rowsFor(entry, transactions).map(r => byId.get(r.id)!);
  };

  const oldById = new Map<string, DebtTransaction>();
  oldDebts.forEach(d => d.transactions.forEach(e => oldById.set(e.id, e)));
  const newById = new Map<string, DebtTransaction>();
  newDebts.forEach(d => d.transactions.forEach(e => newById.set(e.id, e)));

  // 1. Take back what entries that are gone, relinked or changed had added.
  for (const old of oldById.values()) {
    if (!old.ledgerCarve || sameLink(old, newById.get(old.id))) continue;
    const rows = rowsOf(old);
    if (rows.length === 0 || old.ledgerCarve.added < 0.005) continue;
    writeTotal(rows, exclusionOf(rows) - old.ledgerCarve.added);
  }

  // 2. Carve for entries that are new, relinked or changed.
  const splitRows = splitCarvedRowIds(transactions, splitEvents);
  const skipped = new Map<string, DebtCarveSkip>();
  // Entries already accounted for on a row: unchanged ones, then each one carved below in turn. A
  // second friend's share stacks on the first's instead of being swallowed by it.
  const accounted = new Set<string>([...newById.values()].filter(e => sameLink(e, oldById.get(e.id))).map(e => e.id));

  const carve = (entry: DebtTransaction): DebtTransaction => {
    const old = oldById.get(entry.id);
    const { ledgerCarve: _stale, ...bare } = entry;
    if (old && sameLink(old, entry)) return old.ledgerCarve ? { ...bare, ledgerCarve: old.ledgerCarve } : bare;

    const skip = (why: DebtCarveSkip) => { skipped.set(entry.id, why); return bare; };
    const rows = rowsOf(entry);
    const head = rows[0];
    if (!head) return entry.linkedTxId ? skip('no_row') : bare;
    if (isStatsExcludedCategory(head.category)) return skip('category');
    if (head.type !== debtEntryRowType(entry.type)) return skip('direction');
    if (rows.some(r => splitRows.has(r.id))) return skip('split');
    if (!passiveEnabled && !old?.ledgerCarve) return skip('passive_off');

    const rowIds = new Set(rows.map(r => r.id));
    const others = [...newById.values()].filter(e => e.id !== entry.id && accounted.has(e.id)
      && debtEntryRowType(e.type) === head.type && rowsFor(e, transactions).some(r => rowIds.has(r.id)));
    const target = r2(others.reduce((s, e) => s + e.amount, 0) + entry.amount);
    const total = r2(rows.reduce((s, r) => s + r.amount, 0));
    const before = exclusionOf(rows);
    const after = r2(Math.min(total, Math.max(before, target)));
    const added = r2(Math.max(0, after - before));
    if (added >= 0.005) writeTotal(rows, after);
    accounted.add(entry.id);
    return { ...bare, ledgerCarve: { added } };
  };

  // An entry whose record comes out the same is returned as it was, and so is a debt with none
  // changed, so an edit elsewhere does not churn every person's object.
  const debts = newDebts.map(d => {
    const entries = d.transactions.map(e => {
      const next = carve(e);
      return next.ledgerCarve?.added === e.ledgerCarve?.added ? e : next;
    });
    return entries.some((e, i) => e !== d.transactions[i]) ? { ...d, transactions: entries } : d;
  });

  return { transactions: patches.size === 0 ? transactions : view, debts, skipped };
};

/** One-time, on the update that brought this in: carve every linked entry the user never carved —
 *  its row leaves nothing out yet — as if it had just been linked. Rows already carved, by hand or
 *  otherwise, are left exactly as they are (and their entries get no record, so an unlink leaves the
 *  carve too). */
export const carveUncarvedDebtLinks = (
  transactions: Transaction[],
  debts: Debt[],
  splitEvents: SplitEvent[],
  passiveEnabled: boolean,
): { transactions: Transaction[]; debts: Debt[] } => {
  const fresh = new Set<string>();
  for (const d of debts) for (const e of d.transactions) {
    if (!e.linkedTxId || e.ledgerCarve) continue;
    const rows = rowsFor(e, transactions);
    if (rows.length > 0 && rows.every(r => rowExclusion(r) < 0.005)) fresh.add(e.id);
  }
  if (fresh.size === 0) return { transactions, debts };
  // Present those entries to the sync as just linked: before, they pointed nowhere.
  const before = debts.map(d => ({ ...d, transactions: d.transactions.map(e => (fresh.has(e.id) ? { ...e, linkedTxId: undefined } : e)) }));
  const result = syncDebtLedgerPassive(transactions, before, debts, splitEvents, passiveEnabled);
  return { transactions: result.transactions, debts: result.debts };
};

/** Every entry linked to a row is linked back from it. Entries made on the Add Log screen with
 *  Link Ledger used to skip this half (only adding to an existing person wrote it), leaving the row
 *  blind to the entry: the delete dialog and every cleanup that starts from the row missed it. Only
 *  ever adds an id, so it is safe on every load. */
export const healDebtBackLinks = (transactions: Transaction[], debts: Debt[]): Transaction[] => {
  const missing = new Map<string, string[]>();
  const byId = new Map(transactions.map(t => [t.id, t]));
  for (const d of debts) for (const e of d.transactions) {
    const row = e.linkedTxId ? byId.get(e.linkedTxId) : undefined;
    if (!row || (row.linkedTransactionIds || []).includes(e.id)) continue;
    missing.set(row.id, [...(missing.get(row.id) || []), e.id]);
  }
  if (missing.size === 0) return transactions;
  return transactions.map(t => (missing.has(t.id) ? { ...t, linkedTransactionIds: [...(t.linkedTransactionIds || []), ...missing.get(t.id)!] } : t));
};

/** What `entry` (a new one, or an edit of one of `debts`' entries) takes out of its row once saved,
 *  for the entry form: how much leaves Spends or Income, 0 when a Passive Log on the row already
 *  covers it, or why nothing does. Worked out as unlink-then-link, so an existing entry reads the
 *  same whether or not anything about it changed. */
export const previewDebtCarve = (
  transactions: Transaction[],
  debts: Debt[],
  splitEvents: SplitEvent[],
  passiveEnabled: boolean,
  entry: DebtTransaction,
): { added: number; total: 'Spends' | 'Income' } | { skip: DebtCarveSkip } => {
  const without = debts.map(d => ({ ...d, transactions: d.transactions.filter(e => e.id !== entry.id) }));
  const unlinked = syncDebtLedgerPassive(transactions, debts, without, splitEvents, passiveEnabled);
  const saved = debts.flatMap(d => d.transactions).find(e => e.id === entry.id);
  // Passive Logs off still keeps an entry that had carved in step, so judge the draft as that entry.
  const draft: DebtTransaction = { ...entry, ledgerCarve: undefined };
  const host: Debt = { id: '__preview__', personName: '', transactions: [draft], status: 'active', createdAt: 0, updatedAt: 0 };
  const linked = syncDebtLedgerPassive(unlinked.transactions, unlinked.debts, [...unlinked.debts, host], splitEvents, passiveEnabled || !!saved?.ledgerCarve);
  const skip = linked.skipped.get(entry.id);
  if (skip) return { skip };
  const added = linked.debts.find(d => d.id === host.id)?.transactions[0].ledgerCarve?.added ?? 0;
  return { added, total: debtEntryRowType(entry.type) === 'debit' ? 'Spends' : 'Income' };
};
