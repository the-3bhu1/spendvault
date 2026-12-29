// Writing a Lending & Borrowing entry, with its optional ledger row. Shared by the Lending &
// Borrowing screen (Debts.tsx) and Ask Vault's confirmed proposals, so an entry made from either
// place is written by the same code: same linking, same order of writes, same "settled" rule.
// The bodies are the ones Debts.tsx has always used; only their dependencies became parameters.

import { format } from 'date-fns';
import { debtNetBalance, generateId } from '../utils';
import type { Debt, DebtTransaction, Transaction } from '../types';

/** The description a debt entry falls back to when its Description field is left blank. */
export const defaultEntryWord = (type: DebtTransaction['type']) =>
  type === 'lent' ? 'Lent' : type === 'borrowed' ? 'Borrowed' : 'Repayment';

/* The ledger row's description: "Dad: Lent movie tickets", or "Dad: Lent" for an entry left on its
   default word. The person and the kind are on the row because the Transactions list shows nothing
   else about who the money was with; the entry itself keeps only "movie tickets". It is the format
   parseDebtDescription reads, so editing the row's text there updates the entry. */
export const ledgerDescriptionFor = (personName: string, entry: Pick<DebtTransaction, 'type' | 'description'>) => {
  const word = defaultEntryWord(entry.type);
  const own = entry.description.trim();
  return `${personName}: ${word}${own && own.toLowerCase() !== word.toLowerCase() ? ` ${own}` : ''}`;
};

/* "<Person>: Lent/Borrowed/Repayment <anything>". The word has to be whole ("Dad: Lentils" is not a
   loan), and a separator typed after it (space, dash, colon, comma) is not part of the text. */
const LEDGER_ENTRY_FORMAT = /^([^:]+):\s*(lent|borrowed|repayments?)\b[\s:,\u2013\u2014-]*(.*)$/is;

export interface ParsedDebtDescription {
  personName: string;
  type: DebtTransaction['type'];
  /** What was written after the word, or the word itself when nothing was. */
  description: string;
}

/** Reads the person, the kind of entry and the entry's own description out of a Lending & Borrowing
 *  row's description. Null for any other category or format. A repayment's direction is not in the
 *  words: money going out is one you sent, money coming in one you received. */
export const parseDebtDescription = (
  description: string, category: string, txType: Transaction['type'],
): ParsedDebtDescription | null => {
  if (category?.toLowerCase() !== 'lending & borrowing') return null;
  const match = LEDGER_ENTRY_FORMAT.exec(description.trim());
  const personName = match?.[1].trim();
  if (!match || !personName) return null;
  const word = match[2].toLowerCase();
  const type = word === 'lent' ? 'lent'
    : word === 'borrowed' ? 'borrowed'
    : txType === 'debit' ? 'repayment_sent' : 'repayment_received';
  const own = match[3].trim();
  // "Repayment sent" / "Repayment received" only repeats the direction.
  const isOwnText = own && !(type.startsWith('repayment') && /^(sent|received)$/i.test(own));
  return { personName, type, description: isOwnText ? own : defaultEntryWord(type) };
};

/** The row's description after its entry was edited. It follows a change to the entry's text or kind,
 *  but only on a row already in the "<Person>: Lent" format: rows written before entries' own text was
 *  put in that format, or worded by hand, keep their wording. */
export const ledgerDescriptionAfterEdit = (
  row: Pick<Transaction, 'description' | 'category' | 'type'>, personName: string,
  before: Pick<DebtTransaction, 'type' | 'description'>, after: Pick<DebtTransaction, 'type' | 'description'>,
) =>
  (before.type !== after.type || before.description !== after.description)
    && parseDebtDescription(row.description, row.category, row.type)
    ? ledgerDescriptionFor(personName, after)
    : row.description;

/** A row's description without its "<Person>: Lent" part; '' when there was nothing else. */
export const withoutEntryPrefix = (description: string) =>
  LEDGER_ENTRY_FORMAT.exec(description.trim())?.[3].trim() ?? description;

/** What the writers need from FinanceContext, plus the state they read. */
export interface DebtEntryDeps {
  debts: Debt[];
  transactions: Transaction[];
  addDebt: (debt: Debt) => void;
  updateDebt: (debt: Debt) => void;
  addTransaction: (tx: Transaction) => void;
  updateTransaction: (tx: Transaction) => void;
}

/** A first entry for a person (or, if the name already has a debt, one more entry on it). */
export function addDebtWithEntry(
  deps: DebtEntryDeps,
  name: string, amount: number, type: 'lent' | 'borrowed', desc: string, date: string,
  accountId: string, logInLedger: boolean, linkedTxId?: string, wholePurchase?: boolean,
): void {
  const { debts, addDebt, updateDebt, addTransaction } = deps;
  const trimmedName = name.trim();
  const trimmedDesc = (desc || '').trim();
  const txId = generateId();
  /* Minted before the entry so the pair is linked BOTH ways from birth. The ledger row has
     always carried the entry id, but the entry's own back-link was left undefined whenever the
     row was created here rather than adopted from an existing one — updateTransaction looks up
     the forward link first and only falls back to this one, so it worked, on one strap. */
  const ledgerTxId = (logInLedger && accountId) ? generateId() : undefined;
  const newTx: DebtTransaction = {
    id: txId,
    amount,
    date: date || format(new Date(), 'yyyy-MM-dd'),
    description: trimmedDesc || defaultEntryWord(type),
    type,
    linkedTxId: ledgerTxId ?? linkedTxId,
    ...(!ledgerTxId && linkedTxId && wholePurchase ? { wholePurchase: true } : {})
  };

  /* THE LEDGER ENTRY IS WRITTEN FIRST, and the money row second. The order is load-bearing, not
     stylistic: addTransaction runs syncDebtsForTransaction, which reads a row's DESCRIPTION and
     creates a ledger entry for anything shaped like "<Person>: Repayment". Written the other way
     round, that sync could not see the entry this function had just minted — it is only in a local
     — so it minted a SECOND one and appended its id to the row, and the debt write below (built
     from a closure captured before all this) then replaced the debt wholesale and dropped it,
     leaving the row pointing at an id that resolves to nothing. With the debt committed first the
     sync can see the entry, and the guard in Scenario A stands down. */
  const existingDebt = debts.find(d => d.personName.toLowerCase() === trimmedName.toLowerCase());

  if (existingDebt) {
    updateDebt({
      ...existingDebt,
      transactions: [...existingDebt.transactions, newTx],
      status: 'active',
      updatedAt: Date.now()
    });
  } else {
    const newDebt: Debt = {
      id: generateId(),
      personName: trimmedName,
      transactions: [newTx],
      status: 'active',
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    addDebt(newDebt);
  }

  if (logInLedger && accountId) {
    const ledgerTx: Transaction = {
      id: ledgerTxId as string,
      accountId,
      amount,
      type: type === 'lent' ? 'debit' : 'credit',
      category: 'Lending & Borrowing',
      description: ledgerDescriptionFor(trimmedName, newTx),
      date: newTx.date,
      isRecurring: false,
      linkedTransactionIds: [txId]
    };
    addTransaction(ledgerTx);
  }
}

/** One more entry on an existing person's debt; settles it when the balance reaches zero. */
export function addEntryToDebt(
  deps: DebtEntryDeps,
  debt: Debt, amount: number, type: DebtTransaction['type'], desc: string, date: string,
  accountId: string, logInLedger: boolean, linkedTxId?: string, wholePurchase?: boolean,
): void {
  const { updateDebt, addTransaction } = deps;
  const txId = generateId();
  // Same both-ways linking as addDebtWithEntry — see the note there.
  const ledgerTxId = (logInLedger && accountId) ? generateId() : undefined;
  const newTx: DebtTransaction = {
    id: txId,
    amount,
    date: date || format(new Date(), 'yyyy-MM-dd'),
    description: (desc || '').trim() || defaultEntryWord(type),
    type,
    linkedTxId: ledgerTxId ?? linkedTxId,
    ...(!ledgerTxId && linkedTxId && wholePurchase ? { wholePurchase: true } : {})
  };

  // Committed BEFORE the money row for the reason spelled out in addDebtWithEntry: the sync inside
  // addTransaction has to be able to SEE this entry, or it writes a second one whose id this
  // very update then strands.
  const updatedTransactions = [...debt.transactions, newTx];
  const balanced = debtNetBalance(updatedTransactions) === 0;
  const finalTransactions = balanced
    ? updatedTransactions.map(t => ({ ...t, markedDone: true }))
    : updatedTransactions;
  const updatedDebt = {
    ...debt,
    transactions: finalTransactions,
    status: balanced ? 'settled' : 'active',
    updatedAt: Date.now()
  } as Debt;

  updateDebt(updatedDebt);

  if (logInLedger && accountId) {
    const ledgerTx: Transaction = {
      id: ledgerTxId as string,
      accountId,
      amount,
      type: (type === 'lent' || type === 'repayment_sent') ? 'debit' : 'credit',
      category: 'Lending & Borrowing',
      description: ledgerDescriptionFor(debt.personName, newTx),
      date: newTx.date,
      isRecurring: false,
      linkedTransactionIds: [txId]
    };
    addTransaction(ledgerTx);
  }
  // A Link Ledger row (linkedTxId) is linked back to the entry by updateDebt itself, which also leaves
  // the entry's share out of the row's Spends or Income. Patching the row here, from a copy captured
  // before that, would undo it — see withDebts in FinanceContext.
}
