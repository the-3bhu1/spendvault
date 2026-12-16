// One entry Ask Vault prepared, shown under its reply. The card is the confirmation step: nothing is
// saved until the user taps its action. See services/askVaultProposals.ts for what a proposal is.

import { format, parseISO } from 'date-fns';
import { Check, X, ArrowRight, AlertTriangle } from 'lucide-react';
import { formatCurrency } from '../utils';
import { DEBT_ENTRY_LABELS, type EntryProposal } from '../services/askVaultProposals';

interface Props {
  proposal: EntryProposal;
  /** Transactions/transfers open the log form; debt entries save straight away. */
  onConfirm: () => void;
  onCancel: () => void;
  /** Set when a matching entry is already logged (findLikelyDuplicate): a warning, not a block. */
  duplicate?: string | null;
}

const niceDate = (d: string) => {
  try { return format(parseISO(d), 'd MMM yyyy'); } catch { return d; }
};

export default function AskVaultProposalCard({ proposal: p, onConfirm, onCancel, duplicate }: Props) {
  const label =
    p.kind === 'transaction' ? (p.billId ? 'Bill payment' : p.flow === 'income' ? 'Income' : 'Expense')
      : p.kind === 'transfer' ? 'Transfer'
        : DEBT_ENTRY_LABELS[p.entry];

  const title =
    p.kind === 'transaction' ? p.description
      : p.kind === 'transfer' ? <span className="flex align-center gap-1">{p.fromName} <ArrowRight size={14} /> {p.toName}</span>
        : p.person;

  const details: string[] =
    p.kind === 'transaction' ? [p.category, p.accountName]
      : p.kind === 'transfer' ? []
        : [p.accountName ? `On ${p.accountName}` : 'Not logged on an account', ...(p.description ? [p.description] : [])];
  details.push(niceDate(p.date));

  const blocked = p.problems.length > 0;
  // The form-backed kinds say so: their tap opens the log form to review, it doesn't save by itself.
  // A debt entry saves on tap, so after a duplicate warning its button says it plainly.
  const confirmLabel = p.kind === 'debt' ? (duplicate ? 'Log anyway' : 'Log it') : 'Review & log';

  return (
    <div className={`askvault-proposal ${p.status}`}>
      <span className="askvault-proposal-kind">{label}{p.kind === 'transaction' && p.billName ? ` · ${p.billName}` : ''}</span>
      <div className="flex justify-between row-with-action align-center gap-2">
        <span className="font-bold" style={{ minWidth: 0 }}>{title}</span>
        <span className="text-mono font-bold">{formatCurrency(p.amount)}</span>
      </div>
      <span className="text-xs text-muted">{details.filter(Boolean).join(' · ')}</span>
      {p.status === 'pending' && blocked && (
        <div className="flex-col" style={{ gap: 2 }}>
          {p.problems.map((m, i) => <span key={i} className="text-xs" style={{ color: 'var(--danger)' }}>{m}</span>)}
        </div>
      )}
      {p.status === 'pending' && !blocked && duplicate && (
        <span className="text-xs flex gap-1" style={{ color: 'var(--warning)', alignItems: 'flex-start' }}>
          <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} /> {duplicate}
        </span>
      )}
      {p.status === 'pending' ? (
        <div className="flex gap-2" style={{ marginTop: '0.25rem' }}>
          <button className="btn btn-secondary askvault-proposal-btn" onClick={onCancel}>Cancel</button>
          {!blocked && <button className="btn btn-primary askvault-proposal-btn" onClick={onConfirm}>{confirmLabel}</button>}
        </div>
      ) : (
        <span className="text-xs flex align-center gap-1" style={{ color: p.status === 'logged' ? 'var(--success)' : 'var(--text-secondary)' }}>
          {p.status === 'logged' ? <><Check size={13} /> Logged</> : <><X size={13} /> Cancelled</>}
        </span>
      )}
    </div>
  );
}
