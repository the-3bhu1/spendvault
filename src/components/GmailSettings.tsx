import React, { useEffect, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { Mail, MailCheck, MailWarning } from 'lucide-react';
import { useFinance } from '../FinanceContext';
import { useGmailState, useStatementSync } from '../hooks/useStatementSync';
import { revokeGmail } from '../services/GmailAuth';
import {
  BANK_PROFILES, clearGmailState, clearStatementPassword, connectGmail, GMAIL_STATE_EVENT, hasStatementPassword,
  saveStatementPassword, statementIssuerOf, type SyncOutcome,
} from '../services/GmailStatementService';
import { formatCurrency } from '../utils';

// Settings → Gmail Statements: connect Gmail, set the statement PDF password, and fetch on demand.
// The fetching itself, and what is done with each statement, is in GmailStatementService.ts.

const OUTCOME_TEXT: Record<SyncOutcome['status'], string> = {
  saved: 'Statement saved',
  unchanged: 'Up to date',
  none: 'No statement email found',
  error: "Couldn't read",
};

export const GmailSettings: React.FC = () => {
  const { data } = useFinance();
  const state = useGmailState();
  const run = useStatementSync();
  const [busy, setBusy] = useState<'connect' | 'fetch' | null>(null);
  const [error, setError] = useState('');
  const [nameLetters, setNameLetters] = useState('');
  const [ddmm, setDdmm] = useState('');
  const [pwSaved, setPwSaved] = useState(hasStatementPassword);
  useEffect(() => {
    const on = () => setPwSaved(hasStatementPassword());
    window.addEventListener(GMAIL_STATE_EVENT, on);
    return () => window.removeEventListener(GMAIL_STATE_EVENT, on);
  }, []);

  const creditCards = data.accounts.filter(a => a.type === 'credit_card' && !a.archived);
  const pwValid = /^[A-Z]{4}$/.test(nameLetters) && /^(0[1-9]|[12]\d|3[01])(0[1-9]|1[0-2])$/.test(ddmm);

  const connect = async () => {
    setBusy('connect'); setError('');
    try {
      await connectGmail();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    setBusy('connect'); setError('');
    await revokeGmail();
    clearGmailState();
    setBusy(null);
  };

  const fetchNow = async () => {
    setBusy('fetch'); setError('');
    try {
      await run('manual');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const StatusIcon = !state.connected ? Mail : state.needsReconnect ? MailWarning : MailCheck;

  return (
    <div className="flex-col gap-4">
      <div className="card flex-col gap-3" style={{ padding: '1rem' }}>
        <div className="flex align-center gap-3">
          <StatusIcon size={20} style={{ color: state.connected && !state.needsReconnect ? 'var(--success)' : 'var(--text-secondary)', flexShrink: 0 }} />
          <h3 style={{ margin: 0, fontSize: '1rem' }}>Gmail Statements</h3>
        </div>
        <span className="text-xs text-muted" style={{ lineHeight: 1.5 }}>
          Reads your credit card statement emails ({Object.values(BANK_PROFILES).map(p => p.label).join(', ')}) and checks
          each statement against what you've logged: it tells you when spends are missing or logged twice, and fills in the
          statement amount for a month you didn't log. Gmail access is read-only, and everything happens on this phone.
          It looks on each card's statement day, and for a few days after in case the email is late.
        </span>

        {state.connected ? (
          <div className="flex justify-between align-center gap-3 row-with-action">
            <div className="flex-col" style={{ minWidth: 0 }}>
              <span className="text-sm font-bold" style={{ overflowWrap: 'anywhere' }}>{state.email ?? 'Connected'}</span>
              {state.needsReconnect
                ? <span className="text-xs" style={{ color: 'var(--warning)' }}>Google wants you to sign in again</span>
                : <span className="text-xs text-muted">{state.lastRun ? `Last checked ${format(state.lastRun, 'd MMM, h:mm a')}` : 'Connected'}</span>}
            </div>
            {state.needsReconnect
              ? <button className="btn btn-primary" style={{ flexShrink: 0 }} disabled={!!busy} onClick={connect}>Reconnect</button>
              : <button className="btn btn-secondary" style={{ flexShrink: 0 }} disabled={!!busy} onClick={disconnect}>Disconnect</button>}
          </div>
        ) : (
          <button className="btn btn-primary w-100" disabled={!!busy} onClick={connect}>
            {busy === 'connect' ? 'Connecting…' : 'Connect Gmail'}
          </button>
        )}
        {error && <span className="text-xs" style={{ color: 'var(--danger)' }}>{error}</span>}
      </div>

      <div className="card flex-col gap-3" style={{ padding: '1rem' }}>
        <h3 style={{ margin: 0, fontSize: '1rem' }}>
          Statement password {pwSaved && <span className="text-xs" style={{ color: 'var(--success)' }}>· saved</span>}
        </h3>
        <span className="text-xs text-muted" style={{ lineHeight: 1.5 }}>
          HDFC and Jupiter put the amount only inside a locked PDF. All three banks use the same password: the first four
          letters of your name as printed on the card, then your birthday as DDMM. It's stored encrypted on this phone and
          never included in a backup.
        </span>
        <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
          <div className="input-group" style={{ marginBottom: 0 }}>
            <label>Name (4 letters)</label>
            <input
              className="input-field"
              value={nameLetters}
              maxLength={4}
              autoCapitalize="characters"
              autoComplete="off"
              placeholder={pwSaved ? '••••' : 'ABCD'}
              onChange={e => setNameLetters(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
            />
          </div>
          <div className="input-group" style={{ marginBottom: 0 }}>
            <label>Birthday (DDMM)</label>
            <input
              className="input-field"
              value={ddmm}
              maxLength={4}
              inputMode="numeric"
              autoComplete="off"
              placeholder={pwSaved ? '••••' : '0512'}
              onChange={e => setDdmm(e.target.value.replace(/\D/g, ''))}
            />
          </div>
        </div>
        <div className="flex gap-3">
          <button
            className="btn btn-primary"
            style={{ flex: 1 }}
            disabled={!pwValid}
            onClick={async () => { await saveStatementPassword(nameLetters + ddmm); setNameLetters(''); setDdmm(''); }}
          >
            {pwSaved ? 'Replace password' : 'Save password'}
          </button>
          {pwSaved && <button className="btn btn-secondary" onClick={clearStatementPassword}>Clear</button>}
        </div>
      </div>

      {state.connected && (
        <div className="card flex-col gap-3" style={{ padding: '1rem' }}>
          <div className="flex justify-between align-center gap-3 row-with-action">
            <h3 style={{ margin: 0, fontSize: '1rem' }}>Your cards</h3>
            <button className="btn btn-secondary" style={{ flexShrink: 0 }} disabled={!!busy} onClick={fetchNow}>
              {busy === 'fetch' ? 'Fetching…' : 'Fetch now'}
            </button>
          </div>
          {creditCards.length === 0 && <span className="text-xs text-muted">No credit cards yet.</span>}
          {creditCards.map(card => {
            const issuer = statementIssuerOf(card);
            const latestCycle = Object.keys(card.bankStatements ?? {}).sort().pop();
            const latest = latestCycle ? card.bankStatements![latestCycle] : undefined;
            const outcome = state.lastOutcomes?.find(o => o.accountId === card.id);
            return (
              <div key={card.id} className="flex-col" style={{ gap: '0.2rem', paddingTop: '0.6rem', borderTop: '1px solid var(--border-color)' }}>
                <span className="text-sm font-bold">{card.name}</span>
                {!issuer ? (
                  <span className="text-xs text-muted">This bank's statements can't be read yet.</span>
                ) : latest ? (
                  <span className="text-xs text-muted">
                    {format(parseISO(`${latestCycle}-01`), 'MMM yyyy')} statement: {formatCurrency(latest.totalDue)}
                    {latest.dueDate && `, due ${format(parseISO(latest.dueDate), 'd MMM')}`}
                    {latest.autoApplied && ' · used as the statement amount'}
                  </span>
                ) : (
                  <span className="text-xs text-muted">No statement fetched yet</span>
                )}
                {issuer && outcome && (outcome.status === 'error' || outcome.status === 'none') && (
                  <span className="text-xs" style={{ color: outcome.status === 'error' ? 'var(--danger)' : 'var(--text-secondary)' }}>
                    Last check: {OUTCOME_TEXT[outcome.status]}{outcome.message ? `. ${outcome.message}` : ''}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
