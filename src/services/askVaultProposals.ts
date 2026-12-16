// Ask Vault entry proposals: what the assistant may PREPARE (never save) when the user has turned on
// "Let Ask Vault prepare entries". Gemini returns them as function calls; this module declares
// those functions, turns a call into a proposal, and checks it against the user's real data.
//
// Nothing here writes. A proposal is shown as a card in the chat and only the user's tap saves it:
// transactions, transfers and bill logs open the regular log form pre-filled (so cashback, card
// cycles, transfer legs and bill rolling all run exactly as for a manual entry), and Lending &
// Borrowing entries go through services/debtEntries.ts, the code the Lending & Borrowing screen uses.

import { format, isValid, parseISO } from 'date-fns';
import type { DebtTransaction, FinanceData } from '../types';
import { formatCurrency } from '../utils';

export type ProposalStatus = 'pending' | 'logged' | 'cancelled';
export type DebtEntryType = DebtTransaction['type'];

interface ProposalBase {
  id: string;
  status: ProposalStatus;
  amount: number;
  date: string;          // YYYY-MM-DD
  description: string;
  /** Why this proposal can't be logged as it stands (empty when it can). Shown on the card. */
  problems: string[];
}

export interface TransactionProposal extends ProposalBase {
  kind: 'transaction';
  flow: 'expense' | 'income';
  category: string;
  accountName: string;
  accountId?: string;
  billName?: string;
  billId?: string;
}

export interface TransferProposal extends ProposalBase {
  kind: 'transfer';
  fromName: string;
  fromId?: string;
  toName: string;
  toId?: string;
}

export interface DebtProposal extends ProposalBase {
  kind: 'debt';
  person: string;
  /** Set when the person already has a Lending & Borrowing record. */
  debtId?: string;
  entry: DebtEntryType;
  /** Optional: also log the money movement on this account (the screen's "Log in Ledger"). */
  accountName?: string;
  accountId?: string;
}

export type EntryProposal = TransactionProposal | TransferProposal | DebtProposal;

// Categories that are not plain spends or income: they own linked legs or a ledger of their own, so
// a proposal must not log them as a one-row expense. Transfers have their own function; the rest
// are logged from their own screens.
const NOT_PLAIN_CATEGORIES = ['transfer', 'cc payment', 'ncmc travel recharge', 'investments', 'lending & borrowing'];

const DEBT_ENTRY_TYPES: DebtEntryType[] = ['lent', 'borrowed', 'repayment_received', 'repayment_sent'];

export const DEBT_ENTRY_LABELS: Record<DebtEntryType, string> = {
  lent: 'Lent',
  borrowed: 'Borrowed',
  repayment_received: 'Repayment received',
  repayment_sent: 'Repayment sent',
};

/** Gemini function declarations (OpenAPI subset). Only sent when the user allows proposals. */
export const PROPOSAL_FUNCTIONS = [
  {
    name: 'propose_transaction',
    description:
      'Prepare ONE expense or income for the user to confirm. Use for spends, income, and logging a bill ' +
      '(set `bill`). Not for transfers between the user\'s own accounts, and not for Lending & Borrowing ' +
      'entries (use the other functions).',
    parameters: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['expense', 'income'] },
        amount: { type: 'number', description: 'Rupees, greater than 0.' },
        date: { type: 'string', description: 'YYYY-MM-DD. Not in the future. Omit for today.' },
        description: { type: 'string' },
        category: { type: 'string', description: 'Exactly one of the user\'s categories from CONTEXT.' },
        account: { type: 'string', description: 'Exact account name from CONTEXT that the money left or entered.' },
        bill: { type: 'string', description: 'Exact bill name from "Upcoming bills" when this pays that bill.' },
      },
      required: ['type', 'amount', 'description', 'category', 'account'],
    },
  },
  {
    name: 'propose_transfer',
    description: 'Prepare ONE transfer between two of the user\'s own accounts for the user to confirm.',
    parameters: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: 'Rupees, greater than 0.' },
        date: { type: 'string', description: 'YYYY-MM-DD. Not in the future. Omit for today.' },
        from_account: { type: 'string', description: 'Exact account name the money leaves.' },
        to_account: { type: 'string', description: 'Exact account name the money enters.' },
      },
      required: ['amount', 'from_account', 'to_account'],
    },
  },
  {
    name: 'propose_debt_entry',
    description:
      'Prepare ONE Lending & Borrowing entry for the user to confirm. repayment_received = the person paid ' +
      'the user back (reduces what they owe); repayment_sent = the user paid them back.',
    parameters: {
      type: 'object',
      properties: {
        person: { type: 'string', description: 'Exact name from "Lending & borrowing" in CONTEXT, or a new name for lent/borrowed.' },
        entry: { type: 'string', enum: DEBT_ENTRY_TYPES },
        amount: { type: 'number', description: 'Rupees, greater than 0.' },
        date: { type: 'string', description: 'YYYY-MM-DD. Not in the future. Omit for today.' },
        description: { type: 'string' },
        account: { type: 'string', description: 'Exact account name to also log the money on. Omit if no account of the user\'s was touched.' },
      },
      required: ['person', 'entry', 'amount'],
    },
  },
];

const PROPOSAL_FUNCTION_NAMES = new Set(PROPOSAL_FUNCTIONS.map(f => f.name));

let seq = 0;
const newProposalId = () => `p${Date.now().toString(36)}${(seq++).toString(36)}`;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

function resolveAccount(data: FinanceData, name: string): { id?: string; problem?: string } {
  if (!name) return { problem: 'No account given.' };
  const active = data.accounts.filter(a => !a.archived);
  const matches = active.filter(a => a.name.trim().toLowerCase() === name.toLowerCase());
  if (matches.length === 1) return { id: matches[0].id };
  if (matches.length > 1) return { problem: `More than one account is called "${name}".` };
  return { problem: `No account called "${name}".` };
}

function resolveAmount(v: unknown, problems: string[]): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!isFinite(n) || n <= 0) { problems.push('The amount must be more than ₹0.'); return 0; }
  return Math.round(n * 100) / 100;
}

function resolveDate(v: unknown, today: string, problems: string[]): string {
  const d = str(v);
  if (!d) return today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !isValid(parseISO(d))) { problems.push(`"${d}" isn't a valid date.`); return today; }
  if (d > today) problems.push("The date can't be in the future.");
  return d;
}

/**
 * Turns one Gemini function call into a proposal, checked against `data`. Returns null for a call
 * that isn't one of ours. `today` is YYYY-MM-DD (a parameter so tests can pin it).
 */
export function proposalFromCall(
  call: { name?: string; args?: Record<string, unknown> },
  data: FinanceData,
  today: string = format(new Date(), 'yyyy-MM-dd'),
): EntryProposal | null {
  if (!call?.name || !PROPOSAL_FUNCTION_NAMES.has(call.name)) return null;
  const args = call.args || {};
  const problems: string[] = [];
  const base = {
    id: newProposalId(),
    status: 'pending' as const,
    amount: resolveAmount(args.amount, problems),
    date: resolveDate(args.date, today, problems),
  };

  if (call.name === 'propose_transaction') {
    const flow = str(args.type) === 'income' ? 'income' : 'expense';
    const accountName = str(args.account);
    const acc = resolveAccount(data, accountName);
    if (acc.problem) problems.push(acc.problem);

    let billId: string | undefined;
    const billName = str(args.bill) || undefined;
    let billCategory: string | undefined;
    if (billName) {
      const bill = (data.recurringBills || []).find(b => b.isActive && b.name.trim().toLowerCase() === billName.toLowerCase());
      if (bill) { billId = bill.id; billCategory = bill.category; }
      else problems.push(`No active bill called "${billName}".`);
    }

    const wanted = str(args.category) || billCategory || '';
    const category = (data.categories || []).find(c => c.toLowerCase() === wanted.toLowerCase());
    if (!wanted) problems.push('No category given.');
    else if (NOT_PLAIN_CATEGORIES.includes(wanted.toLowerCase())) problems.push(`"${wanted}" entries are logged from their own screen, not as a plain ${flow}.`);
    else if (!category) problems.push(`No category called "${wanted}".`);

    return {
      ...base, kind: 'transaction', flow, problems,
      description: str(args.description) || billName || (category ?? wanted),
      category: category ?? wanted,
      accountName, accountId: acc.id, billName, billId,
    };
  }

  if (call.name === 'propose_transfer') {
    const fromName = str(args.from_account);
    const toName = str(args.to_account);
    const from = resolveAccount(data, fromName);
    const to = resolveAccount(data, toName);
    if (from.problem) problems.push(from.problem);
    if (to.problem) problems.push(to.problem);
    if (from.id && from.id === to.id) problems.push('The two accounts must be different.');
    return { ...base, kind: 'transfer', problems, description: `Transfer to ${toName}`, fromName, fromId: from.id, toName, toId: to.id };
  }

  // propose_debt_entry
  const person = str(args.person);
  const entry = DEBT_ENTRY_TYPES.includes(args.entry as DebtEntryType) ? (args.entry as DebtEntryType) : undefined;
  if (!person) problems.push('No person given.');
  if (!entry) problems.push('Unknown kind of Lending & Borrowing entry.');
  const debt = (data.debts || []).find(d => d.personName.trim().toLowerCase() === person.toLowerCase());
  if (person && !debt && entry && entry !== 'lent' && entry !== 'borrowed') {
    problems.push(`There's no Lending & Borrowing record for "${person}" to repay.`);
  }
  const accountName = str(args.account) || undefined;
  let accountId: string | undefined;
  if (accountName) {
    const acc = resolveAccount(data, accountName);
    if (acc.problem) problems.push(acc.problem); else accountId = acc.id;
  }
  return {
    ...base, kind: 'debt', problems,
    description: str(args.description),
    person: debt?.personName ?? person, debtId: debt?.id,
    entry: entry ?? 'lent', accountName, accountId,
  };
}

/** Re-checks a stored proposal against the data as it is NOW (accounts or bills may have changed). */
export function recheckProposal(p: EntryProposal, data: FinanceData, today?: string): EntryProposal {
  const call =
    p.kind === 'transaction'
      ? { name: 'propose_transaction', args: { type: p.flow, amount: p.amount, date: p.date, description: p.description, category: p.category, account: p.accountName, bill: p.billName } }
      : p.kind === 'transfer'
        ? { name: 'propose_transfer', args: { amount: p.amount, date: p.date, from_account: p.fromName, to_account: p.toName } }
        : { name: 'propose_debt_entry', args: { person: p.person, entry: p.entry, amount: p.amount, date: p.date, description: p.description, account: p.accountName } };
  const fresh = proposalFromCall(call, data, today);
  return fresh ? { ...fresh, id: p.id, status: p.status } : p;
}

const sameAmount = (a: number, b: number) => Math.abs(a - b) < 0.005;
const shortDate = (d: string) => format(parseISO(d), 'd MMM');

/**
 * A warning for a pending card whose entry looks already logged: same date, amount and account and
 * direction (a transfer: either of its legs; a Lending & Borrowing entry: same person and kind).
 * Asking twice, or logging it by hand and then from the card, would otherwise double it. Only a
 * warning: two ₹20 teas on one day are real, so the card can still be logged. Null when nothing matches.
 */
export function findLikelyDuplicate(p: EntryProposal, data: FinanceData): string | null {
  if (p.problems.length) return null;
  const again = ' Log it again only if this is a separate entry.';

  if (p.kind === 'debt') {
    const debt = (data.debts || []).find(d => d.personName.trim().toLowerCase() === p.person.trim().toLowerCase());
    const hit = debt?.transactions.find(t => t.date === p.date && t.type === p.entry && sameAmount(t.amount, p.amount));
    if (!hit) return null;
    return `${debt!.personName} already has a ${DEBT_ENTRY_LABELS[p.entry].toLowerCase()} entry of ${formatCurrency(p.amount)} on ${shortDate(p.date)}${hit.description ? ` ("${hit.description}")` : ''}.${again}`;
  }

  const hit = data.transactions.find(t => t.date === p.date && sameAmount(t.amount, p.amount) && (
    p.kind === 'transfer'
      ? t.category.toLowerCase() === 'transfer'
        && ((t.accountId === p.fromId && t.type === 'debit') || (t.accountId === p.toId && t.type === 'credit'))
      : t.accountId === p.accountId && t.type === (p.flow === 'income' ? 'credit' : 'debit')
        && t.category.toLowerCase() !== 'transfer'
  ));
  if (!hit) return null;
  const where = p.kind === 'transfer' ? `from ${p.fromName} to ${p.toName}` : `on ${p.accountName}`;
  return `Already logged: ${formatCurrency(p.amount)} ${where} on ${shortDate(p.date)}${hit.description ? ` ("${hit.description}")` : ''}.${again}`;
}

/** One line per proposal, for the model's view of the conversation (it can't see the cards). */
export function describeProposalsForModel(ps: EntryProposal[]): string {
  return ps.map(p => {
    const what =
      p.kind === 'transaction' ? `${p.flow} ₹${p.amount} "${p.description}" (${p.category}) on ${p.accountName}${p.billName ? `, logs bill ${p.billName}` : ''}`
        : p.kind === 'transfer' ? `transfer ₹${p.amount} from ${p.fromName} to ${p.toName}`
          : `${DEBT_ENTRY_LABELS[p.entry].toLowerCase()} ₹${p.amount} with ${p.person}${p.accountName ? ` on ${p.accountName}` : ''}`;
    const state = p.status === 'logged' ? 'user logged it' : p.status === 'cancelled' ? 'user cancelled it' : 'awaiting the user\'s confirmation';
    return `[Prepared entry on ${p.date}: ${what} — ${state}]`;
  }).join('\n');
}
