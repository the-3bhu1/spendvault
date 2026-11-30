import React from 'react';
import { format, parseISO } from 'date-fns';
import { AlertTriangle, CheckCircle2, Mail, Plus } from 'lucide-react';
import type { BankStatementRecord } from '../types';
import type { Reconciliation } from '../services/GmailStatementService';
import { formatCurrency } from '../utils';

// On a card's statement screen: what the bank's own statement (from Gmail) says about the cycle
// being viewed, held against what was logged. See reconcileStatement for the four outcomes.

const TONE: Record<Reconciliation['kind'], string> = {
  match: 'var(--success)',
  missing: 'var(--warning)',
  extra: 'var(--warning)',
  noLogs: 'var(--text-secondary)',
};

export const BankStatementNote: React.FC<{
  record: BankStatementRecord;
  result: Reconciliation;
  bankLabel: string;
  onLogMissing: (amount: number) => void;
}> = ({ record, result, bankLabel, onLogMissing }) => {
  const Icon = result.kind === 'match' ? CheckCircle2 : result.kind === 'noLogs' ? Mail : AlertTriangle;
  let message: React.ReactNode;
  switch (result.kind) {
    case 'match':
      message = <>Matches your bank's statement ({formatCurrency(result.bank)}).</>;
      break;
    case 'missing':
      message = <>Your bank billed {formatCurrency(result.bank)}, your logs come to {formatCurrency(result.logged)}: <b>{formatCurrency(result.diff)} of spends missing</b>.</>;
      break;
    case 'extra':
      message = <>Your logs come to <b>{formatCurrency(result.diff)} more</b> than the {formatCurrency(result.bank)} your bank billed. Look for a spend logged twice, or a refund or cashback not logged.</>;
      break;
    case 'noLogs':
      message = result.applied
        ? <>Nothing logged this cycle, so the statement amount is your bank's {formatCurrency(result.bank)}.</>
        : <>Nothing logged this cycle. Your bank billed {formatCurrency(result.bank)}.</>;
      break;
  }

  const details = [
    `From ${bankLabel}'s email`,
    `total due ${formatCurrency(record.totalDue)}${record.carried && record.carried > 1 ? ` (incl. ${formatCurrency(record.carried)} carried over)` : ''}`,
    record.minDue !== undefined ? `min ${formatCurrency(record.minDue)}` : null,
    record.dueDate ? `due ${format(parseISO(record.dueDate), 'd MMM')}` : null,
  ].filter(Boolean).join(' · ');

  return (
    <div
      className="flex-col"
      style={{
        width: '100%',
        marginTop: '0.8rem',
        gap: '0.45rem',
        padding: '0.7rem 0.8rem',
        borderRadius: '6px',
        border: '1px solid var(--border-color)',
        borderLeft: `3px solid ${TONE[result.kind]}`,
        background: 'var(--bg-hover)',
        textAlign: 'left',
      }}
    >
      <div className="flex gap-2" style={{ alignItems: 'flex-start' }}>
        <Icon size={15} style={{ color: TONE[result.kind], flexShrink: 0, marginTop: '0.1rem' }} />
        <span style={{ fontSize: '0.82rem', lineHeight: 1.45, color: 'var(--text-primary)' }}>{message}</span>
      </div>
      <span className="text-mono" style={{ fontSize: '0.62rem', letterSpacing: '0.3px', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>
        {details}
      </span>
      {result.kind === 'missing' && (
        <button
          className="btn btn-secondary flex align-center gap-2"
          style={{ alignSelf: 'flex-start', fontSize: '0.72rem', padding: '0.45rem 0.8rem' }}
          onClick={() => onLogMissing(result.diff)}
        >
          <Plus size={14} /> Log {formatCurrency(result.diff)} missing spend
        </button>
      )}
    </div>
  );
};
