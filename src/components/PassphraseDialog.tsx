import { useState } from 'react';
import { createPortal } from 'react-dom';
import { MIN_PASSPHRASE_LENGTH } from '../services/backupCrypto';
import { useBackClose } from '../hooks/useBackClose';

export interface PassphraseRequest {
  mode: 'create' | 'enter';
  title: string;
  message: string;
  confirmLabel: string;
  busyLabel: string;
  run: (passphrase: string) => Promise<string | null>;
}

export default function PassphraseDialog({ request, onDone }: { request: PassphraseRequest; onDone: (completed: boolean) => void }) {
  const [passphrase, setPassphrase] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const creating = request.mode === 'create';
  // While it encrypts or decrypts, Back does nothing, like the disabled Cancel.
  useBackClose(() => { if (!busy) onDone(false); });

  const submit = async () => {
    if (busy) return;
    if (creating) {
      if (passphrase.length < MIN_PASSPHRASE_LENGTH) { setError(`Use at least ${MIN_PASSPHRASE_LENGTH} characters.`); return; }
      if (passphrase !== again) { setError('The two entries don’t match.'); return; }
    } else if (!passphrase) {
      setError('Enter the passphrase.');
      return;
    }
    setError(null);
    setBusy(true);
    const problem = await request.run(passphrase).catch(() => 'Something went wrong. Try again.');
    if (problem) {
      setBusy(false);
      setError(problem);
      return;
    }
    onDone(true);
  };

  return createPortal(
    <div className="confirm-dialog-overlay" onClick={busy ? undefined : () => onDone(false)}>
      <form className="confirm-dialog" onClick={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); submit(); }}>
        <div className="confirm-dialog-body">
          <h3 className="confirm-dialog-title">{request.title}</h3>
          <p className="confirm-dialog-message long">{request.message}</p>
          <input
            className="input-field"
            type="password"
            autoFocus
            autoComplete={creating ? 'new-password' : 'current-password'}
            placeholder="Passphrase"
            value={passphrase}
            disabled={busy}
            onChange={e => { setPassphrase(e.target.value); setError(null); }}
          />
          {creating && (
            <input
              className="input-field"
              type="password"
              autoComplete="new-password"
              placeholder="Type it again"
              value={again}
              disabled={busy}
              onChange={e => { setAgain(e.target.value); setError(null); }}
            />
          )}
          {error && <span className="text-xs text-danger" style={{ textAlign: 'left' }}>{error}</span>}
        </div>
        <div className="confirm-dialog-actions" style={{ flexDirection: 'row' }}>
          <button type="button" className="confirm-dialog-btn confirm-dialog-btn-cancel" style={{ width: '50%' }} disabled={busy} onClick={() => onDone(false)}>
            Cancel
          </button>
          <button type="submit" className="confirm-dialog-btn confirm-dialog-btn-confirm" style={{ width: '50%', color: 'var(--accent)' }} disabled={busy}>
            {busy ? request.busyLabel : request.confirmLabel}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
